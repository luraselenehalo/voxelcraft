// Network protocol (client ↔ server). Every message is { t, ... } — a discriminated
// union. JSON over WebSocket; encode/decode live here only. Pure TS — NO Three.js / DOM.

export type Role = 'host' | 'player';
export type GamePhase = 'lobby' | 'build' | 'wave' | 'question' | 'ended';
export type Difficulty = 'easy' | 'normal' | 'hard';

/** The four airdrop / reward item kinds (M4). Also used as DropSnapshot.kind. */
export type ItemKind = 'sword' | 'potion' | 'repairKit' | 'barricade';

/** Melee weapon families sold in the shop (Pass 2). */
export type WeaponType = 'sword' | 'axe' | 'spear';

/** One owned weapon: a type at a tier (level 1..maxTier). */
export interface WeaponInst {
  type: WeaponType;
  level: number;
  /** coins actually spent on this instance (buy + upgrades). Drives the sell refund so
   *  free levels (airdrop crates) can't be sold back at the catalog price. Absent on
   *  the starting loadout → the refund falls back to the catalog value. */
  paid?: number;
}

/** Magic power-up kinds (Pass 2 shop). */
export type PowerupKind = 'speed' | 'maxhp' | 'magnet';

/** A player's survival loadout (server-authoritative; sent privately to its owner).
 *  Coins are tracked separately (kept on death) and ride the `inventory` message. */
export interface PlayerInventory {
  weapons: WeaponInst[]; // up to MAX_WEAPON_SLOTS
  activeWeapon: number; // index into weapons (the one used to attack)
  potions: number; // heal own HP
  repairKits: number; // restore base HP
  barricades: number; // placeable defence blocks (each place consumes one)
  armorTier: number; // 0 = none; higher = more incoming-damage reduction
  speedTier: number; // 0 = none; client applies a move-speed multiplier
  maxHpTier: number; // 0 = none; each tier raises the player's max HP
  magnet: boolean; // coin magnet: larger airdrop pickup radius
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
  coins: number; // earned currency (nametag 💰)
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
  kind: string; // ItemKind, or 'weapon' for a dropped weapon crate
  wType?: WeaponType; // weapon crates only
  wLevel?: number;
}

/** A shop purchase/sale (Pass 2). Server validates coins/phase/slots and applies. */
export type ShopAction =
  | { kind: 'buyWeapon'; weapon: WeaponType }
  | { kind: 'upgradeWeapon'; slot: number }
  | { kind: 'sellWeapon'; slot: number }
  | { kind: 'dropWeapon'; slot: number }
  | { kind: 'setActiveWeapon'; slot: number }
  | { kind: 'buyArmor' }
  | { kind: 'buyPowerup'; powerup: PowerupKind }
  | { kind: 'buyConsumable'; item: 'potion' | 'repairKit' | 'barricade' };

// ── Client → Server ──
export type ClientMessage =
  | { t: 'join'; code: string; name: string; skin: string }
  | { t: 'move'; pos: [number, number, number]; yaw: number; pitch: number; anim: string }
  | { t: 'break'; x: number; y: number; z: number }
  | { t: 'place'; x: number; y: number; z: number; id: number }
  | { t: 'attack'; targetId: number }
  | { t: 'answer'; questionId: number; choice: number }
  | { t: 'acceptQuestion'; qid: number } // opt-in: take the offered question (→ it opens)
  | { t: 'declineQuestion'; qid: number } // opt-in: pass; rotation moves to the next player
  | { t: 'pickupDrop'; dropId: number }
  | { t: 'useItem'; item: 'potion' | 'repairKit' }
  | { t: 'shop'; action: ShopAction }
  | { t: 'voteSkip'; ready: boolean } // survival player toggles their prep-phase "ready/skip" vote
  | { t: 'chat'; text: string }
  | { t: 'ping'; ts: number }
  | { t: 'host:start' }
  | { t: 'host:pause' }
  | { t: 'host:skip' }
  | { t: 'host:question' } // host forces a team question now (during a wave)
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
      phaseTimer: number; // seconds left in prep/question (-1 when not counting down)
      paused: boolean; // host paused the simulation
      timeOfDay: number;
      skipVotes: number; // prep phase: connected survival players who voted to skip
      skipNeeded: number; // prep phase: total connected survival players (unanimous skip)
    }
  | { t: 'blockSet'; x: number; y: number; z: number; id: number }
  | { t: 'inventory'; inv: PlayerInventory; coins: number } // private: sent to the owning player when it changes
  | { t: 'event'; kind: string; data?: unknown }
  | {
      // opt-in accept prompt: the rotation picked this player; they have `decideTime`s
      // to accept (then the real `question` opens) or it passes to the next player.
      t: 'questionOffer';
      qid: number;
      targetPlayerId: string;
      targetName: string;
      decideTime: number; // seconds to accept
    }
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
      coinBonus: number; // personal coins awarded to the accepter for a correct answer (0 otherwise)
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
