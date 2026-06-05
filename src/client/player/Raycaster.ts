import * as THREE from 'three';
import type { World } from '../world/World';
import { isTargetable } from '../blocks/registry';

export interface RayHit {
  /** block coordinates that were hit */
  x: number;
  y: number;
  z: number;
  /** face normal pointing back toward the ray (where a new block would be placed) */
  nx: number;
  ny: number;
  nz: number;
}

/**
 * Amanatides & Woo DDA voxel traversal. Returns the first solid block the ray
 * enters within maxDist, plus the normal of the face it crossed.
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
    if (isTargetable(world.getBlock(x, y, z))) {
      return { x, y, z, nx, ny, nz };
    }
  }
  return null;
}
