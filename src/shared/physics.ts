import { SHAPE_CLASS, SHAPE_KIND_BY_ID } from './registry';
import { collisionBoxesForKind, FULL_CUBE_BOXES, MIN_COLLISION_EXTENT, type Box } from './blockShapes';

/**
 * Minimal block source for collision. Both the client `World` and the server's
 * `ServerWorld` satisfy this, so physics stays usable by both without importing either.
 *
 * `getState` is REQUIRED, not optional. An optional method a source quietly omits would
 * mean stairs collide as full cubes on the server and as stairs on the client — the exact
 * kind of split brain the co-op anti-cheat then reads as a movement violation.
 */
export interface BlockSource {
  getBlock(x: number, y: number, z: number): number;
  getState(x: number, y: number, z: number): number;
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
  /**
   * How high this body can walk up without jumping. Opt-in per body and 0 by default: only
   * the player sets it (0.55 — a slab or one stair step). Mobs already auto-hop in
   * shared/mobAI.ts and must not gain a second mechanism, and item drops must not learn to
   * climb walls; both stay at 0, so their existing test suites stay behaviour-identical.
   */
  stepHeight?: number;
}

/** Collision boxes for one cell, or null when nothing there collides. */
function boxesAt(world: BlockSource, x: number, y: number, z: number): readonly Box[] | null {
  const id = world.getBlock(x, y, z);
  const cls = SHAPE_CLASS[id] ?? 0;
  if (cls === 0) return null;
  if (cls === 1) return FULL_CUBE_BOXES; // the fast path terrain always takes
  return collisionBoxesForKind(SHAPE_KIND_BY_ID[id] ?? 0, world.getState(x, y, z));
}

const BOX_MIN = ['minX', 'minY', 'minZ'] as const;
const BOX_MAX = ['maxX', 'maxY', 'maxZ'] as const;

/**
 * Scan the cells the moved AABB overlaps and return the plane that stops it on `axis`, or
 * NaN when nothing blocks.
 *
 * For a full cube the plane is the cell boundary, so a body lands on exactly the coordinate
 * it landed on before shapes existed. For a bottom slab it is the slab's own top surface —
 * without this you stand in mid-air at the cell top.
 */
function blockingPlane(
  world: BlockSource,
  axis: 0 | 1 | 2,
  positive: boolean,
  cx0: number,
  cx1: number,
  cy0: number,
  cy1: number,
  cz0: number,
  cz1: number,
  min: readonly [number, number, number],
  max: readonly [number, number, number],
): number {
  let best = NaN;
  const cell: [number, number, number] = [0, 0, 0];

  for (let y = cy0; y <= cy1; y++) {
    for (let z = cz0; z <= cz1; z++) {
      for (let x = cx0; x <= cx1; x++) {
        const boxes = boxesAt(world, x, y, z);
        if (!boxes) continue;
        cell[0] = x;
        cell[1] = y;
        cell[2] = z;
        for (let i = 0; i < boxes.length; i++) {
          const b = boxes[i]!;
          // it only blocks if it overlaps the body on all three axes
          let overlaps = true;
          for (let a = 0; a < 3; a++) {
            const lo = cell[a]! + b[BOX_MIN[a]!];
            const hi = cell[a]! + b[BOX_MAX[a]!];
            if (max[a]! <= lo + EPS || min[a]! >= hi - EPS) {
              overlaps = false;
              break;
            }
          }
          if (!overlaps) continue;
          const plane = positive ? cell[axis]! + b[BOX_MIN[axis]!] : cell[axis]! + b[BOX_MAX[axis]!];
          if (Number.isNaN(best)) best = plane;
          else if (positive) best = Math.min(best, plane);
          else best = Math.max(best, plane);
        }
      }
    }
  }
  return best;
}

/**
 * Returns true when the move was blocked and the body pushed back out.
 *
 * `delta` must be no larger than MIN_COLLISION_EXTENT — moveAxis() below guarantees that by
 * sub-stepping. This function probes only the cell layer the leading edge lands in, which is
 * correct only while every collider is at least that thick.
 */
function moveAxisStep(world: BlockSource, body: AABBBody, axis: 0 | 1 | 2, delta: number): boolean {
  if (delta === 0) return false;
  const p = body.position;
  if (axis === 0) p.x += delta;
  else if (axis === 1) p.y += delta;
  else p.z += delta;

  const hw = body.halfWidth;
  const h = body.height;
  const min: [number, number, number] = [p.x - hw, p.y, p.z - hw];
  const max: [number, number, number] = [p.x + hw, p.y + h, p.z + hw];

  const x0 = Math.floor(min[0] + EPS);
  const x1 = Math.floor(max[0] - EPS);
  const y0 = Math.floor(min[1] + EPS);
  const y1 = Math.floor(max[1] - EPS);
  const z0 = Math.floor(min[2] + EPS);
  const z1 = Math.floor(max[2] - EPS);

  const positive = delta > 0;
  // only the cell layer the leading edge just entered can newly block — see the sub-step
  // guarantee on this function, which is what makes that true
  const lead = positive ? Math.floor(max[axis] - EPS) : Math.floor(min[axis] + EPS);
  const plane = blockingPlane(
    world,
    axis,
    positive,
    axis === 0 ? lead : x0,
    axis === 0 ? lead : x1,
    axis === 1 ? lead : y0,
    axis === 1 ? lead : y1,
    axis === 2 ? lead : z0,
    axis === 2 ? lead : z1,
    min,
    max,
  );
  if (Number.isNaN(plane)) return false;

  if (axis === 0) {
    p.x = positive ? plane - hw - EPS : plane + hw + EPS;
    body.velocity.x = 0;
  } else if (axis === 2) {
    p.z = positive ? plane - hw - EPS : plane + hw + EPS;
    body.velocity.z = 0;
  } else {
    p.y = positive ? plane - h - EPS : plane + EPS;
    body.velocity.y = 0;
    if (!positive) body.onGround = true;
  }
  return true;
}

/**
 * Move one axis, sub-stepped so no single step can jump over a collider.
 *
 * The per-step probe looks at ONE cell layer, which was safe while every collider filled its
 * cell: any overshoot still landed inside it. A half-height slab has a half-cell catch
 * window instead, so a step longer than that skips the surface entirely and the body falls
 * through the floor it is standing on. Measured before this fix: a stone floor never leaked
 * at any drop height, while a slab floor leaked from ~16 blocks at 60 fps and from a
 * 3-block drop once dt hits the 0.05 clamp of a slow machine.
 *
 * Sub-stepping is bounded by terminal velocity: 55 blocks/s at the dt clamp is 2.75 blocks,
 * so at most 6 iterations, and only while falling fast. At walking speed it is always one.
 */
function moveAxis(world: BlockSource, body: AABBBody, axis: 0 | 1 | 2, delta: number): boolean {
  if (delta === 0) return false;
  const steps = Math.ceil(Math.abs(delta) / MIN_COLLISION_EXTENT);
  if (steps <= 1) return moveAxisStep(world, body, axis, delta);
  const part = delta / steps;
  let blocked = false;
  for (let i = 0; i < steps; i++) {
    if (moveAxisStep(world, body, axis, part)) {
      blocked = true;
      break; // velocity is already zeroed; continuing would push us into the surface
    }
  }
  return blocked;
}

/** Is the body's current AABB free of every collider it overlaps? */
function bodyClear(world: BlockSource, body: AABBBody): boolean {
  const p = body.position;
  const hw = body.halfWidth;
  const minX = p.x - hw + EPS;
  const minY = p.y + EPS;
  const minZ = p.z - hw + EPS;
  const maxX = p.x + hw - EPS;
  const maxY = p.y + body.height - EPS;
  const maxZ = p.z + hw - EPS;
  for (let y = Math.floor(minY); y <= Math.floor(maxY); y++) {
    for (let z = Math.floor(minZ); z <= Math.floor(maxZ); z++) {
      for (let x = Math.floor(minX); x <= Math.floor(maxX); x++) {
        if (overlapsBlock(world, x, y, z, minX, minY, minZ, maxX, maxY, maxZ)) return false;
      }
    }
  }
  return true;
}

/**
 * Horizontal move with an optional step-up: when the move is blocked and the body was
 * standing on something, retry it raised by `stepHeight` and keep the raised result only if
 * it is clear AND there is ground to settle onto within that height. Without this, slabs
 * and stairs are decoration you have to jump onto.
 */
function moveHorizontal(world: BlockSource, body: AABBBody, axis: 0 | 2, delta: number, canStep: boolean): void {
  const p = body.position;
  const sx = p.x;
  const sy = p.y;
  const sz = p.z;
  const svx = body.velocity.x;
  const svz = body.velocity.z;

  if (!moveAxis(world, body, axis, delta) || !canStep) return;

  // keep the blocked outcome in case the step-up does not work out
  const bx = p.x;
  const bz = p.z;
  const step = body.stepHeight ?? 0;

  const revert = (): void => {
    p.x = bx;
    p.y = sy;
    p.z = bz;
    if (axis === 0) body.velocity.x = 0;
    else body.velocity.z = 0;
  };

  p.x = sx;
  p.y = sy + step;
  p.z = sz;
  body.velocity.x = svx;
  body.velocity.z = svz;

  /**
   * The lift itself must be legal. moveAxis on a HORIZONTAL axis cannot see a ceiling, so
   * without this the body is teleported up into it — head inside the block, and the next
   * axis then resolves out of that overlap by shoving it roughly half a block sideways.
   * Walking under a slab bridge would jerk you backwards for no visible reason.
   */
  if (!bodyClear(world, body)) {
    revert();
    return;
  }
  if (moveAxis(world, body, axis, delta)) {
    revert(); // still blocked up here: it is a wall, not a step
    return;
  }
  const raisedX = p.x;
  const raisedZ = p.z;
  if (!moveAxis(world, body, 1, -step)) {
    revert(); // nothing to stand on: that was a gap, not a step
    return;
  }
  p.x = raisedX;
  p.z = raisedZ;
  if (!bodyClear(world, body)) {
    revert(); // the destination is occupied at this height
    return;
  }
  body.velocity.x = svx;
  body.velocity.z = svz;
  body.onGround = true;
}

/**
 * Integrate `body.velocity * dt` into `body.position` with per-axis voxel
 * collision (resolve one axis at a time → no seam snagging; clamped dt upstream
 * avoids tunnelling — PLAN §8). Sets `body.onGround` when it lands.
 */
export function moveAABB(world: BlockSource, body: AABBBody, dt: number): void {
  const canStep = body.onGround && (body.stepHeight ?? 0) > 0;
  body.onGround = false;
  moveHorizontal(world, body, 0, body.velocity.x * dt, canStep);
  moveHorizontal(world, body, 2, body.velocity.z * dt, canStep);
  moveAxis(world, body, 1, body.velocity.y * dt);
}

/** Does this cell's real geometry overlap the given world-space AABB? */
export function overlapsBlock(
  world: BlockSource,
  x: number,
  y: number,
  z: number,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): boolean {
  const boxes = boxesAt(world, x, y, z);
  if (!boxes) return false;
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]!;
    if (
      maxX > x + b.minX &&
      minX < x + b.maxX &&
      maxY > y + b.minY &&
      minY < y + b.maxY &&
      maxZ > z + b.minZ &&
      minZ < z + b.maxZ
    ) {
      return true;
    }
  }
  return false;
}
