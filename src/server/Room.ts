// One classroom room. Lobby + authoritative arena (ServerWorld) + server-side
// zombies & combat (M3) + the M4 game loop: build → wave → question, an item
// economy (survival, not creative), airdrop crates and teacher-authored quizzes.
// Simulates at SERVER_TICK_HZ and broadcasts a snapshot at ~half that. The server
// decides every gameplay outcome; clients send intent only. Pure Node — NO Three.js / DOM.

import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import {
  encode,
  type ArenaConfig,
  type ClientMessage,
  type Difficulty,
  type GamePhase,
  type LobbyPlayer,
  type PlayerInventory,
  type PlayerSnapshot,
  type Role,
  type ServerMessage,
  type ShopAction,
} from '../shared/protocol';
import { arenaSpawn, ARENA, ARENA_TOP } from '../shared/arena';
import { isSolid } from '../shared/registry';
import {
  BASE_HP,
  PLAYER_HP,
  SNAPSHOT_HZ,
  SERVER_TICK_HZ,
  ZOMBIE,
  BASE_ALERT_COOLDOWN_SEC,
  PREP_PHASE_SEC,
  MAX_WAVE,
  waveConfig,
  activeWeaponStats,
  cloneLoadout,
  maxHpFor,
  pickupRadiusFor,
  coinsForKill,
  POTION_HEAL,
  REPAIR_KIT_HP,
  BARRICADE_BLOCK,
  BARRICADE_BUNDLE,
  grantItem,
  addWeapon,
  cratesForTier,
  MAX_WEAPON_SLOTS,
  WEAPONS,
  weaponBuyCost,
  weaponUpgradeCost,
  weaponSellRefund,
  armorUpgradeCost,
  armorReduction,
  powerupCost,
  MAXHP_PER_TIER,
  SHOP_CONSUMABLES,
  QUESTION_DECIDE_SEC,
  QUESTION_MAX_DECLINES,
  QUESTION_ACCEPT_BONUS,
  QUESTIONS_PER_WAVE_MIN,
  QUESTIONS_PER_WAVE_MAX,
  QUESTION_DELAY_MIN_SEC,
  QUESTION_DELAY_MAX_SEC,
  RECONNECT_GRACE_SEC,
  GHOST_BASE_REPAIR,
  GHOST_QUESTION_COOLDOWN_SEC,
  GHOST_ANSWER_TIME_SEC,
  FLY_GRACE_SEC,
  FLY_MAX_RISE,
  type RewardTier,
} from '../shared/gameRules';
import { ServerWorld } from './ServerWorld';
import { ZombieAI } from './ZombieAI';
import { Drops } from './Drops';
import { QuestionBank, type Question } from './Questions';

interface Client {
  id: string;
  ws: WebSocket;
  token: string; // stable per-browser id, lets a reconnecting socket reclaim this slot
  name: string;
  skin: string;
  role: Role;
  joined: boolean;
  connected: boolean;
  disconnectedAt: number; // server elapsed time the socket dropped (for the reconnect grace)
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  anim: string;
  hp: number;
  lastAttack: number;
  inv: PlayerInventory;
  coins: number; // earned currency (kept on death; spent in the shop)
  votedSkip: boolean; // prep phase: voted to skip to the next wave
  // death / ghost (M5)
  ghost: boolean; // hp 0 → spectating until the wave ends
  ghostQ: { qid: number; correct: number; deadline: number } | null; // active bonus question
  ghostQNext: number; // earliest elapsed time the next bonus question may be offered
  // anti-fly tracking (non-host players)
  groundY: number; // last Y at which the player was supported
  airborneTime: number; // seconds continuously unsupported
  // teacher stats (exported to CSV at game end)
  statQAsked: number;
  statQCorrect: number;
  statKills: number;
  statDeaths: number;
}

interface ActiveQuestion {
  q: Question;
  qid: number; // unique per asking (shared by the offer and the opened question)
  order: string[]; // fair-rotation order of the alive players who may be offered
  idx: number; // index into `order` of the current offer
  declines: number; // consecutive declines/timeouts this question
  stage: 'offer' | 'answer'; // accept prompt vs the real question
  targetId: string; // the player currently being offered / answering
  decideTimer: number; // counts down during the accept window
  answerTimer: number; // counts down once accepted
  answered: boolean;
}

const ARENA_CONFIG: ArenaConfig = {
  seed: 0,
  size: ARENA.size,
  basePos: [0, ARENA.groundY + 1, 0],
  wallHeight: ARENA.wallHeight,
};
const DAY_LENGTH_SEC = 600;
const TICK_DT = 1 / SERVER_TICK_HZ;
const SNAPSHOT_EVERY = Math.max(1, Math.round(SERVER_TICK_HZ / SNAPSHOT_HZ));

function safeSend(ws: WebSocket, data: string): void {
  try {
    if (ws.readyState === WebSocket.OPEN) ws.send(data);
  } catch {
    /* socket already gone */
  }
}

function randFloat(min: number, max: number): number {
  return min + Math.random() * (max - min);
}
function randInt(min: number, max: number): number {
  return Math.floor(randFloat(min, max + 1));
}

function sanitizeName(n: unknown): string {
  return String(n ?? '')
    .replace(/[^\w \-฀-๿]/g, '')
    .trim()
    .slice(0, 16);
}

export class Room {
  readonly code: string;
  private readonly seed: number;
  private readonly lanUrls: string[];
  phase: GamePhase = 'lobby';

  private readonly clients = new Map<string, Client>();
  private readonly world = new ServerWorld();
  private readonly zombies = new ZombieAI(this.world);
  private readonly drops = new Drops();
  private readonly bank = new QuestionBank();
  private hostId: string | null = null;
  private readonly kickedTokens = new Set<string>(); // tokens removed by the host this session
  private seq = 0;
  private timeOfDay = 0.3;
  private baseHp = BASE_HP;
  private lastBaseAlert = -BASE_ALERT_COOLDOWN_SEC; // throttle the "base under attack" alert
  private elapsed = 0;
  private tickCount = 0;

  // M4 game state
  private difficulty: Difficulty = 'normal';
  private wave = 0;
  private phaseTimer = -1; // seconds left in build/question
  private paused = false;
  private question: ActiveQuestion | null = null;
  private nextQid = 1;
  private askQueue: string[] = []; // fair rotation of who gets called on
  // mid-wave question scheduling (questions fire DURING a wave now)
  private qPending = 0; // team questions still to fire this wave
  private qTimer = 0; // seconds until the next question fires

  constructor(code: string, seed: number, lanUrls: string[]) {
    this.code = code;
    this.seed = seed;
    this.lanUrls = lanUrls;
    console.log(`[room] question bank: ${this.bank.size} questions from ${this.bank.source}`);
    if (process.env.VOXEL_TEST_ALWAYS_CHASE === '1') this.zombies.rng = () => 0; // tests: zombies always chase
    setInterval(() => this.tick(), Math.round(1000 / SERVER_TICK_HZ));
  }

  get playerCount(): number {
    return this.clients.size;
  }

  /** A token the host kicked this session — its reconnects are refused. */
  isKicked(token: string): boolean {
    return !!token && this.kickedTokens.has(token);
  }

  join(ws: WebSocket, wantHost: boolean, token: string): string {
    // reconnect: a dropped client with this token is still in the room → reclaim its slot
    const existing = token ? this.findByToken(token) : undefined;
    if (existing) return this.reattach(existing, ws, wantHost);

    const id = 'p' + ++this.seq;

    // host role is STICKY: the first claimant keeps it. A later ?host=1 (e.g. a second
    // browser tab) joins as a normal player; the slot only reopens when the host leaves.
    let role: Role = 'player';
    if (this.hostId === null && (wantHost || this.clients.size === 0)) {
      role = 'host';
      this.hostId = id;
    }

    const spawn = arenaSpawn(this.seq);
    const client: Client = {
      id, ws, role,
      token: token || id,
      name: role === 'host' ? 'Host' : '',
      skin: 'classic',
      joined: role === 'host',
      connected: true,
      disconnectedAt: 0,
      x: spawn.x, y: spawn.y, z: spawn.z, yaw: 0, pitch: 0, anim: '',
      hp: PLAYER_HP, lastAttack: 0,
      inv: cloneLoadout(),
      coins: 0,
      votedSkip: false,
      ghost: false, ghostQ: null, ghostQNext: 0,
      groundY: spawn.y, airborneTime: 0,
      statQAsked: 0, statQCorrect: 0, statKills: 0, statDeaths: 0,
    };
    this.clients.set(id, client);

    this.sendTo(client, {
      t: 'welcome',
      playerId: id,
      seed: this.seed,
      arena: { ...ARENA_CONFIG, seed: this.seed },
      role,
      code: this.code,
    });
    if (role === 'host') this.sendTo(client, { t: 'hostInfo', code: this.code, urls: this.lanUrls });
    // A non-lobby lobby msg makes a mid-game joiner enter the arena (subscribing its
    // NetClient). Send it FIRST so the world replay + inventory below are received.
    this.broadcastLobby();
    for (const e of this.world.allEdits()) this.sendTo(client, { t: 'blockSet', ...e });
    if (this.phase !== 'lobby' && role === 'player') this.sendInventory(client); // mid-game join
    return id;
  }

  private findByToken(token: string): Client | undefined {
    for (const c of this.clients.values()) if (c.token === token) return c;
    return undefined;
  }

  private hasConnectedClients(): boolean {
    for (const c of this.clients.values()) if (c.connected) return true;
    return false;
  }

  /** A reconnecting socket reclaims an existing slot (keeps hp/inventory/position). */
  private reattach(c: Client, ws: WebSocket, _wantHost: boolean): string {
    c.ws = ws;
    c.connected = true;
    c.disconnectedAt = 0;
    c.airborneTime = 0;
    c.groundY = c.y;
    // role is sticky: a reconnecting host reclaims its slot; a reconnecting player stays a player
    if (c.role === 'host') this.hostId = c.id;
    this.sendTo(c, {
      t: 'welcome',
      playerId: c.id,
      seed: this.seed,
      arena: { ...ARENA_CONFIG, seed: this.seed },
      role: c.role,
      code: this.code,
    });
    if (c.role === 'host') this.sendTo(c, { t: 'hostInfo', code: this.code, urls: this.lanUrls });
    this.broadcastLobby();
    for (const e of this.world.allEdits()) this.sendTo(c, { t: 'blockSet', ...e });
    if (this.phase !== 'lobby' && c.role === 'player') this.sendInventory(c);
    return c.id;
  }

  /** A socket closed. Keep a joined slot (host or player) during a live game so a
   *  reconnect can reclaim its id/role/hp/inventory; prune it after the grace window. */
  leave(id: string): void {
    const c = this.clients.get(id);
    if (!c) return;
    if (c.joined && this.inGame()) {
      c.connected = false;
      c.disconnectedAt = this.elapsed; // pruned after RECONNECT_GRACE_SEC if it never returns
    } else {
      this.clients.delete(id);
      if (this.hostId === id) this.hostId = null;
    }
    if (!this.hasConnectedClients()) this.resetToLobby(); // everyone really gone → fresh session
    this.broadcastLobby();
  }

  handle(id: string, msg: ClientMessage): void {
    const c = this.clients.get(id);
    if (!c) return;
    c.connected = true;
    // while the host has paused, ignore world/combat/quiz intents (host controls + chat
    // still flow). Quiz intents are blocked too, else a client could accept + answer and
    // advance the round (respawning ghosts, awarding coins) while the game is paused.
    if (this.paused) {
      if (
        msg.t === 'move' ||
        msg.t === 'break' ||
        msg.t === 'place' ||
        msg.t === 'attack' ||
        msg.t === 'useItem' ||
        msg.t === 'pickupDrop' ||
        msg.t === 'answer' ||
        msg.t === 'acceptQuestion' ||
        msg.t === 'declineQuestion'
      ) {
        return;
      }
    }
    switch (msg.t) {
      case 'join': {
        if (this.code && msg.code !== this.code) {
          this.sendTo(c, { t: 'error', reason: 'wrong-code' });
          return;
        }
        c.name = sanitizeName(msg.name) || `Player ${this.seq}`;
        c.skin = typeof msg.skin === 'string' ? msg.skin : 'classic';
        c.joined = true;
        if (this.phase === 'build') this.resetSkipVotes(); // a new voter joined → restart the tally
        this.broadcastLobby();
        if (this.phase !== 'lobby' && c.role === 'player') this.sendInventory(c);
        break;
      }
      case 'move': {
        // never trust the client: reject malformed / non-finite coords (NaN would
        // poison zombie targeting + the sword range check)
        if (!c.joined || !Array.isArray(msg.pos) || msg.pos.length < 3) return;
        if (!msg.pos.every(Number.isFinite) || !Number.isFinite(msg.yaw) || !Number.isFinite(msg.pitch)) return;
        c.x = msg.pos[0]!;
        c.y = msg.pos[1]!;
        c.z = msg.pos[2]!;
        c.yaw = msg.yaw;
        c.pitch = msg.pitch;
        c.anim = typeof msg.anim === 'string' ? msg.anim : '';
        break;
      }
      case 'attack': {
        if (!c.joined || c.role === 'host' || this.phase !== 'wave' || c.hp <= 0) return;
        const ws = activeWeaponStats(c.inv);
        if (this.elapsed - c.lastAttack < ws.cooldownSec) return; // anti-spam: gate the swing rate
        c.lastAttack = this.elapsed;
        const res = this.zombies.attack(msg.targetId, c.x, c.z, ws.damage, ws.knockback, ws.reach, c.id, (x, y, z, stage) =>
          this.broadcastCrack(x, y, z, stage),
        );
        if (res === 'kill') {
          c.statKills++;
          c.coins += coinsForKill(this.wave); // bounty scales with the wave
          this.sendInventory(c); // coins changed
        }
        if (res !== 'miss') this.broadcast({ t: 'event', kind: res, data: { id: msg.targetId, by: c.id, dmg: ws.damage } });
        break;
      }
      case 'break': {
        if (!c.joined || c.ghost || !this.inGame()) return; // ghosts can't interact
        // survival players may only break blocks players placed this match (never terrain);
        // the host (creative) can break anything breakable.
        const set = this.world.tryBreak(msg.x, msg.y, msg.z, c.role !== 'host');
        if (set) this.broadcast({ t: 'blockSet', ...set });
        break;
      }
      case 'place': {
        if (!c.joined || c.ghost || !this.inGame()) return;
        if (c.role === 'host') {
          const set = this.world.tryPlace(msg.x, msg.y, msg.z, msg.id); // host = creative: any placeable block, unlimited
          if (set) this.broadcast({ t: 'blockSet', ...set });
        } else {
          if (c.inv.barricades <= 0) return; // survival: out of blocks
          const set = this.world.tryPlace(msg.x, msg.y, msg.z, BARRICADE_BLOCK); // server forces the barricade block
          if (set) {
            c.inv.barricades--;
            this.sendInventory(c);
            this.broadcast({ t: 'blockSet', ...set });
          }
        }
        break;
      }
      case 'useItem': {
        if (!c.joined || c.role === 'host' || c.ghost || !this.inGame()) return;
        this.useItem(c, msg.item);
        break;
      }
      case 'answer': {
        this.handleAnswer(c, msg.questionId, msg.choice);
        break;
      }
      case 'acceptQuestion': {
        this.handleAccept(c, msg.qid);
        break;
      }
      case 'declineQuestion': {
        this.handleDecline(c, msg.qid);
        break;
      }
      case 'pickupDrop': {
        if (!c.joined || c.role === 'host' || c.ghost) return;
        // weapon crates only grab if there's a free slot; everything else always collects
        const got = this.drops.collect(msg.dropId, c.x, c.y, c.z, pickupRadiusFor(c.inv), (contents) =>
          contents.kind === 'weapon' ? c.inv.weapons.length < MAX_WEAPON_SLOTS : true,
        );
        if (got) {
          if (got.kind === 'weapon' && got.weapon) addWeapon(c.inv, got.weapon);
          else if (got.kind !== 'weapon') grantItem(c.inv, got.kind);
          this.sendInventory(c);
          this.broadcast({ t: 'event', kind: 'pickup', data: { dropId: msg.dropId, by: c.id, item: got.kind } });
        }
        break;
      }
      case 'shop':
        this.handleShop(c, msg.action);
        break;
      case 'voteSkip': {
        // survival players vote to end the prep phase early (unanimous = skip)
        if (!c.joined || c.role === 'host' || this.phase !== 'build') return;
        c.votedSkip = !!msg.ready;
        this.checkSkipVote();
        break;
      }
      case 'chat': {
        if (!c.joined) return;
        this.broadcast({ t: 'chat', from: c.name, text: String(msg.text).slice(0, 200) });
        break;
      }
      case 'ping':
        this.sendTo(c, { t: 'pong', ts: msg.ts });
        break;
      case 'host:start':
        if (c.role === 'host' && (this.phase === 'lobby' || this.phase === 'ended')) this.startGame();
        break;
      case 'host:difficulty':
        if (c.role === 'host' && (this.phase === 'lobby' || this.phase === 'build')) {
          if (msg.difficulty === 'easy' || msg.difficulty === 'normal' || msg.difficulty === 'hard') {
            this.difficulty = msg.difficulty;
          }
        }
        break;
      case 'host:pause':
        if (c.role === 'host' && this.inGame()) {
          this.paused = !this.paused;
          this.broadcast({ t: 'event', kind: 'paused', data: { paused: this.paused } });
        }
        break;
      case 'host:skip':
        if (c.role === 'host') this.hostSkip();
        break;
      case 'host:question':
        // teacher forces a team question now (only mid-wave, none already active)
        if (c.role === 'host' && this.phase === 'wave') this.startQuestion();
        break;
      case 'host:end':
        if (c.role === 'host' && this.phase !== 'lobby') this.endGame(false);
        break;
      case 'host:kick': {
        if (c.role !== 'host') return;
        const victim = this.clients.get(msg.playerId);
        if (victim && victim.role !== 'host') {
          if (victim.token) this.kickedTokens.add(victim.token); // block the auto-reconnect from reclaiming the slot
          this.sendTo(victim, { t: 'error', reason: 'kicked' });
          try {
            victim.ws.close();
          } catch {
            /* ignore */
          }
          this.clients.delete(victim.id); // permanent removal, regardless of phase (NOT leave(), which keeps the slot mid-game)
          if (!this.hasConnectedClients()) this.resetToLobby();
          this.broadcastLobby();
        }
        break;
      }
      default:
        break;
    }
  }

  // ── phase machine ──
  private inGame(): boolean {
    // 'question' is no longer a phase (questions fire mid-wave now)
    return this.phase === 'build' || this.phase === 'wave';
  }

  private startGame(): void {
    this.baseHp = BASE_HP;
    this.zombies.reset();
    this.drops.clear();
    this.question = null;
    this.askQueue = [];
    this.wave = 1;
    for (const c of this.clients.values()) {
      c.hp = PLAYER_HP;
      c.inv = cloneLoadout();
      c.coins = 0; // a brand-new game resets the economy
      c.votedSkip = false;
      c.ghost = false; // a new game un-ghosts anyone who was dead when the last one ended
      c.ghostQ = null;
      c.ghostQNext = 0;
      c.airborneTime = 0;
      c.groundY = c.y;
      c.statQAsked = 0;
      c.statQCorrect = 0;
      c.statKills = 0;
      c.statDeaths = 0;
    }
    this.enterBuild();
    this.broadcastLobby(); // lobby(build) makes clients build their NetClient (subscribing it)…
    for (const c of this.clients.values()) if (c.role === 'player') this.sendInventory(c); // …then inventory lands
  }

  private enterBuild(): void {
    this.respawnGhosts(); // dead players come back for the next prep (death cost = the wave just played)
    this.phase = 'build';
    this.phaseTimer = PREP_PHASE_SEC; // the long "prep" phase (shop + rebuild); skippable by vote
    this.resetSkipVotes();
    this.broadcast({ t: 'event', kind: 'buildStart', data: { wave: this.wave } });
  }

  /** Clear everyone's prep-phase skip vote (each prep phase + when a new voter joins). */
  private resetSkipVotes(): void {
    for (const c of this.clients.values()) c.votedSkip = false;
  }

  /** Connected survival players who voted to skip, and how many there are in total. */
  private skipTally(): { votes: number; needed: number } {
    let votes = 0;
    let needed = 0;
    for (const c of this.clients.values()) {
      if (!c.joined || !c.connected || c.role !== 'player') continue;
      needed++;
      if (c.votedSkip) votes++;
    }
    return { votes, needed };
  }

  /** If every connected survival player has voted to skip prep, start the wave. */
  private checkSkipVote(): void {
    if (this.phase !== 'build') return;
    const { votes, needed } = this.skipTally();
    if (needed >= 1 && votes >= needed) this.startWave(); // unanimous (host not counted)
  }

  private startWave(): void {
    this.phase = 'wave';
    this.phaseTimer = -1;
    this.question = null;
    const cfg = waveConfig(this.wave, this.difficulty);
    this.zombies.beginWave(cfg.count, cfg.hp, cfg.speed);
    // schedule 1–2 team questions to fire at random moments DURING this wave
    // (VOXEL_TEST_NO_AUTO_Q disables auto-scheduling so tests can drive via host:question)
    this.qPending = process.env.VOXEL_TEST_NO_AUTO_Q === '1' ? 0 : randInt(QUESTIONS_PER_WAVE_MIN, QUESTIONS_PER_WAVE_MAX);
    this.qTimer = randFloat(QUESTION_DELAY_MIN_SEC, QUESTION_DELAY_MAX_SEC);
    this.broadcast({ t: 'event', kind: 'waveStart', data: { wave: this.wave, count: cfg.count } });
  }

  /** Fire a team question NOW (mid-wave) using the OPT-IN accept flow. No-op if one is
   *  already active or there's no eligible alive player / no question in the bank. */
  private startQuestion(): boolean {
    if (this.question || this.phase !== 'wave') return false;
    const order = this.aliveAskOrder(); // alive, connected, non-host, non-ghost — fair rotation
    if (order.length === 0) return false; // nobody alive to ask right now
    const q = this.bank.pick(waveConfig(this.wave, this.difficulty).level);
    if (!q) return false; // empty bank
    this.question = {
      q,
      qid: this.nextQid++,
      order,
      idx: -1,
      declines: 0,
      stage: 'offer',
      targetId: '',
      decideTimer: 0,
      answerTimer: 0,
      answered: false,
    };
    this.offerTo(0); // prompt the first player to accept
    return true;
  }

  /** Send the accept prompt to order[from] (skipping anyone no longer eligible). */
  private offerTo(from: number): void {
    const aq = this.question;
    if (!aq) return;
    let idx = from;
    while (idx < aq.order.length && !this.canBeOffered(aq.order[idx]!)) idx++;
    if (idx >= aq.order.length || aq.declines >= QUESTION_MAX_DECLINES) {
      this.resolveQuestion(false, null, aq.q); // ran out of players / too many declines → reduced reward
      return;
    }
    const t = this.clients.get(aq.order[idx]!)!;
    aq.idx = idx;
    aq.stage = 'offer';
    aq.targetId = t.id;
    aq.decideTimer = QUESTION_DECIDE_SEC;
    this.phaseTimer = QUESTION_DECIDE_SEC;
    this.broadcast({ t: 'questionOffer', qid: aq.qid, targetPlayerId: t.id, targetName: t.name, decideTime: QUESTION_DECIDE_SEC });
  }

  /** A player still alive/connected and eligible to be offered the question? */
  private canBeOffered(id: string): boolean {
    const c = this.clients.get(id);
    return !!c && c.joined && c.connected && !c.ghost && c.role === 'player' && c.hp > 0;
  }

  /** Move past the current offer. `declined` (timeout / active decline) counts toward the cap. */
  private advanceOffer(declined: boolean): void {
    const aq = this.question;
    if (!aq || aq.stage !== 'offer') return;
    if (declined) aq.declines++;
    if (aq.declines >= QUESTION_MAX_DECLINES) {
      this.resolveQuestion(false, null, aq.q);
      return;
    }
    this.offerTo(aq.idx + 1);
  }

  private handleAccept(c: Client, qid: number): void {
    const aq = this.question;
    if (!aq || aq.stage !== 'offer' || aq.qid !== qid || aq.targetId !== c.id) return;
    if (!this.canBeOffered(c.id)) return; // ghosts / disconnected can't accept
    const cfg = waveConfig(this.wave, this.difficulty);
    aq.stage = 'answer';
    aq.answered = false;
    aq.answerTimer = cfg.answerTimeSec;
    this.phaseTimer = cfg.answerTimeSec;
    c.statQAsked++; // accepting = genuinely being asked (declines don't count)
    this.broadcast({
      t: 'question',
      id: aq.qid,
      text: aq.q.text,
      choices: aq.q.choices,
      answerTime: cfg.answerTimeSec,
      targetPlayerId: c.id,
      targetName: c.name,
      bonus: false,
    });
  }

  private handleDecline(c: Client, qid: number): void {
    const aq = this.question;
    if (!aq || aq.stage !== 'offer' || aq.qid !== qid || aq.targetId !== c.id) return;
    this.advanceOffer(true); // active pass → counts like a timeout
  }

  private handleAnswer(c: Client, qid: number, choice: number): void {
    // a ghost's solo bonus question (repairs the base)
    if (c.ghostQ && c.ghostQ.qid === qid) {
      this.resolveGhostQuestion(c, choice === c.ghostQ.correct);
      return;
    }
    // the team between-wave question — only the accepter, only in the answer stage
    const aq = this.question;
    if (!aq || aq.stage !== 'answer' || aq.answered || aq.qid !== qid || aq.targetId !== c.id) return;
    if (c.ghost) return; // defensive: a ghost may never answer the team question
    aq.answered = true;
    const correct = choice === aq.q.correct;
    let coinBonus = 0;
    if (correct) {
      c.statQCorrect++;
      coinBonus = QUESTION_ACCEPT_BONUS; // personal reward for accepting AND answering right
      c.coins += coinBonus;
      this.sendInventory(c); // coins changed
    }
    this.resolveQuestion(correct, c.name, aq.q, coinBonus);
  }

  private resolveGhostQuestion(c: Client, correct: boolean): void {
    const gq = c.ghostQ;
    if (!gq) return;
    if (correct) {
      this.baseHp = Math.min(BASE_HP, this.baseHp + GHOST_BASE_REPAIR);
      c.statQCorrect++;
    }
    this.sendTo(c, {
      t: 'questionResult',
      questionId: gq.qid,
      correct,
      correctChoice: gq.correct,
      rewardTier: correct ? 2 : 0,
      answeredBy: correct ? c.name : null,
      bonus: true,
      coinBonus: 0,
    });
    c.ghostQ = null;
    c.ghostQNext = this.elapsed + GHOST_QUESTION_COOLDOWN_SEC;
  }

  /** While dead, ghosts get solo bonus questions; a correct answer repairs the base a little. */
  private offerGhostQuestions(): void {
    for (const c of this.clients.values()) {
      if (!c.ghost || !c.connected || c.role !== 'player') continue;
      if (c.ghostQ) {
        if (this.elapsed > c.ghostQ.deadline) this.resolveGhostQuestion(c, false); // timed out
        continue;
      }
      if (this.elapsed < c.ghostQNext) continue;
      const q = this.bank.pick('easy');
      if (!q) {
        c.ghostQNext = this.elapsed + GHOST_QUESTION_COOLDOWN_SEC;
        continue;
      }
      const qid = this.nextQid++;
      c.ghostQ = { qid, correct: q.correct, deadline: this.elapsed + GHOST_ANSWER_TIME_SEC };
      c.statQAsked++;
      this.sendTo(c, {
        t: 'question',
        id: qid,
        text: q.text,
        choices: q.choices,
        answerTime: GHOST_ANSWER_TIME_SEC,
        targetPlayerId: c.id,
        targetName: c.name,
        bonus: true,
      });
    }
  }

  /** Bring every ghost back to life (starting loadout only — death has a cost). */
  private respawnGhosts(): void {
    for (const c of this.clients.values()) {
      if (!c.ghost) continue;
      c.ghost = false;
      c.ghostQ = null;
      c.inv = cloneLoadout(); // death cost: lose all items/upgrades (coins are kept)
      c.hp = maxHpFor(c.inv); // back to base max (the +maxHP power-up was just lost)
      const sp = arenaSpawn(Number(c.id.replace(/\D/g, '')) || 1);
      c.x = sp.x;
      c.y = sp.y;
      c.z = sp.z;
      c.groundY = sp.y;
      c.airborneTime = 0;
      this.sendTo(c, { t: 'correction', pos: [sp.x, sp.y, sp.z] });
      if (c.connected) this.sendInventory(c);
      this.broadcast({ t: 'event', kind: 'respawn', data: { id: c.id } });
    }
  }

  /** Resolve the CURRENT mid-wave team question: reveal result, drop the reward crates,
   *  clear it. The wave keeps running (this no longer advances the round). */
  private resolveQuestion(correct: boolean, answeredBy: string | null, q: Question | null, coinBonus = 0): void {
    const tier: RewardTier = correct ? 2 : 1; // full on a correct answer, reduced otherwise
    if (q) {
      this.broadcast({
        t: 'questionResult',
        questionId: this.question?.qid ?? -1,
        correct,
        correctChoice: q.correct,
        rewardTier: tier,
        answeredBy,
        bonus: false,
        coinBonus,
      });
    }
    // rotate the asked-queue so a different player gets first dibs next time
    if (this.askQueue.length > 1) this.askQueue.push(this.askQueue.shift()!);
    const players = [...this.clients.values()].filter((c) => c.joined && c.connected && c.role === 'player').length;
    const crates = cratesForTier(tier, Math.max(1, players));
    if (crates > 0) this.drops.spawnBatch(crates);
    this.question = null;
    // after a question resolves, schedule the next one (if this wave has more to give)
    if (this.qPending > 0) this.qTimer = randFloat(QUESTION_DELAY_MIN_SEC, QUESTION_DELAY_MAX_SEC);
  }

  private advanceRound(): void {
    this.wave++;
    if (this.wave > MAX_WAVE) this.endGame(true);
    else this.enterBuild();
  }

  private endGame(victory: boolean): void {
    this.phase = 'ended';
    this.phaseTimer = -1;
    this.zombies.reset();
    this.drops.clear();
    this.question = null;
    const statsFile = this.writeStatsCsv(victory); // teacher-facing per-player results
    this.broadcast({ t: 'gameOver', stats: { victory, wave: this.wave, statsFile: statsFile ?? undefined } });
    this.broadcastLobby();
  }

  /** Write per-player results to a CSV next to the host (exe). Returns the path, or null. */
  private writeStatsCsv(victory: boolean): string | null {
    try {
      const players = [...this.clients.values()].filter((c) => c.joined && c.role === 'player');
      const now = new Date();
      const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const file = path.join(process.cwd(), `voxelcraft-stats-${stamp}.csv`);
      const rows: string[] = [];
      rows.push(`VoxelCraft results: ${victory ? 'VICTORY' : 'DEFEAT'} at wave ${Math.min(this.wave, MAX_WAVE)} (${now.toISOString()})`);
      rows.push('');
      rows.push('Player,Questions Asked,Questions Correct,Accuracy %,Zombies Killed,Deaths');
      for (const c of players) {
        const acc = c.statQAsked > 0 ? Math.round((c.statQCorrect / c.statQAsked) * 100) : 0;
        const name = `"${(c.name || c.id).replace(/"/g, '""')}"`;
        rows.push([name, c.statQAsked, c.statQCorrect, acc, c.statKills, c.statDeaths].join(','));
      }
      fs.writeFileSync(file, rows.join('\r\n') + '\r\n', 'utf8');
      console.log(`[stats] saved results → ${file}`);
      return file;
    } catch (e) {
      console.error('[stats] failed to write CSV:', (e as Error).message);
      return null;
    }
  }

  /** Back to a clean lobby (room emptied) — drops the game state, edits and any stale slots. */
  private resetToLobby(): void {
    this.phase = 'lobby';
    this.wave = 0;
    this.phaseTimer = -1;
    this.paused = false;
    this.baseHp = BASE_HP;
    this.zombies.reset();
    this.drops.clear();
    this.question = null;
    this.askQueue = [];
    this.world.clear();
    this.clients.clear(); // drop any kept-disconnected slots — nobody live remains
    this.kickedTokens.clear(); // fresh session → kicked players may rejoin
    this.hostId = null;
  }

  /** Remove players who dropped and never reconnected within the grace window. */
  private pruneStaleClients(): void {
    let changed = false;
    for (const c of [...this.clients.values()]) {
      if (!c.connected && this.elapsed - c.disconnectedAt > RECONNECT_GRACE_SEC) {
        this.clients.delete(c.id);
        if (this.hostId === c.id) this.hostId = null;
        changed = true;
      }
    }
    if (changed) {
      if (!this.hasConnectedClients()) this.resetToLobby();
      this.broadcastLobby();
    }
  }

  private hostSkip(): void {
    if (this.phase === 'build') this.startWave();
    else if (this.phase === 'wave') this.endWave(); // skip the wave → next prep
  }

  /** End the current wave: cancel any in-flight question, clear zombies, go to the next
   *  round (→ prep, where ghosts respawn). Called on a natural clear or a host skip. */
  private endWave(): void {
    this.question = null;
    this.qPending = 0;
    this.zombies.reset();
    this.advanceRound();
  }

  /** Fair-rotation order of the players who may be OFFERED the team question:
   *  alive, connected, non-host, NON-GHOST. Ghosts are excluded entirely (they only
   *  get their own bonus questions). Keeps prior rotation order; appends new players. */
  private aliveAskOrder(): string[] {
    const eligible = [...this.clients.values()].filter(
      (c) => c.joined && c.connected && c.role === 'player' && !c.ghost && c.hp > 0,
    );
    const ids = new Set(eligible.map((c) => c.id));
    this.askQueue = this.askQueue.filter((id) => ids.has(id)); // drop anyone no longer eligible
    for (const c of eligible) if (!this.askQueue.includes(c.id)) this.askQueue.push(c.id); // append newcomers
    return [...this.askQueue];
  }

  private useItem(c: Client, item: 'potion' | 'repairKit'): void {
    if (item === 'potion') {
      const maxHp = maxHpFor(c.inv);
      if (c.inv.potions <= 0 || c.hp >= maxHp) return;
      c.inv.potions--;
      c.hp = Math.min(maxHp, c.hp + POTION_HEAL);
      this.sendInventory(c);
      this.broadcast({ t: 'event', kind: 'heal', data: { by: c.id } });
    } else {
      if (c.inv.repairKits <= 0 || this.baseHp >= BASE_HP) return;
      c.inv.repairKits--;
      this.baseHp = Math.min(BASE_HP, this.baseHp + REPAIR_KIT_HP);
      this.sendInventory(c);
      this.broadcast({ t: 'event', kind: 'baseRepair', data: { by: c.id } });
    }
  }

  /** Server-authoritative shop. Purchases only during prep; weapon-switch any time in-game. */
  private handleShop(c: Client, action: ShopAction): void {
    if (!c.joined || c.role === 'host' || c.ghost || !this.inGame()) return;
    const inv = c.inv;

    // switching the equipped weapon is allowed mid-fight (no purchase)
    if (action.kind === 'setActiveWeapon') {
      if (action.slot >= 0 && action.slot < inv.weapons.length) {
        inv.activeWeapon = action.slot;
        this.sendInventory(c);
      }
      return;
    }

    if (this.phase !== 'build') return; // the shop is open during the prep phase only

    const deny = (reason: string): void => this.sendTo(c, { t: 'event', kind: 'shopDenied', data: { reason } });
    const has = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);
    const pay = (cost: number): boolean => {
      // reject non-finite costs too — a malformed catalog key must never poison coins to NaN
      if (!Number.isFinite(cost) || cost < 0 || c.coins < cost) {
        deny(cost < 0 ? 'maxed' : 'cant-afford');
        return false;
      }
      c.coins -= cost;
      return true;
    };

    switch (action.kind) {
      case 'buyWeapon': {
        if (!has(WEAPONS, action.weapon)) return; // reject prototype-chain keys ("__proto__" etc.)
        if (inv.weapons.length >= MAX_WEAPON_SLOTS) return deny('slots-full');
        if (!pay(weaponBuyCost(action.weapon))) return;
        addWeapon(inv, { type: action.weapon, level: 1 });
        inv.activeWeapon = inv.weapons.length - 1; // equip what you just bought
        break;
      }
      case 'upgradeWeapon': {
        const w = inv.weapons[action.slot];
        if (!w) return;
        if (!pay(weaponUpgradeCost(w))) return;
        w.level += 1;
        break;
      }
      case 'sellWeapon': {
        const w = inv.weapons[action.slot];
        if (!w) return;
        c.coins += weaponSellRefund(w);
        inv.weapons.splice(action.slot, 1);
        if (inv.activeWeapon >= inv.weapons.length) inv.activeWeapon = Math.max(0, inv.weapons.length - 1);
        break;
      }
      case 'dropWeapon': {
        const w = inv.weapons[action.slot];
        if (!w) return;
        inv.weapons.splice(action.slot, 1);
        if (inv.activeWeapon >= inv.weapons.length) inv.activeWeapon = Math.max(0, inv.weapons.length - 1);
        this.drops.spawnWeapon(c.x, c.z, w); // a teammate can grab the crate
        this.broadcast({ t: 'event', kind: 'weaponDropped', data: { by: c.id } });
        break;
      }
      case 'buyArmor': {
        if (!pay(armorUpgradeCost(inv.armorTier))) return;
        inv.armorTier += 1;
        break;
      }
      case 'buyPowerup': {
        if (action.powerup !== 'speed' && action.powerup !== 'maxhp' && action.powerup !== 'magnet') return;
        if (!pay(powerupCost(inv, action.powerup))) return;
        if (action.powerup === 'speed') inv.speedTier += 1;
        else if (action.powerup === 'maxhp') {
          inv.maxHpTier += 1;
          c.hp = Math.min(maxHpFor(inv), c.hp + MAXHP_PER_TIER); // also tops you up by the gained HP
        } else inv.magnet = true;
        break;
      }
      case 'buyConsumable': {
        if (action.item !== 'potion' && action.item !== 'repairKit' && action.item !== 'barricade') return;
        if (!pay(SHOP_CONSUMABLES[action.item].price)) return;
        if (action.item === 'potion') inv.potions += 1;
        else if (action.item === 'repairKit') inv.repairKits += 1;
        else inv.barricades += BARRICADE_BUNDLE;
        break;
      }
      default:
        return;
    }
    this.sendInventory(c);
  }

  // ── simulation tick (SERVER_TICK_HZ) ──
  private tick(): void {
    this.pruneStaleClients(); // expire players who dropped and never came back
    if (this.phase === 'lobby' || this.phase === 'ended' || this.clients.size === 0) return;
    if (!this.paused) {
      this.elapsed += TICK_DT;
      this.timeOfDay = (this.timeOfDay + TICK_DT / DAY_LENGTH_SEC) % 1;
      this.stepPhase(TICK_DT);
      this.enforceNoFly(TICK_DT); // reject sustained flight from survival players
    }
    if (++this.tickCount % SNAPSHOT_EVERY === 0) this.broadcastSnapshot();
  }

  private stepPhase(dt: number): void {
    if (this.phase === 'build') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) this.startWave();
    } else if (this.phase === 'wave') {
      const targets: { id: string; x: number; y: number; z: number }[] = [];
      for (const c of this.clients.values()) {
        if (c.joined && c.role === 'player' && c.hp > 0) targets.push({ id: c.id, x: c.x, y: c.y, z: c.z });
      }
      this.zombies.step(
        dt,
        targets,
        this.elapsed,
        (pid, dmg, fx, fz) => this.damagePlayer(pid, dmg, fx, fz),
        (dmg) => this.damageBase(dmg),
        (x, y, z) => this.zombieBreakBlock(x, y, z),
        (x, y, z, stage) => this.broadcastCrack(x, y, z, stage),
      );
      this.offerGhostQuestions(); // dead players answer bonus questions to repair the base
      this.stepQuestions(dt); // mid-wave team questions: schedule + drive the offer/answer flow
      if (this.zombies.cleared) this.endWave(); // wave done → next prep (ghosts respawn there)
    }
  }

  /** Mid-wave team questions: fire one when the timer is due (random window), then drive
   *  the active question's offer/answer countdown. Runs every wave tick. */
  private stepQuestions(dt: number): void {
    const aq = this.question;
    if (!aq) {
      // none active → count down to the next scheduled one
      if (this.qPending <= 0) return;
      this.qTimer -= dt;
      if (this.qTimer <= 0) {
        if (this.startQuestion()) this.qPending--; // fired; retry shortly if nobody was alive
        else this.qTimer = 3;
      }
      return;
    }
    if (aq.stage === 'offer') {
      // disconnected / no-longer-eligible target → pass to the next immediately (no 10s wait)
      if (!this.canBeOffered(aq.targetId)) {
        this.offerTo(aq.idx + 1);
        return;
      }
      aq.decideTimer -= dt;
      if (aq.decideTimer <= 0) this.advanceOffer(true); // declined by timeout → next player
    } else {
      // answer stage
      const target = this.clients.get(aq.targetId);
      if (!target || !target.connected) {
        this.resolveQuestion(false, null, aq.q); // the accepter dropped → unanswered (reduced)
        return;
      }
      aq.answerTimer -= dt;
      if (aq.answerTimer <= 0) this.resolveQuestion(false, null, aq.q); // timed out
    }
  }

  /** Progressive block-crack FX while a zombie chews a placed block (stage 1..N; 0 clears). */
  private broadcastCrack(x: number, y: number, z: number, stage: number): void {
    this.broadcast({ t: 'event', kind: 'blockCrack', data: { x, y, z, stage } });
  }

  /** A zombie finished smashing a player-placed block. Remove it (placed-only, never
   *  terrain/base) and broadcast the change + an FX event for the break sound/particles. */
  private zombieBreakBlock(x: number, y: number, z: number): void {
    if (!this.world.isPlaced(x, y, z)) return; // defensive: zombies smash only player blocks
    const set = this.world.tryBreak(x, y, z, true);
    if (set) {
      this.broadcast({ t: 'blockSet', ...set });
      this.broadcast({ t: 'event', kind: 'blockBreak', data: { x, y, z } });
    }
  }

  private damageBase(dmg: number): void {
    this.baseHp = Math.max(0, this.baseHp - dmg);
    // everyone gets a throttled "base under attack" alert (banner + sound + bar flash)
    if (this.baseHp > 0 && this.elapsed - this.lastBaseAlert >= BASE_ALERT_COOLDOWN_SEC) {
      this.lastBaseAlert = this.elapsed;
      this.broadcast({ t: 'event', kind: 'baseHit', data: { baseHp: this.baseHp } });
    }
    if (this.baseHp <= 0) this.endGame(false);
  }

  private damagePlayer(pid: string, dmg: number, fromX = 0, fromZ = 0): void {
    const c = this.clients.get(pid);
    if (!c || c.role === 'host' || c.ghost || c.hp <= 0) return; // host is immortal; ghosts are already down
    const reduced = dmg * (1 - armorReduction(c.inv.armorTier)); // armor softens the blow
    c.hp = Math.max(0, c.hp - reduced);
    // shove the victim away from the zombie (the client owns movement, so we send the
    // impulse and it integrates it — same pattern as a position correction)
    const dx = c.x - fromX;
    const dz = c.z - fromZ;
    const d = Math.hypot(dx, dz) || 1;
    const k = ZOMBIE.knockbackToPlayer;
    this.broadcast({
      t: 'event',
      kind: 'playerHit',
      data: { id: pid, kx: (dx / d) * k, kz: (dz / d) * k, hp: c.hp },
    });
    if (c.hp <= 0) {
      // death → ghost spectator until the wave ends (no instant respawn)
      c.ghost = true;
      c.ghostQ = null;
      c.ghostQNext = this.elapsed + 1.5; // first bonus question shortly after death
      c.statDeaths++;
      this.broadcast({ t: 'event', kind: 'death', data: { id: pid } });
    }
  }

  /** Server-side anti-fly: a survival player who stays airborne and high for too long
   *  is rubber-banded back to their last grounded position (catches a modified client). */
  private enforceNoFly(dt: number): void {
    for (const c of this.clients.values()) {
      if (!c.joined || !c.connected || c.role === 'host' || c.ghost || c.hp <= 0) continue;
      if (this.isSupported(c)) {
        c.groundY = c.y;
        c.airborneTime = 0;
      } else {
        c.airborneTime += dt;
        if (c.airborneTime > FLY_GRACE_SEC && c.y - c.groundY > FLY_MAX_RISE) {
          c.y = c.groundY;
          c.airborneTime = 0;
          this.sendTo(c, { t: 'correction', pos: [c.x, c.groundY, c.z] });
          this.broadcast({ t: 'event', kind: 'antifly', data: { id: c.id } });
        }
      }
    }
  }

  /** Is there a solid block directly under the player's feet (any AABB corner)? */
  private isSupported(c: Client): boolean {
    const fy = Math.floor(c.y - 0.1);
    if (fy < 0) return true; // below the world → don't false-flag
    if (fy >= ARENA_TOP) return false; // above the wall: nothing solid can be there → flying
    const hw = 0.3;
    for (const dx of [-hw, hw]) {
      for (const dz of [-hw, hw]) {
        if (isSolid(this.world.getBlock(Math.floor(c.x + dx), fy, Math.floor(c.z + dz)))) return true;
      }
    }
    return false;
  }

  private playerSnapshots(): PlayerSnapshot[] {
    const out: PlayerSnapshot[] = [];
    for (const c of this.clients.values()) {
      if (!c.joined || !c.connected) continue; // disconnected players are hidden until they reconnect
      out.push({
        id: c.id,
        pos: [c.x, c.y, c.z],
        yaw: c.yaw,
        pitch: c.pitch,
        hp: c.hp,
        role: c.role,
        dead: c.ghost,
        anim: c.anim,
        kills: c.statKills,
        qCorrect: c.statQCorrect,
        coins: c.coins,
      });
    }
    return out;
  }

  private broadcastSnapshot(): void {
    const tally = this.phase === 'build' ? this.skipTally() : { votes: 0, needed: 0 };
    this.broadcast({
      t: 'snapshot',
      players: this.playerSnapshots(),
      zombies: this.zombies.snapshot(),
      drops: this.drops.snapshot(),
      baseHp: this.baseHp,
      wave: this.wave,
      phase: this.phase,
      phaseTimer: this.phase === 'build' ? Math.max(0, this.phaseTimer) : -1, // prep countdown (questions self-count client-side)
      paused: this.paused,
      timeOfDay: this.timeOfDay,
      skipVotes: tally.votes,
      skipNeeded: tally.needed,
    });
  }

  private lobbyPlayers(): LobbyPlayer[] {
    const out: LobbyPlayer[] = [];
    for (const c of this.clients.values()) {
      if (c.joined && c.connected) out.push({ id: c.id, name: c.name, skin: c.skin, role: c.role, ready: true });
    }
    return out;
  }

  private broadcastLobby(): void {
    this.broadcast({ t: 'lobby', players: this.lobbyPlayers(), phase: this.phase });
  }

  private sendInventory(c: Client): void {
    this.sendTo(c, { t: 'inventory', inv: this.cloneInv(c.inv), coins: c.coins });
  }

  /** Deep copy of an inventory for transport (never share the weapons array reference). */
  private cloneInv(inv: PlayerInventory): PlayerInventory {
    return { ...inv, weapons: inv.weapons.map((w) => ({ ...w })) };
  }

  private broadcast(msg: ServerMessage): void {
    const data = encode(msg);
    for (const c of this.clients.values()) safeSend(c.ws, data);
  }

  private sendTo(c: Client, msg: ServerMessage): void {
    safeSend(c.ws, encode(msg));
  }
}
