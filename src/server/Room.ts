// One classroom room. Lobby + authoritative arena (ServerWorld) + server-side
// zombies & combat (M3). Simulates at SERVER_TICK_HZ and broadcasts a snapshot at
// ~half that. Server decides every gameplay outcome; clients send intent only.
// Pure Node — NO Three.js / DOM.

import { WebSocket } from 'ws';
import {
  encode,
  type ArenaConfig,
  type ClientMessage,
  type GamePhase,
  type LobbyPlayer,
  type PlayerSnapshot,
  type Role,
  type ServerMessage,
} from '../shared/protocol';
import { arenaSpawn, ARENA } from '../shared/arena';
import { BASE_HP, PLAYER_HP, SNAPSHOT_HZ, SERVER_TICK_HZ, SWORD } from '../shared/gameRules';
import { ServerWorld } from './ServerWorld';
import { ZombieAI } from './ZombieAI';

interface Client {
  id: string;
  ws: WebSocket;
  name: string;
  skin: string;
  role: Role;
  joined: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  anim: string;
  hp: number;
  lastAttack: number;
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
  private hostId: string | null = null;
  private seq = 0;
  private timeOfDay = 0.3;
  private baseHp = BASE_HP;
  private elapsed = 0;
  private tickCount = 0;

  constructor(code: string, seed: number, lanUrls: string[]) {
    this.code = code;
    this.seed = seed;
    this.lanUrls = lanUrls;
    setInterval(() => this.tick(), Math.round(1000 / SERVER_TICK_HZ));
  }

  get playerCount(): number {
    return this.clients.size;
  }

  join(ws: WebSocket, wantHost: boolean): string {
    const id = 'p' + ++this.seq;

    let role: Role = 'player';
    if (wantHost) {
      role = 'host';
      const prev = this.hostId ? this.clients.get(this.hostId) : undefined;
      if (prev) prev.role = 'player';
      this.hostId = id;
    } else if (this.hostId === null) {
      role = 'host';
      this.hostId = id;
    }

    const spawn = arenaSpawn(this.seq);
    const client: Client = {
      id, ws, role,
      name: role === 'host' ? 'Host' : '',
      skin: 'classic',
      joined: role === 'host',
      x: spawn.x, y: spawn.y, z: spawn.z, yaw: 0, pitch: 0, anim: '',
      hp: PLAYER_HP, lastAttack: 0,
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
    for (const e of this.world.allEdits()) this.sendTo(client, { t: 'blockSet', ...e });
    this.broadcastLobby();
    return id;
  }

  leave(id: string): void {
    if (!this.clients.delete(id)) return;
    if (this.hostId === id) this.hostId = null;
    this.broadcastLobby();
  }

  handle(id: string, msg: ClientMessage): void {
    const c = this.clients.get(id);
    if (!c) return;
    switch (msg.t) {
      case 'join': {
        if (this.code && msg.code !== this.code) {
          this.sendTo(c, { t: 'error', reason: 'wrong-code' });
          return;
        }
        c.name = sanitizeName(msg.name) || `Player ${this.seq}`;
        c.skin = typeof msg.skin === 'string' ? msg.skin : 'classic';
        c.joined = true;
        this.broadcastLobby();
        break;
      }
      case 'move': {
        if (!c.joined || !Array.isArray(msg.pos)) return;
        c.x = msg.pos[0];
        c.y = msg.pos[1];
        c.z = msg.pos[2];
        c.yaw = msg.yaw;
        c.pitch = msg.pitch;
        c.anim = typeof msg.anim === 'string' ? msg.anim : '';
        break;
      }
      case 'attack': {
        if (!c.joined || c.role === 'host' || this.phase === 'lobby' || c.hp <= 0) return;
        if (this.elapsed - c.lastAttack < SWORD.cooldownSec) return; // anti-spam: gate the swing rate
        c.lastAttack = this.elapsed;
        const res = this.zombies.attack(msg.targetId, c.x, c.z, SWORD.damage, SWORD.knockback, SWORD.reach);
        if (res !== 'miss') this.broadcast({ t: 'event', kind: res, data: { id: msg.targetId, by: c.id } });
        break;
      }
      case 'break': {
        if (!c.joined || this.phase === 'lobby') return;
        const set = this.world.tryBreak(msg.x, msg.y, msg.z);
        if (set) this.broadcast({ t: 'blockSet', ...set });
        break;
      }
      case 'place': {
        if (!c.joined || this.phase === 'lobby') return;
        const set = this.world.tryPlace(msg.x, msg.y, msg.z, msg.id);
        if (set) this.broadcast({ t: 'blockSet', ...set });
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
        if (c.role === 'host' && this.phase === 'lobby') {
          this.phase = 'build';
          this.baseHp = BASE_HP;
          this.zombies.reset();
          for (const cl of this.clients.values()) cl.hp = PLAYER_HP;
          this.broadcastLobby();
        }
        break;
      default:
        break;
    }
  }

  // ── simulation tick (SERVER_TICK_HZ) ──
  private tick(): void {
    if (this.phase === 'lobby' || this.clients.size === 0) return;
    this.elapsed += TICK_DT;
    this.timeOfDay = (this.timeOfDay + TICK_DT / DAY_LENGTH_SEC) % 1;

    const targets: { id: string; x: number; y: number; z: number }[] = [];
    for (const c of this.clients.values()) {
      if (c.joined && c.role === 'player' && c.hp > 0) targets.push({ id: c.id, x: c.x, y: c.y, z: c.z });
    }
    this.zombies.step(
      TICK_DT,
      targets,
      this.elapsed,
      (pid, dmg) => this.damagePlayer(pid, dmg),
      (dmg) => {
        this.baseHp = Math.max(0, this.baseHp - dmg);
      },
    );

    if (++this.tickCount % SNAPSHOT_EVERY === 0) this.broadcastSnapshot();
  }

  private damagePlayer(pid: string, dmg: number): void {
    const c = this.clients.get(pid);
    if (!c || c.hp <= 0) return;
    c.hp -= dmg;
    if (c.hp <= 0) {
      // M3: instant respawn at the spawn ring (M5 adds the ghost phase)
      c.hp = PLAYER_HP;
      const sp = arenaSpawn(Number(pid.replace(/\D/g, '')) || 1);
      c.x = sp.x;
      c.y = sp.y;
      c.z = sp.z;
      this.sendTo(c, { t: 'correction', pos: [sp.x, sp.y, sp.z] });
      this.broadcast({ t: 'event', kind: 'respawn', data: { id: pid } });
    }
  }

  private playerSnapshots(): PlayerSnapshot[] {
    const out: PlayerSnapshot[] = [];
    for (const c of this.clients.values()) {
      if (!c.joined) continue;
      out.push({
        id: c.id,
        pos: [c.x, c.y, c.z],
        yaw: c.yaw,
        pitch: c.pitch,
        hp: c.hp,
        role: c.role,
        dead: c.hp <= 0,
        anim: c.anim,
      });
    }
    return out;
  }

  private broadcastSnapshot(): void {
    this.broadcast({
      t: 'snapshot',
      players: this.playerSnapshots(),
      zombies: this.zombies.snapshot(),
      drops: [],
      baseHp: this.baseHp,
      wave: 0,
      phase: this.phase,
      timeOfDay: this.timeOfDay,
    });
  }

  private lobbyPlayers(): LobbyPlayer[] {
    const out: LobbyPlayer[] = [];
    for (const c of this.clients.values()) {
      if (c.joined) out.push({ id: c.id, name: c.name, skin: c.skin, role: c.role, ready: true });
    }
    return out;
  }

  private broadcastLobby(): void {
    this.broadcast({ t: 'lobby', players: this.lobbyPlayers(), phase: this.phase });
  }

  private broadcast(msg: ServerMessage): void {
    const data = encode(msg);
    for (const c of this.clients.values()) safeSend(c.ws, data);
  }

  private sendTo(c: Client, msg: ServerMessage): void {
    safeSend(c.ws, encode(msg));
  }
}
