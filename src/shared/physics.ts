import { isSolid } from './registry';

/**
 * Minimal block source for collision. Both the client `World` and the server's
 * `ServerWorld` satisfy this (just `getBlock`), so physics stays usable by both
 * without importing either.
 */
export interface BlockSource {
  getBlock(x: number, y: number, z: number): number;
}

const EPS = 1e-3;

/**
 * Minimal mutable 3-vector. THREE.Vector3 is structurally assignable to this, so
 * client bodies (Player/Entity) pass their Vector3 unchanged — and shared/ stays
 * free of Three.js (the server uses moveAABB too).
 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Anything that moves through the voxel world with an axis-aligned bounding box.
 * `position` is the feet point (centred on X/Z, bottom on Y).
 */
export interface AABBBody {
  position: Vec3;
  velocity: Vec3;
  halfWidth: number;
  height: number;
  onGround: boolean;
}

function solidAt(world: BlockSource, x: number, y: number, z: number): boolean {
  return isSolid(world.getBlock(x, y, z));
}

function anySolid(world: BlockSource, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): boolean {
  for (let y = y0; y <= y1; y++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        if (solidAt(world, x, y, z)) return true;
      }
    }
  }
  return false;
}

function moveAxis(world: BlockSource, body: AABBBody, axis: 0 | 1 | 2, delta: number): void {
  if (delta === 0) return;
  const p = body.position;
  if (axis === 0) p.x += delta;
  else if (axis === 1) p.y += delta;
  else p.z += delta;

  const hw = body.halfWidth;
  const h = body.height;
  const minX = p.x - hw;
  const maxX = p.x + hw;
  const minY = p.y;
  const maxY = p.y + h;
  const minZ = p.z - hw;
  const maxZ = p.z + hw;

  const x0 = Math.floor(minX + EPS);
  const x1 = Math.floor(maxX - EPS);
  const y0 = Math.floor(minY + EPS);
  const y1 = Math.floor(maxY - EPS);
  const z0 = Math.floor(minZ + EPS);
  const z1 = Math.floor(maxZ - EPS);

  if (axis === 0) {
    if (delta > 0) {
      const vx = Math.floor(maxX - EPS);
      if (anySolid(world, vx, vx, y0, y1, z0, z1)) {
        p.x = vx - hw - EPS;
        body.velocity.x = 0;
      }
    } else {
      const vx = Math.floor(minX + EPS);
      if (anySolid(world, vx, vx, y0, y1, z0, z1)) {
        p.x = vx + 1 + hw + EPS;
        body.velocity.x = 0;
      }
    }
  } else if (axis === 2) {
    if (delta > 0) {
      const vz = Math.floor(maxZ - EPS);
      if (anySolid(world, x0, x1, y0, y1, vz, vz)) {
        p.z = vz - hw - EPS;
        body.velocity.z = 0;
      }
    } else {
      const vz = Math.floor(minZ + EPS);
      if (anySolid(world, x0, x1, y0, y1, vz, vz)) {
        p.z = vz + 1 + hw + EPS;
        body.velocity.z = 0;
      }
    }
  } else {
    if (delta > 0) {
      const vy = Math.floor(maxY - EPS);
      if (anySolid(world, x0, x1, vy, vy, z0, z1)) {
        p.y = vy - h - EPS;
        body.velocity.y = 0;
      }
    } else {
      const vy = Math.floor(minY + EPS);
      if (anySolid(world, x0, x1, vy, vy, z0, z1)) {
        p.y = vy + 1 + EPS;
        body.velocity.y = 0;
        body.onGround = true;
      }
    }
  }
}

/**
 * Integrate `body.velocity * dt` into `body.position` with per-axis voxel
 * collision (resolve one axis at a time → no seam snagging; clamped dt upstream
 * avoids tunnelling — PLAN §8). Sets `body.onGround` when it lands.
 */
export function moveAABB(world: BlockSource, body: AABBBody, dt: number): void {
  body.onGround = false;
  moveAxis(world, body, 0, body.velocity.x * dt);
  moveAxis(world, body, 2, body.velocity.z * dt);
  moveAxis(world, body, 1, body.velocity.y * dt);
}
