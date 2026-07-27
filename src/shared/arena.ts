// Arena geometry for co-op survival (M2). Pure + deterministic so every client
// and the server build the EXACT same bounded map (no streaming, no per-client
// seed dependence). NO Three.js / DOM.

import { Block, MAX_BLOCK_ID } from './registry';

export const ARENA = {
  size: 128, // edge length in blocks (centred on origin)
  groundY: 40, // y of the top (grass) ground layer
  wallHeight: 16, // bedrock perimeter wall height above the ground
  baseRadius: 3, // half-size of the central base pad
} as const;

/** Half the arena edge (footprint is [-half, half) on x and z). */
export const ARENA_HALF = ARENA.size / 2;

/** Highest y that can contain a base (un-edited) block — everything above is air. */
export const ARENA_TOP = ARENA.groundY + ARENA.wallHeight + 1;

export function inArena(x: number, z: number): boolean {
  return x >= -ARENA_HALF && x < ARENA_HALF && z >= -ARENA_HALF && z < ARENA_HALF;
}

/**
 * The base (un-edited) block at world coords — identical on every machine.
 * Floor: bedrock at y0 → stone → dirt → grass at groundY. A bedrock wall rings
 * the perimeter; a stone-brick pad with a glowstone beacon marks the centre.
 */
export function arenaBlockAt(x: number, y: number, z: number): Block {
  if (y < 0 || y >= ARENA_TOP) return Block.Air;
  if (!inArena(x, z)) return Block.Air;

  const g = ARENA.groundY;
  const onBorder = x === -ARENA_HALF || x === ARENA_HALF - 1 || z === -ARENA_HALF || z === ARENA_HALF - 1;
  if (onBorder) {
    return y <= g + ARENA.wallHeight ? Block.Bedrock : Block.Air;
  }

  // central base pad + beacon
  if (Math.abs(x) <= ARENA.baseRadius && Math.abs(z) <= ARENA.baseRadius) {
    if (y === g) return Block.StoneBricks;
    if (y === g + 1 && x === 0 && z === 0) return Block.Glowstone;
  }

  if (y === 0) return Block.Bedrock;
  if (y < g - 3) return Block.Stone;
  if (y < g) return Block.Dirt;
  if (y === g) return Block.Grass;
  return Block.Air;
}

/** A spawn point near the centre, scattered per player index so they don't stack. */
export function arenaSpawn(index: number): { x: number; y: number; z: number } {
  const ring = ARENA.baseRadius + 2 + (index % 5);
  const ang = index * 2.39996; // golden angle → even scatter
  return {
    x: Math.round(Math.cos(ang) * ring) + 0.5,
    y: ARENA.groundY + 1.1,
    z: Math.round(Math.sin(ang) * ring) + 0.5,
  };
}

/** Block ids a player is allowed to place (server-side validation). Must be a real id
 *  in the registry: an out-of-range value would desync (and re-mesh) every client. */
export function placeableInArena(id: number): boolean {
  return Number.isInteger(id) && id > Block.Air && id !== Block.Bedrock && id <= MAX_BLOCK_ID;
}

/** The central base pad + glowstone beacon — players must not be able to mine them. */
export function isProtectedArenaBlock(x: number, y: number, z: number): boolean {
  if (Math.abs(x) > ARENA.baseRadius || Math.abs(z) > ARENA.baseRadius) return false;
  const b = arenaBlockAt(x, y, z);
  return b === Block.StoneBricks || b === Block.Glowstone;
}
