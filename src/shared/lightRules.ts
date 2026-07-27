// What "dark enough for monsters" means, and what a torch is for.
//
// This is the contract between three systems that would otherwise each invent their own
// answer: the baked lighting engine (which channel), the day/night cycle (how much of the
// sky channel counts right now) and the hostile spawner (the threshold). Pure — NO
// Three.js / DOM — so the rule can be unit-tested and reused server-side later.

import { Block, MAX_LIGHT } from './registry';

/**
 * A cell at or above this effective light level will not spawn hostiles.
 * Torch = 14 and light falls off 1 per block, so one torch protects a radius of 6
 * (14 - 6 = 8). That relationship is the whole point: it is what makes placing torches
 * a defensive act rather than decoration.
 */
export const SAFE_LIGHT = 8;

/** Anything that reads baked light. `World` satisfies this structurally. */
export interface LightSource {
  getBlockLight(x: number, y: number, z: number): number;
  getSkyLight(x: number, y: number, z: number): number;
}

/**
 * How much of the SKY channel counts at this time of day, 0..1.
 * `timeOfDay` is the project's 0..1 clock where 0.5 is noon and 0/1 is midnight
 * (see core/Atmosphere.ts), so daylight follows a raised cosine.
 */
export function daylightFactor(timeOfDay: number): number {
  const t = ((timeOfDay % 1) + 1) % 1;
  // 0 at midnight, 1 at noon, with dusk/dawn in between
  return Math.max(0, Math.min(1, (1 - Math.cos(t * Math.PI * 2)) / 2));
}

/**
 * The light a monster actually sees at a cell.
 *
 * Reads BOTH channels on purpose. skyLight alone says "this cell can see the sky", which
 * is true at midnight too — using it would make the surface permanently safe. blockLight
 * alone would make a sunlit meadow spawn zombies at noon. Monsters care about the
 * brighter of (torchlight, sunlight-right-now).
 */
export function effectiveLight(light: LightSource, x: number, y: number, z: number, timeOfDay: number): number {
  const block = light.getBlockLight(x, y, z);
  const sky = Math.floor(light.getSkyLight(x, y, z) * daylightFactor(timeOfDay));
  return Math.max(block, sky);
}

/** Dark enough for a hostile mob to appear? */
export function isDarkEnoughToSpawn(light: LightSource, x: number, y: number, z: number, timeOfDay: number): boolean {
  return effectiveLight(light, x, y, z, timeOfDay) < SAFE_LIGHT;
}

/** Is it night by the surface clock? (Used for "monsters at night", not for cave spawns.) */
export function isNight(timeOfDay: number): boolean {
  return daylightFactor(timeOfDay) < 0.25;
}

/**
 * Blocks that fall off when whatever they stand on is removed. Cross-render decorations
 * cannot hang in the air in Minecraft, and a floating torch would be an obvious cheat for
 * lighting a cave up from a distance.
 */
export function needsSupport(id: number): boolean {
  return id === Block.Torch || id === Block.TallGrass || id === Block.Poppy || id === Block.Dandelion;
}

/** Light emitted at a cell, for the HUD/debug readout. */
export function lightLevelText(light: LightSource, x: number, y: number, z: number, timeOfDay: number): string {
  const b = light.getBlockLight(x, y, z);
  const s = light.getSkyLight(x, y, z);
  const e = effectiveLight(light, x, y, z, timeOfDay);
  return `blk ${b}/${MAX_LIGHT} sky ${s}/${MAX_LIGHT} → ${e}${e < SAFE_LIGHT ? ' ⚠ spawnable' : ''}`;
}
