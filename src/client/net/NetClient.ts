// In-world multiplayer controller (M2). Owns the live Connection once the game
// has started: builds the arena, streams the local player's position to the
// server, renders remote players from snapshots, and applies server block edits
// through the SAME world funnel single-player uses (World.setBlock → markDirty →
// notifyEdit). The client never decides gameplay outcomes — it shows + sends intent.

import type * as THREE from 'three';
import type { Connection } from './Connection';
import { RemotePlayers } from './RemotePlayers';
import { RemoteZombies } from './RemoteZombies';
import type { World } from '../world/World';
import type { ChunkManager } from '../world/ChunkManager';
import type { Generator } from '../world/Generator';
import type { Player } from '../player/Player';
import type { LobbyPlayer, ServerMessage } from '../../shared/protocol';
import { ARENA_HALF, arenaSpawn } from '../../shared/arena';
import { CLIENT_INPUT_HZ, PLAYER_HP, SWORD } from '../../shared/gameRules';

export interface JoinInfo {
  code: string;
  name: string;
  skin: string;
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
}

const MOVE_INTERVAL_MS = 1000 / CLIENT_INPUT_HZ;

export class NetClient {
  private readonly remotes: RemotePlayers;
  private readonly zombiesView: RemoteZombies;
  private readonly unsub: Array<() => void> = [];
  private moveAccum = 0;
  /** server-driven day/night (0..1); read by the main loop when in co-op */
  timeOfDay = 0.3;
  baseHp = 0;
  wave = 0;
  /** local player's HP from the latest snapshot (for the HUD) */
  hp = PLAYER_HP;

  constructor(private readonly d: NetDeps) {
    this.remotes = new RemotePlayers(d.scene);
    this.zombiesView = new RemoteZombies(d.scene);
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
  }

  sendBreak(x: number, y: number, z: number): void {
    this.d.conn.send({ t: 'break', x, y, z });
  }

  /** The zombie id the player is aiming at within sword reach (null = none). */
  findAttackTarget(eye: THREE.Vector3, dir: THREE.Vector3): number | null {
    return this.zombiesView.pickTarget(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, SWORD.reach);
  }

  sendAttack(targetId: number): void {
    this.d.conn.send({ t: 'attack', targetId });
  }

  sendPlace(x: number, y: number, z: number, id: number): void {
    this.d.conn.send({ t: 'place', x, y, z, id });
  }

  sendChat(text: string): void {
    this.d.conn.send({ t: 'chat', text });
  }

  private onMessage(msg: ServerMessage): void {
    switch (msg.t) {
      case 'snapshot': {
        const now = performance.now();
        this.timeOfDay = msg.timeOfDay;
        this.baseHp = msg.baseHp;
        this.wave = msg.wave;
        const me = msg.players.find((p) => p.id === this.d.conn.playerId);
        if (me) this.hp = me.hp;
        this.remotes.onSnapshot(msg.players, this.d.conn.playerId, now);
        this.zombiesView.onSnapshot(msg.zombies, now);
        break;
      }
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
        break;
      case 'chat':
        this.d.chat.addMessage(`<${msg.from}> ${msg.text}`);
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
  }
}
