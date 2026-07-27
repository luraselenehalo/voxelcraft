// Player health, damage and regeneration — Minecraft's rules, as pure functions.
//
// NO Three.js / DOM: every rule here is unit-tested headlessly (scripts/p3-health.ts),
// because "how much does a 10-block fall hurt" is exactly the kind of thing that is
// miserable to verify by jumping off a cliff and squinting at hearts.
//
// Everything is expressed in TICKS (20/sec, matching shared/mining.ts) and stepped by a
// fixed accumulator, so the numbers do not drift with frame rate.

import { PLAYER_HP } from './gameRules';
import { TICKS_PER_SEC } from './mining';

/** 20 half-hearts. Written once, here, re-exported from the co-op rules. */
export const MAX_HEALTH = PLAYER_HP;

/** Falls of this many blocks or fewer are free. */
export const FALL_SAFE_BLOCKS = 3;
/** Full lungs, in ticks (15 s). */
export const MAX_AIR = 300;
/** Air refills this fast once the head is out of water. */
export const AIR_REFILL_PER_TICK = 4;
/** Damage per drowning hit, once air is exhausted. */
export const DROWN_DAMAGE = 2;
/** Ticks between drowning hits. */
export const DROWN_INTERVAL_TICKS = 20;
/** Damage attempted per tick while the head is inside a block (i-frames throttle it). */
export const SUFFOCATE_DAMAGE = 1;
/** The void ignores invulnerability. */
export const VOID_DAMAGE = 4;
export const VOID_INTERVAL_TICKS = 10;
/** Below this Y the player is in the void. */
export const VOID_Y = -8;
/** Ticks of invulnerability after a landed hit. */
export const INVULN_TICKS = 20;
/** +1 half-heart this often… */
export const REGEN_INTERVAL_TICKS = 80;
/** …but only after this long without taking damage. */
export const REGEN_DELAY_TICKS = 100;

export type DamageCause = 'fall' | 'drown' | 'suffocate' | 'void' | 'mob' | 'generic';

export interface HealthState {
  health: number;
  /** ticks of air remaining; can go negative between drowning hits */
  air: number;
  invulnTicks: number;
  /** magnitude of the hit that opened the current invulnerability window */
  lastDamage: number;
  /** ticks since the last landed damage (gates regeneration) */
  sinceDamage: number;
  regenTimer: number;
  /** blocks descended since last touching the ground */
  fallDistance: number;
  dead: boolean;
}

/** What the world looks like around the player this tick. */
export interface HealthEnv {
  onGround: boolean;
  /** vertical movement this tick; negative means descending */
  dy: number;
  headInWater: boolean;
  headInSolid: boolean;
  feetY: number;
  /** flying, noclip, swimming, or standing in an unloaded column — no fall damage */
  noFall: boolean;
}

export interface DamageEvent {
  cause: DamageCause;
  amount: number;
}

export interface TickResult {
  /** damage that actually LANDED this tick (for the hurt flash / sound) */
  hits: DamageEvent[];
  healed: number;
  /** true only on the tick health reached 0 */
  died: boolean;
}

export function createHealth(): HealthState {
  return {
    health: MAX_HEALTH,
    air: MAX_AIR,
    invulnTicks: 0,
    lastDamage: 0,
    sinceDamage: REGEN_DELAY_TICKS,
    regenTimer: 0,
    fallDistance: 0,
    dead: false,
  };
}

/**
 * Apply damage through Minecraft's invulnerability rule. Returns how much LANDED.
 *
 * The rule is subtler than a flat cooldown: during the first half of the window a bigger
 * hit still gets through, but only its EXCESS over the hit that opened the window — which
 * is why a zombie punch does not protect you from a 20-block fall a few ticks later.
 */
export function applyDamage(state: HealthState, amount: number, cause: DamageCause): number {
  if (state.dead || amount <= 0) return 0;

  // the void ignores invulnerability entirely
  if (cause !== 'void') {
    if (state.invulnTicks > INVULN_TICKS / 2) {
      if (amount <= state.lastDamage) return 0;
      const excess = amount - state.lastDamage;
      state.lastDamage = amount;
      return land(state, excess);
    }
    state.lastDamage = amount;
    state.invulnTicks = INVULN_TICKS;
  }
  return land(state, amount);
}

function land(state: HealthState, amount: number): number {
  const before = state.health;
  state.health = Math.max(0, Math.min(MAX_HEALTH, state.health - amount));
  state.sinceDamage = 0;
  state.regenTimer = 0;
  if (state.health <= 0) state.dead = true;
  return before - state.health;
}

export function heal(state: HealthState, amount: number): number {
  if (state.dead || amount <= 0) return 0;
  const before = state.health;
  state.health = Math.min(MAX_HEALTH, state.health + amount);
  return state.health - before;
}

/** Minecraft: ceil(fallDistance - 3), never negative. A 4-block fall is 1 half-heart. */
export function fallDamageFor(fallDistance: number): number {
  return Math.max(0, Math.ceil(fallDistance - FALL_SAFE_BLOCKS));
}

/**
 * Advance one 20 Hz tick. Order matters and matches Java: fall is booked first (so
 * landing damage precedes drowning in the same tick), then environment, then regen.
 */
export function tickHealth(state: HealthState, env: HealthEnv): TickResult {
  const hits: DamageEvent[] = [];
  let healed = 0;
  const wasDead = state.dead;

  if (state.invulnTicks > 0) state.invulnTicks--;
  state.sinceDamage++;

  // ── fall distance ──
  if (env.noFall) {
    state.fallDistance = 0;
  } else if (env.onGround) {
    const dmg = fallDamageFor(state.fallDistance);
    state.fallDistance = 0;
    if (dmg > 0) {
      const landedAmount = applyDamage(state, dmg, 'fall');
      if (landedAmount > 0) hits.push({ cause: 'fall', amount: landedAmount });
    }
  } else if (env.dy < 0) {
    state.fallDistance -= env.dy; // descending grows it; going up does NOT shrink it
  }

  // ── breathing ──
  if (env.headInWater) {
    state.air--;
    if (state.air <= -DROWN_INTERVAL_TICKS) {
      state.air = 0;
      const landedAmount = applyDamage(state, DROWN_DAMAGE, 'drown');
      if (landedAmount > 0) hits.push({ cause: 'drown', amount: landedAmount });
    }
  } else if (state.air < MAX_AIR) {
    state.air = Math.min(MAX_AIR, state.air + AIR_REFILL_PER_TICK);
  }

  // ── suffocation: attempted every tick; the i-frames decide how much lands ──
  if (env.headInSolid) {
    const landedAmount = applyDamage(state, SUFFOCATE_DAMAGE, 'suffocate');
    if (landedAmount > 0) hits.push({ cause: 'suffocate', amount: landedAmount });
  }

  // ── void ──
  if (env.feetY < VOID_Y) {
    state.regenTimer = 0;
    if (state.sinceDamage >= VOID_INTERVAL_TICKS || state.sinceDamage === 0) {
      const landedAmount = applyDamage(state, VOID_DAMAGE, 'void');
      if (landedAmount > 0) hits.push({ cause: 'void', amount: landedAmount });
    }
  }

  // ── natural regeneration ──
  if (!state.dead && state.health > 0 && state.health < MAX_HEALTH && state.sinceDamage >= REGEN_DELAY_TICKS) {
    state.regenTimer++;
    if (state.regenTimer >= REGEN_INTERVAL_TICKS) {
      state.regenTimer = 0;
      healed = heal(state, 1);
    }
  } else if (state.sinceDamage < REGEN_DELAY_TICKS) {
    state.regenTimer = 0;
  }

  return { hits, healed, died: state.dead && !wasDead };
}

/** Reset for a respawn: full health, full lungs, no pending fall. */
export function respawnHealth(state: HealthState): void {
  state.health = MAX_HEALTH;
  state.air = MAX_AIR;
  state.invulnTicks = 0;
  state.lastDamage = 0;
  state.sinceDamage = REGEN_DELAY_TICKS;
  state.regenTimer = 0;
  state.fallDistance = 0;
  state.dead = false;
}

/** Seconds → whole ticks, for the driver's fixed-step accumulator. */
export function ticksFor(seconds: number): number {
  return Math.floor(seconds * TICKS_PER_SEC);
}
