import * as THREE from 'three';
import type { World } from '../world/World';
import { isTargetable, SHAPE_CLASS, SHAPE_KIND_BY_ID } from '../blocks/registry';
import { rayBox, selectionBoxesForKind } from '../../shared/blockShapes';

export interface RayHit {
  /** block coordinates that were hit */
  x: number;
  y: number;
  z: number;
  /** face normal pointing back toward the ray (where a new block would be placed) */
  nx: number;
  ny: number;
  nz: number;
  /** the hit block's state byte */
  state: number;
  /** distance along the ray */
  t: number;
  /** where on the block it was hit, 0..1 within the cell — a slab's half comes from this */
  hx: number;
  hy: number;
  hz: number;
}

/**
 * Amanatides & Woo DDA voxel traversal. Returns the first solid block the ray
 * enters within maxDist, plus the normal of the face it crossed.
 *
 * For a shaped block (slab, stairs, fence) the cell boundary is not the surface, so the ray
 * is tested against the block's real boxes: aiming at the air above a bottom slab has to
 * find whatever is BEHIND the slab, not the slab.
 */
export function raycastVoxel(world: World, origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): RayHit | null {
  let x = Math.floor(origin.x);
  let y = Math.floor(origin.y);
  let z = Math.floor(origin.z);

  const stepX = Math.sign(dir.x);
  const stepY = Math.sign(dir.y);
  const stepZ = Math.sign(dir.z);

  const tDeltaX = dir.x !== 0 ? Math.abs(1 / dir.x) : Infinity;
  const tDeltaY = dir.y !== 0 ? Math.abs(1 / dir.y) : Infinity;
  const tDeltaZ = dir.z !== 0 ? Math.abs(1 / dir.z) : Infinity;

  const distToBoundary = (o: number, cell: number, step: number): number => {
    if (step > 0) return cell + 1 - o;
    if (step < 0) return o - cell;
    return Infinity;
  };

  let tMaxX = dir.x !== 0 ? distToBoundary(origin.x, x, stepX) * tDeltaX : Infinity;
  let tMaxY = dir.y !== 0 ? distToBoundary(origin.y, y, stepY) * tDeltaY : Infinity;
  let tMaxZ = dir.z !== 0 ? distToBoundary(origin.z, z, stepZ) * tDeltaZ : Infinity;

  let nx = 0;
  let ny = 0;
  let nz = 0;
  let t = 0;

  const finish = (hitT: number, fnx: number, fny: number, fnz: number): RayHit => {
    const frac = (v: number, cell: number): number => Math.min(1, Math.max(0, v - cell));
    return {
      x,
      y,
      z,
      nx: fnx,
      ny: fny,
      nz: fnz,
      state: world.getState(x, y, z),
      t: hitT,
      hx: frac(origin.x + dir.x * hitT, x),
      hy: frac(origin.y + dir.y * hitT, y),
      hz: frac(origin.z + dir.z * hitT, z),
    };
  };

  while (t <= maxDist) {
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      x += stepX;
      t = tMaxX;
      tMaxX += tDeltaX;
      nx = -stepX;
      ny = 0;
      nz = 0;
    } else if (tMaxY < tMaxZ) {
      y += stepY;
      t = tMaxY;
      tMaxY += tDeltaY;
      nx = 0;
      ny = -stepY;
      nz = 0;
    } else {
      z += stepZ;
      t = tMaxZ;
      tMaxZ += tDeltaZ;
      nx = 0;
      ny = 0;
      nz = -stepZ;
    }
    if (t > maxDist) break;
    const id = world.getBlock(x, y, z);
    if (!isTargetable(id)) continue;

    if (SHAPE_CLASS[id] !== 2) return finish(t, nx, ny, nz);

    // shaped: aim at its real boxes, and keep travelling when the ray misses them
    const boxes = selectionBoxesForKind(SHAPE_KIND_BY_ID[id] ?? 0, world.getState(x, y, z));
    let best: { t: number; nx: number; ny: number; nz: number } | null = null;
    for (const b of boxes) {
      const h = rayBox(b, x, y, z, origin.x, origin.y, origin.z, dir.x, dir.y, dir.z);
      if (h && h.t <= maxDist && (!best || h.t < best.t)) best = h;
    }
    if (best) return finish(best.t, best.nx, best.ny, best.nz);
  }
  return null;
}
