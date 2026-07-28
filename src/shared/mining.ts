// How long a block takes to break, and how far through that a crack decal is.
// Pure logic — NO Three.js / DOM — so it is unit-testable under plain `npx tsx` and can
// move server-side later if survival ever goes co-op.

import { hardnessOf } from './registry';
import { BLOCK_CRACK_STAGES } from './gameRules';
import { canHarvest, toolSpeedFor } from './tools';

/** Minecraft simulates mining at 20 ticks per second. */
export const TICKS_PER_SEC = 20;
/** Divisor when the held tool CAN harvest the block (Minecraft's 30). */
export const HARVEST_DIVISOR = 30;
/** Divisor when it cannot — the "wrong tool" penalty (Minecraft's 100). */
export const NO_HARVEST_DIVISOR = 100;

export function isUnbreakable(id: number): boolean {
  return hardnessOf(id) < 0;
}

/**
 * Seconds to break a block bare-handed (or with a tool, once P4 adds them).
 *
 * Minecraft's formula: damagePerTick = toolSpeed / hardness / (canHarvest ? 30 : 100);
 * the block breaks when the accumulated damage reaches 1, so it takes ceil(1/dpt) ticks.
 * A damagePerTick of 1 or more (which includes hardness 0, where the division is
 * Infinity) breaks instantly.
 *
 * P2 always passes the defaults — there are no tools yet, and applying the wrong-tool
 * penalty now would make stone take 7.5 s with no way to improve it. The parameters
 * exist so P4 can feed them from the tool table without touching this formula.
 */
export function breakTimeSeconds(id: number, toolSpeed = 1, canHarvest = true): number {
  const hardness = hardnessOf(id);
  if (hardness < 0) return Infinity; // bedrock
  if (hardness === 0) return 0;
  // ticks = 1/damagePerTick, but computed WITHOUT the double reciprocal: the round-trip
  // turns stone's exact 45 ticks into 45.00000000000001, which ceils to 46 and makes
  // every hardness silently 0.05 s slow. The epsilon absorbs the same error the other
  // way (0.2 * 30 = 6.000000000000001, which must stay 6 ticks, not 7).
  const divisor = canHarvest ? HARVEST_DIVISOR : NO_HARVEST_DIVISOR;
  const rawTicks = (hardness * divisor) / toolSpeed;
  if (rawTicks <= 1) return 0; // damage per tick >= 1 → instant, same as Minecraft
  return Math.ceil(rawTicks - 1e-9) / TICKS_PER_SEC;
}

/**
 * Crack decal stage for a 0..1 mining progress: 0 = draw nothing, 1..N = deepening
 * cracks. Matches the quantisation the server already uses for zombie block-chewing
 * (see ZombieAI), so both producers drive the same renderer identically.
 */
/**
 * Break time for a block with a specific item in hand — the front door the game uses.
 * Feeds the two independent tool tests into the formula: class match sets the speed,
 * harvest level picks the ÷30 or the ÷100 divisor.
 */
export function breakTimeWith(tool: number | null, block: number): number {
  return breakTimeSeconds(block, toolSpeedFor(tool, block), canHarvest(tool, block));
}

export function crackStageFor(progress: number): number {
  if (!(progress > 0)) return 0; // also catches NaN
  if (progress >= 1) return BLOCK_CRACK_STAGES;
  return Math.min(BLOCK_CRACK_STAGES, 1 + Math.floor(progress * BLOCK_CRACK_STAGES));
}
