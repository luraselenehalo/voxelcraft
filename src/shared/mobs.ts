// Hostile mob stats and the rules that decide where one may appear.
// Pure — NO Three.js / DOM — so the spawn rule is unit-testable without a world.

import { isSolid } from './registry';
import { isDarkEnoughToSpawn, type LightSource } from './lightRules';
import type { BlockSource } from './physics';
import type { ItemStack } from './items';

export type HostileKind = 'zombie' | 'spider';
export const HOSTILE_KINDS: readonly HostileKind[] = ['zombie', 'spider'];

export interface HostileStats {
  name: string;
  hp: number;
  /** blocks/sec */
  speed: number;
  damage: number;
  attackIntervalSec: number;
  /** horizontal melee reach */
  attackRange: number;
  /** max vertical gap it can hit across — the anti-pillar rule, symmetric with the player */
  reachHeight: number;
  halfWidth: number;
  height: number;
  /** how far away it notices the player */
  aggroRange: number;
  /** gives up and wanders once the player is this far */
  chaseRange: number;
  /** knockback dealt to the player */
  knockback: number;
  /** burns when standing in direct daylight (Minecraft zombies do) */
  burnsInDaylight: boolean;
  /** relative spawn weight */
  weight: number;
}

export const HOSTILE_STATS: Record<HostileKind, HostileStats> = {
  zombie: {
    name: 'Zombie',
    hp: 20,
    speed: 2.3,
    damage: 3,
    attackIntervalSec: 1.0,
    attackRange: 1.6,
    reachHeight: 1.5,
    halfWidth: 0.4,
    height: 1.8,
    aggroRange: 24,
    chaseRange: 40,
    knockback: 5,
    burnsInDaylight: true,
    weight: 3,
  },
  spider: {
    name: 'Spider',
    hp: 16,
    speed: 3.4, // fast but weak — the reason to keep a torch-lit perimeter
    damage: 2,
    attackIntervalSec: 0.8,
    attackRange: 1.5,
    reachHeight: 1.2,
    halfWidth: 0.5,
    height: 0.9,
    aggroRange: 20,
    chaseRange: 32,
    knockback: 4,
    burnsInDaylight: false, // Minecraft spiders survive the day (they just stop being hostile)
    weight: 1,
  },
};

// ── population + spawning ──
export const HOSTILE_CAP_DESKTOP = 16;
export const HOSTILE_CAP_MOBILE = 6;
/** Seconds between spawn passes. Fixed cost, regardless of how many mobs are alive. */
export const SPAWN_INTERVAL_SEC = 2;
/** Candidate positions tried per pass. */
export const SPAWN_ATTEMPTS = 12;
/** Nothing spawns closer than this — no monsters materialising in your face. */
export const SPAWN_MIN_DIST = 24;
export const SPAWN_MAX_DIST = 48;
/** Beyond this a mob is removed immediately. */
export const DESPAWN_DIST = 128;
/** Beyond this it has a per-second chance to vanish, like Minecraft's random despawn. */
export const RANDOM_DESPAWN_DIST = 32;
export const RANDOM_DESPAWN_PER_SEC = 0.025;

// ── combat ──
/** Bare fists. Tools land in P4 and will scale this. */
export const PLAYER_FIST_DAMAGE = 3;
export const PLAYER_ATTACK_COOLDOWN_SEC = 0.5;
export const PLAYER_ATTACK_REACH = 3.5;
export const PLAYER_KNOCKBACK = 6;
/** Invulnerability a mob gets after being hit, so one swing is one hit. */
export const MOB_HURT_INVULN_SEC = 0.5;
/** Damage per second while burning in daylight. */
export const BURN_DAMAGE_PER_SEC = 2;

/** What a hostile drops. Nothing in P3 — the hook exists so P4 can fill it in. */
export function dropsForMob(_kind: HostileKind): ItemStack[] {
  return [];
}

/** Pick a kind by weight. `roll` is 0..1. */
export function pickHostileKind(roll: number): HostileKind {
  const total = HOSTILE_KINDS.reduce((n, k) => n + HOSTILE_STATS[k].weight, 0);
  let acc = roll * total;
  for (const k of HOSTILE_KINDS) {
    acc -= HOSTILE_STATS[k].weight;
    if (acc <= 0) return k;
  }
  return 'zombie';
}

/**
 * Is (x, y, z) a legal spawn cell?
 *
 * Requires a solid floor, enough headroom for the mob, and darkness. The darkness test is
 * the ONLY thing standing between the player and an endless horde, which is what makes a
 * torch a defensive tool rather than decoration (see shared/lightRules.ts).
 */
export function canSpawnAt(
  world: BlockSource & LightSource,
  kind: HostileKind,
  x: number,
  y: number,
  z: number,
  timeOfDay: number,
): boolean {
  if (!isSolid(world.getBlock(x, y - 1, z))) return false; // needs something to stand on
  const needed = Math.ceil(HOSTILE_STATS[kind].height);
  for (let i = 0; i < needed; i++) {
    if (isSolid(world.getBlock(x, y + i, z))) return false; // needs headroom
  }
  return isDarkEnoughToSpawn(world, x, y, z, timeOfDay);
}

/** Is this mob standing in daylight strong enough to set it alight? */
export function burningInDaylight(
  light: LightSource,
  kind: HostileKind,
  x: number,
  y: number,
  z: number,
  daylight: number,
): boolean {
  if (!HOSTILE_STATS[kind].burnsInDaylight) return false;
  return daylight > 0.5 && light.getSkyLight(x, y, z) >= 15;
}
