// Network protocol (client ↔ server). Every message is { t, ... } — a discriminated
// union. JSON over WebSocket; encode/decode live here only. Pure TS — NO Three.js / DOM.

export type Role = 'host' | 'player';
export type GamePhase = 'lobby' | 'build' | 'wave' | 'question' | 'ended';
export type Difficulty = 'easy' | 'normal' | 'hard';

/** The four airdrop / reward item kinds (M4). Also used as DropSnapshot.kind. */
export type ItemKind = 'sword' | 'potion' | 'repairKit' | 'barricade';

/** A player's survival loadout (server-authoritative; sent privately to its owner). */
export interface PlayerInventory {
  swordLevel: number; // 1.. — scales melee damage / knockback
  potions: number; // heal own HP
  repairKits: number; // restore base HP
  barricades: number; // placeable defence blocks (each place consumes one)
}

export interface GameOverStats {
  victory: boolean;
  wave: number;
  statsFile?: string; // where the host wrote the per-player results CSV (shown on the end screen)
}

export interface ArenaConfig {
  seed: number;
  size: number;
  basePos: [number, number, number];
  wallHeight: number;
}

export interface LobbyPlayer {
  id: string;
  name: string;
  skin: string;
  role: Role;
  ready: boolean;
}

export interface PlayerSnapshot {
  id: string;
  pos: [number, number, number];
  yaw: number;
  pitch: number;
  hp: number;
  role: Role;
  dead: boolean;
  anim: string;
  kills: number; // zombies slain (shown in the nametag stat row)
  qCorrect: number; // quiz questions answered correctly (nametag stat row)
}

export interface ZombieSnapshot {
  id: number;
  pos: [number, number, number];
  yaw: number;
  hp: number;
  kind: string;
}

export interface DropSnapshot {
  id: number;
  pos: [number, number, number];
  kind: string;
}

// ── Client → Server ──
export type ClientMessage =
  | { t: 'join'; code: string; name: string; skin: string }
  | { t: 'move'; pos: [number, number, number]; yaw: number; pitch: number; anim: string }
  | { t: 'break'; x: number; y: number; z: number }
  | { t: 'place'; x: number; y: number; z: number; id: number }
  | { t: 'attack'; targetId: number }
  | { t: 'answer'; questionId: number; choice: number }
  | { t: 'pickupDrop'; dropId: number }
  | { t: 'useItem'; item: 'potion' | 'repairKit' }
  | { t: 'chat'; text: string }
  | { t: 'ping'; ts: number }
  | { t: 'host:start' }
  | { t: 'host:pause' }
  | { t: 'host:skip' }
  | { t: 'host:end' }
  | { t: 'host:kick'; playerId: string }
  | { t: 'host:difficulty'; difficulty: Difficulty };

// ── Server → Client ──
export type ServerMessage =
  | { t: 'welcome'; playerId: string; seed: number; arena: ArenaConfig; role: Role; code: string }
  | { t: 'hostInfo'; code: string; urls: string[] }
  | { t: 'lobby'; players: LobbyPlayer[]; phase: GamePhase }
  | {
      t: 'snapshot';
      players: PlayerSnapshot[];
      zombies: ZombieSnapshot[];
      drops: DropSnapshot[];
      baseHp: number;
      wave: number; // current round (1..MAX_WAVE; 0 in lobby)
      phase: GamePhase;
      phaseTimer: number; // seconds left in build/question (-1 when not counting down)
      paused: boolean; // host paused the simulation
      timeOfDay: number;
    }
  | { t: 'blockSet'; x: number; y: number; z: number; id: number }
  | { t: 'inventory'; inv: PlayerInventory } // private: sent to the owning player when it changes
  | { t: 'event'; kind: string; data?: unknown }
  | {
      t: 'question';
      id: number;
      text: string;
      choices: string[];
      answerTime: number; // seconds the called-on player has to answer
      targetPlayerId: string; // the one player who may answer (fair rotation)
      targetName: string;
      bonus: boolean; // true = a ghost's solo bonus question (repairs the base), not the team quiz
    }
  | {
      t: 'questionResult';
      questionId: number;
      correct: boolean;
      correctChoice: number;
      rewardTier: number;
      answeredBy: string | null; // name of the player who answered, or null on timeout
      bonus: boolean;
    }
  | { t: 'gameOver'; stats: GameOverStats }
  | { t: 'correction'; pos: [number, number, number] }
  | { t: 'chat'; from: string; text: string }
  | { t: 'pong'; ts: number }
  | { t: 'error'; reason: string };

export function encode(msg: ServerMessage | ClientMessage): string {
  return JSON.stringify(msg);
}

export function decode<T>(data: string): T {
  return JSON.parse(data) as T;
}
