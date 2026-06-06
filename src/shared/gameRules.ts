// Single source of truth for all gameplay numbers (PLAN_MULTIPLAYER §5 + §6).
// Pure data/logic — NO Three.js / DOM. Server decides every gameplay outcome
// from these; client only reads them for display. Tune here, nowhere else.

import type { Difficulty, ItemKind, PlayerInventory } from './protocol';
import { Block } from './registry';

// ── base / players / combat ──
export const BASE_HP = 500;
export const PLAYER_HP = 20;

export const SWORD = {
  damage: 6,
  cooldownSec: 0.5,
  knockback: 6,
  reach: 4,
} as const;

export const ZOMBIE = {
  damageToPlayer: 4,
  damageToBase: 5,
  attackIntervalSec: 1.5,
  knockbackToPlayer: 5, // horizontal impulse (blocks/sec) shoved into the victim away from the zombie
} as const;

// How often everyone gets the "base under attack" alert (banner + sound + bar flash),
// regardless of how many zombies are actually chewing on it. Throttled server-side.
export const BASE_ALERT_COOLDOWN_SEC = 4;

// M3 zombie simulation (pre-wave; M4 scales these per wave via waveConfig).
export const ZOMBIE_SIM = {
  speed: 2.6, // blocks/sec toward the target
  hp: 20,
  aggroRange: 44, // how far a zombie can "see" a player before falling back to the base
  attackRange: 1.5, // melee reach vs a player
  baseAttackRange: 5, // distance from the centre at which it starts hitting the base
  maxAlive: 8, // cap on simultaneous zombies (M3 has no waves yet)
  spawnIntervalSec: 3,
  halfWidth: 0.4,
  height: 1.8,
} as const;

// ── death / ghost / respawn (M5) ──
// HP 0 → ghost spectator (free-fly, can't interact, zombies ignore). Ghosts answer
// solo bonus questions that slightly repair the base, and respawn when the wave ends
// with only the starting loadout (death has a real cost).
export const GHOST_BASE_REPAIR = 15; // base HP restored by a correct ghost bonus answer
export const GHOST_QUESTION_COOLDOWN_SEC = 8; // gap between a ghost's bonus questions
export const GHOST_ANSWER_TIME_SEC = 15; // time a ghost has to answer a bonus question

// ── anti-cheat: reject sustained flight from survival (non-host) players ──
export const FLY_GRACE_SEC = 1.6; // how long a player may stay unsupported before we check
export const FLY_MAX_RISE = 3; // blocks above the last grounded Y that counts as flying

// ── waves ──
export const BUILD_PHASE_SEC = 20;
export const MAX_WAVE = 10;

export type QuestionLevel = 'easy' | 'medium' | 'hard' | 'hardest';

export interface WaveConfig {
  count: number;
  hp: number;
  speed: number;
  answerTimeSec: number;
  level: QuestionLevel;
  modifier?: 'tough' | 'miniboss';
}

const WAVE_BANDS: ReadonlyArray<{ upTo: number } & WaveConfig> = [
  { upTo: 2, count: 6, hp: 20, speed: 2.4, answerTimeSec: 30, level: 'easy' },
  { upTo: 5, count: 10, hp: 30, speed: 2.8, answerTimeSec: 20, level: 'medium' },
  { upTo: 8, count: 14, hp: 45, speed: 3.2, answerTimeSec: 15, level: 'hard', modifier: 'tough' },
  { upTo: 10, count: 18, hp: 60, speed: 3.6, answerTimeSec: 10, level: 'hardest', modifier: 'miniboss' },
];

const DIFFICULTY_MULT: Record<Difficulty, { count: number; speed: number }> = {
  easy: { count: 0.7, speed: 0.9 },
  normal: { count: 1.0, speed: 1.0 },
  hard: { count: 1.3, speed: 1.1 },
};

/** Returns the tuned wave config for a 1-based wave number. */
export function waveConfig(wave: number, difficulty: Difficulty = 'normal'): WaveConfig {
  const band = WAVE_BANDS.find((b) => wave <= b.upTo) ?? WAVE_BANDS[WAVE_BANDS.length - 1]!;
  const mult = DIFFICULTY_MULT[difficulty];
  return {
    count: Math.max(1, Math.round(band.count * mult.count)),
    hp: band.hp,
    speed: +(band.speed * mult.speed).toFixed(2),
    answerTimeSec: band.answerTimeSec,
    level: band.level,
    modifier: band.modifier,
  };
}

// ── question rewards (§0): full / reduced / none ──
export type RewardTier = 0 | 1 | 2;
export const REWARD_FRACTION: Record<RewardTier, number> = { 0: 0, 1: 0.5, 2: 1 };

// ── survival item economy (M4) ──
// Players are NOT in creative: they start with a sword + a small barricade stash
// and earn more by answering questions / collecting airdrops. All effects here.
export const STARTING_LOADOUT: PlayerInventory = {
  swordLevel: 1,
  potions: 1,
  repairKits: 0,
  barricades: 24,
};

export const SWORD_MAX_LEVEL = 4;
/** Melee stats for a sword level (level 1 == base SWORD). */
export function swordStats(level: number): { damage: number; knockback: number } {
  const lv = Math.max(1, Math.min(SWORD_MAX_LEVEL, Math.floor(level)));
  return {
    damage: SWORD.damage + (lv - 1) * 3, // 6 → 9 → 12 → 15
    knockback: SWORD.knockback + (lv - 1) * 1.5,
  };
}

export const POTION_HEAL = 12; // player HP restored per potion (capped at PLAYER_HP)
export const REPAIR_KIT_HP = 100; // base HP restored per kit (capped at BASE_HP)
export const BARRICADE_PER_DROP = 16; // barricades granted by one airdrop crate
export const BARRICADE_BLOCK: number = Block.StoneBricks; // the block a barricade places

/** How a freshly-granted item of each kind changes an inventory (mutates in place). */
export function grantItem(inv: PlayerInventory, kind: ItemKind): void {
  switch (kind) {
    case 'sword':
      inv.swordLevel = Math.min(SWORD_MAX_LEVEL, inv.swordLevel + 1);
      break;
    case 'potion':
      inv.potions += 1;
      break;
    case 'repairKit':
      inv.repairKits += 1;
      break;
    case 'barricade':
      inv.barricades += BARRICADE_PER_DROP;
      break;
  }
}

// ── airdrops ──
export const PICKUP_RADIUS = 1.8; // distance at which a player collects a crate
/** Relative odds an airdrop crate contains each item kind. */
export const DROP_WEIGHTS: ReadonlyArray<{ kind: ItemKind; weight: number }> = [
  { kind: 'barricade', weight: 4 },
  { kind: 'potion', weight: 3 },
  { kind: 'repairKit', weight: 2 },
  { kind: 'sword', weight: 1 },
];

/** Crates dropped for a reward tier, given how many players are in the room. */
export function cratesForTier(tier: RewardTier, players: number): number {
  if (tier >= 2) return Math.max(2, players); // full: ~one each
  if (tier === 1) return Math.max(1, Math.ceil(players / 2)); // reduced
  return 0;
}

// ── question flow ──
export const QUESTION_DISCONNECT_SKIP_SEC = 5; // re-pick if the called-on player drops

// ── reconnect ──
// A player who drops mid-game keeps their slot (hp/inventory/position) this long,
// so a wifi blip + auto-reconnect resumes the same identity instead of resetting.
export const RECONNECT_GRACE_SEC = 45;

// ── networking / sim cadence (§0) ──
export const SERVER_TICK_HZ = 20;
export const SNAPSHOT_HZ = 12;
export const CLIENT_INPUT_HZ = 20;
export const INTERP_DELAY_MS = 100;
export const MAX_PLAYERS = 40;
