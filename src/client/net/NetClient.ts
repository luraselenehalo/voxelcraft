// In-world multiplayer controller (M2–M4). Owns the live Connection once the game
// has started: builds the arena, streams the local player's position, renders
// remote players / zombies / airdrop crates from snapshots, applies server block
// edits through the SAME world funnel single-player uses, and surfaces the M4 game
// state (phase, wave, inventory, quiz) to the UI. The client never decides gameplay
// outcomes — it shows + sends intent.

import type * as THREE from 'three';
import type { Connection } from './Connection';
import { RemotePlayers } from './RemotePlayers';
import { RemoteZombies } from './RemoteZombies';
import { RemoteDrops } from './RemoteDrops';
import type { World } from '../world/World';
import type { ChunkManager } from '../world/ChunkManager';
import type { Generator } from '../world/Generator';
import type { Player } from '../player/Player';
import type {
  Difficulty,
  GameOverStats,
  GamePhase,
  LobbyPlayer,
  PlayerInventory,
  ServerMessage,
  ShopAction,
} from '../../shared/protocol';
import { ARENA_HALF, arenaSpawn } from '../../shared/arena';
import { CLIENT_INPUT_HZ, PLAYER_HP, cloneLoadout, activeWeaponStats, pickupRadiusFor } from '../../shared/gameRules';

export interface JoinInfo {
  code: string;
  name: string;
  skin: string;
}

export type QuestionMsg = Extract<ServerMessage, { t: 'question' }>;
export type QuestionResultMsg = Extract<ServerMessage, { t: 'questionResult' }>;
export type QuestionOfferMsg = Extract<ServerMessage, { t: 'questionOffer' }>;

/** UI hooks for the discrete M4 events (the per-frame state is read from fields). */
export interface NetUI {
  onQuestionOffer: (o: QuestionOfferMsg, isTarget: boolean) => void;
  onQuestion: (q: QuestionMsg, isTarget: boolean) => void;
  onQuestionResult: (r: QuestionResultMsg) => void;
  onGameOver: (stats: GameOverStats) => void;
  onInventory: (inv: PlayerInventory, coins: number) => void;
  onEvent: (kind: string, data: unknown) => void;
  onRoster: (players: LobbyPlayer[]) => void;
  onError: (reason: string) => void;
}

export interface NetDeps {
  conn: Connection;
  scene: THREE.Scene;
  world: World;
  chunks: ChunkManager;
  generator: Generator;
  player: Player;
  chat: { addMessage: (text: string) => void };
  particles: { burst: (x: number, y: number, z: number, blockId: number) => void };
  joinInfo: JoinInfo | null; // null for the host (rejoins via ?host=1)
  ui: NetUI;
}

const MOVE_INTERVAL_MS = 1000 / CLIENT_INPUT_HZ;

export class NetClient {
  private readonly remotes: RemotePlayers;
  private readonly zombiesView: RemoteZombies;
  private readonly dropsView: RemoteDrops;
  private readonly unsub: Array<() => void> = [];
  private moveAccum = 0;
  private pickupCooldown = 0;

  /** server-driven day/night (0..1); read by the main loop when in co-op */
  timeOfDay = 0.3;
  baseHp = 0;
  wave = 0;
  phase: GamePhase = 'lobby';
  phaseTimer = -1;
  zombiesLeft = 0;
  paused = false;
  /** prep-phase unanimous-skip vote tally (from snapshot) */
  skipVotes = 0;
  skipNeeded = 0;
  /** local player's HP from the latest snapshot (for the HUD) */
  hp = PLAYER_HP;
  /** local player is dead → ghost spectator until the wave ends */
  ghost = false;
  inv: PlayerInventory = cloneLoadout();
  coins = 0;

  /** this client's role (host = creative observer/builder; player = survival). */
  get role(): 'host' | 'player' {
    return this.d.conn.role;
  }

  constructor(private readonly d: NetDeps) {
    this.remotes = new RemotePlayers(d.scene);
    this.zombiesView = new RemoteZombies(d.scene);
    this.dropsView = new RemoteDrops(d.scene);
    this.setupArena();
    this.unsub.push(d.conn.onMessage((m) => this.onMessage(m)));
    this.unsub.push(
      d.conn.onStatus((up) => {
        if (up && d.joinInfo) d.conn.send({ t: 'join', ...d.joinInfo }); // re-join after a reconnect
      }),
    );
  }

  private setupArena(): void {
    this.d.generator.setArena(true);
    this.d.chunks.reset();
    this.d.chunks.setArena(ARENA_HALF);
    this.d.chunks.ensureArenaLoaded();
    this.d.chunks.settleInitialLight();

    const idx = Number(this.d.conn.playerId.replace(/\D/g, '')) || 0;
    const s = arenaSpawn(idx);
    this.d.player.position.set(s.x, s.y, s.z);
    this.d.player.velocity.set(0, 0, 0);
    this.d.player.flying = false;
  }

  setRoster(players: LobbyPlayer[]): void {
    this.remotes.setRoster(players);
  }

  /** Flash a remote player's body red (they were hit). */
  flashRemotePlayer(id: string): void {
    this.remotes.flashHit(id);
  }

  /** Flash a zombie red (it was hit); returns its head world position for a damage number. */
  flashZombie(id: number): { x: number; y: number; z: number } | null {
    return this.zombiesView.flashHit(id);
  }

  update(dt: number): void {
    const now = performance.now();
    this.moveAccum += dt * 1000;
    if (this.moveAccum >= MOVE_INTERVAL_MS) {
      this.moveAccum = 0;
      const p = this.d.player;
      const moving = p.velocity.x * p.velocity.x + p.velocity.z * p.velocity.z > 0.05;
      this.d.conn.send({
        t: 'move',
        pos: [p.position.x, p.position.y, p.position.z],
        yaw: p.yaw,
        pitch: p.pitch,
        anim: moving ? 'walk' : '',
      });
    }
    this.remotes.update(dt, now);
    this.zombiesView.update(dt, now);
    this.dropsView.update(dt);

    // auto-collect airdrop crates the player walks onto (server validates distance)
    this.pickupCooldown -= dt;
    if (!this.ghost && this.pickupCooldown <= 0) {
      const p = this.d.player.position;
      const id = this.dropsView.nearestPickup(p.x, p.y, p.z, pickupRadiusFor(this.inv));
      if (id !== null) {
        this.d.conn.send({ t: 'pickupDrop', dropId: id });
        this.pickupCooldown = 0.15;
      }
    }
  }

  sendBreak(x: number, y: number, z: number): void {
    this.d.conn.send({ t: 'break', x, y, z });
  }

  /** The zombie id the player is aiming at within the active weapon's reach (null = none). */
  findAttackTarget(eye: THREE.Vector3, dir: THREE.Vector3): number | null {
    const reach = activeWeaponStats(this.inv).reach;
    return this.zombiesView.pickTarget(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, reach);
  }

  sendAttack(targetId: number): void {
    this.d.conn.send({ t: 'attack', targetId });
  }

  sendPlace(x: number, y: number, z: number, id: number): void {
    this.d.conn.send({ t: 'place', x, y, z, id });
  }

  sendUseItem(item: 'potion' | 'repairKit'): void {
    this.d.conn.send({ t: 'useItem', item });
  }

  /** Buy / upgrade / sell / drop / equip via the shop (server validates). */
  sendShop(action: ShopAction): void {
    this.d.conn.send({ t: 'shop', action });
  }

  /** Toggle this player's prep-phase "ready/skip" vote. */
  sendVoteSkip(ready: boolean): void {
    this.d.conn.send({ t: 'voteSkip', ready });
  }

  sendAnswer(questionId: number, choice: number): void {
    this.d.conn.send({ t: 'answer', questionId, choice });
  }

  /** Opt-in: accept the offered question (it then opens for me). */
  sendAcceptQuestion(qid: number): void {
    this.d.conn.send({ t: 'acceptQuestion', qid });
  }

  /** Opt-in: pass on the offered question (rotation moves to the next player). */
  sendDeclineQuestion(qid: number): void {
    this.d.conn.send({ t: 'declineQuestion', qid });
  }

  sendChat(text: string): void {
    this.d.conn.send({ t: 'chat', text });
  }

  // ── host controls ──
  sendHostPause(): void {
    this.d.conn.send({ t: 'host:pause' });
  }
  sendHostSkip(): void {
    this.d.conn.send({ t: 'host:skip' });
  }
  sendHostEnd(): void {
    this.d.conn.send({ t: 'host:end' });
  }
  sendHostKick(playerId: string): void {
    this.d.conn.send({ t: 'host:kick', playerId });
  }
  sendHostDifficulty(difficulty: Difficulty): void {
    this.d.conn.send({ t: 'host:difficulty', difficulty });
  }

  private onMessage(msg: ServerMessage): void {
    switch (msg.t) {
      case 'snapshot': {
        const now = performance.now();
        this.timeOfDay = msg.timeOfDay;
        this.baseHp = msg.baseHp;
        this.wave = msg.wave;
        this.phase = msg.phase;
        this.phaseTimer = msg.phaseTimer;
        this.paused = msg.paused;
        this.skipVotes = msg.skipVotes;
        this.skipNeeded = msg.skipNeeded;
        this.zombiesLeft = msg.zombies.length;
        const me = msg.players.find((p) => p.id === this.d.conn.playerId);
        if (me) {
          this.hp = me.hp;
          this.ghost = me.dead;
        }
        this.remotes.onSnapshot(msg.players, this.d.conn.playerId, now);
        this.zombiesView.onSnapshot(msg.zombies, now);
        this.dropsView.onSnapshot(msg.drops);
        break;
      }
      case 'inventory':
        this.inv = msg.inv;
        this.coins = msg.coins;
        this.d.ui.onInventory(msg.inv, msg.coins);
        break;
      case 'questionOffer':
        this.d.ui.onQuestionOffer(msg, msg.targetPlayerId === this.d.conn.playerId);
        break;
      case 'question':
        this.d.ui.onQuestion(msg, msg.targetPlayerId === this.d.conn.playerId);
        break;
      case 'questionResult':
        this.d.ui.onQuestionResult(msg);
        break;
      case 'gameOver':
        this.d.ui.onGameOver(msg.stats);
        break;
      case 'event':
        this.d.ui.onEvent(msg.kind, msg.data);
        break;
      case 'blockSet':
        this.applyBlockSet(msg.x, msg.y, msg.z, msg.id);
        break;
      case 'correction':
        // died → server teleported us back to spawn
        this.d.player.position.set(msg.pos[0], msg.pos[1], msg.pos[2]);
        this.d.player.velocity.set(0, 0, 0);
        break;
      case 'lobby':
        this.remotes.setRoster(msg.players);
        this.d.ui.onRoster(msg.players);
        break;
      case 'chat':
        this.d.chat.addMessage(`<${msg.from}> ${msg.text}`);
        break;
      case 'error':
        this.d.ui.onError(msg.reason);
        break;
      default:
        break;
    }
  }

  /** Apply an authoritative block change through the normal world funnel. */
  private applyBlockSet(x: number, y: number, z: number, id: number): void {
    const oldId = this.d.world.getBlock(x, y, z);
    if (oldId === id) return;
    if (this.d.world.setBlock(x, y, z, id)) {
      this.d.chunks.markDirty(this.d.world.affectedChunks(x, y, z));
      this.d.chunks.notifyEdit(x, y, z, oldId, id);
      if (oldId !== 0 && id === 0) this.d.particles.burst(x, y, z, oldId);
    }
  }

  dispose(): void {
    this.unsub.forEach((u) => u());
    this.remotes.clear();
    this.zombiesView.clear();
    this.dropsView.clear();
  }
}
