// Single source of truth for all gameplay numbers (PLAN_MULTIPLAYER §5 + §6).
// Pure data/logic — NO Three.js / DOM. Server decides every gameplay outcome
// from these; client only reads them for display. Tune here, nowhere else.

import type { Difficulty } from './protocol';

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
} as const;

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

export const PLAYER_RESPAWN_SEC = 0; // M3 respawns instantly; M5 adds the ghost phase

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

// ── networking / sim cadence (§0) ──
export const SERVER_TICK_HZ = 20;
export const SNAPSHOT_HZ = 12;
export const CLIENT_INPUT_HZ = 20;
export const INTERP_DELAY_MS = 100;
export const MAX_PLAYERS = 40;
