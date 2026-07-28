// Where a block goes and which way it faces (P5). Pure — no Three.js, no DOM.
//
// Placement rules are the part players notice instantly when they are wrong ("why did my
// stairs come out backwards?"), and they are unreachable from a test if they live inside a
// click handler. So they live here, driven by plain numbers: the cell that was hit, the
// face normal, where on that face the ray landed, and the player's yaw.

import { Block, isSolid, SHAPE_KIND_BY_ID, SLAB_PARENT } from './registry';
import { ShapeKind } from './blockShapes';
import { isTopHalf, withFacing, withHalf, yawToFacing } from './blockState';

export interface PlacementContext {
  /** the cell the crosshair is on */
  hitX: number;
  hitY: number;
  hitZ: number;
  /** face normal of the surface that was hit */
  nx: number;
  ny: number;
  nz: number;
  /** where on that cell the ray landed vertically, 0..1 */
  hy: number;
  /** player look yaw */
  yaw: number;
}

export interface Placement {
  x: number;
  y: number;
  z: number;
  id: number;
  state: number;
}

/** Can a new block be written straight into this one? */
export function isReplaceable(id: number): boolean {
  return id === Block.Air || !isSolid(id);
}

/** Which half a click means: top face → bottom, bottom face → top, side → the half you hit. */
function halfFromHit(ny: number, hy: number): boolean {
  if (ny === 1) return false;
  if (ny === -1) return true;
  return hy > 0.5;
}

/**
 * Resolve a right-click into the cell to write and the state to write there, or null when
 * the placement is illegal.
 *
 * `getBlock`/`getState` are passed in rather than a World so the co-op server can one day
 * validate with the very same function the client used.
 */
export function resolvePlacement(
  getBlock: (x: number, y: number, z: number) => number,
  getState: (x: number, y: number, z: number) => number,
  id: number,
  ctx: PlacementContext,
): Placement | null {
  const kind = SHAPE_KIND_BY_ID[id] ?? ShapeKind.Cube;
  const parent = SLAB_PARENT[id as Block];

  /**
   * Two slabs of a kind make the material's full block back. Deliberately the PARENT block
   * rather than a "double slab" state: 3 planks → 6 slabs → 3 planks round-trips exactly,
   * and no extra shape, state value or drop rule has to exist to say so.
   */
  if (parent !== undefined) {
    // clicking the open side of a slab fills its own cell in
    const hitId = getBlock(ctx.hitX, ctx.hitY, ctx.hitZ);
    if (hitId === id) {
      const open = isTopHalf(getState(ctx.hitX, ctx.hitY, ctx.hitZ)) ? ctx.ny === -1 : ctx.ny === 1;
      if (open) return { x: ctx.hitX, y: ctx.hitY, z: ctx.hitZ, id: parent, state: 0 };
    }
  }

  const x = ctx.hitX + ctx.nx;
  const y = ctx.hitY + ctx.ny;
  const z = ctx.hitZ + ctx.nz;
  const targetId = getBlock(x, y, z);

  // …and so does aiming past a slab into the cell that already holds its other half
  if (parent !== undefined && targetId === id) {
    if (isTopHalf(getState(x, y, z)) !== halfFromHit(ctx.ny, ctx.hy)) {
      return { x, y, z, id: parent, state: 0 };
    }
    return null; // that half is already there
  }

  if (!isReplaceable(targetId)) return null;

  switch (kind) {
    case ShapeKind.Slab:
      return { x, y, z, id, state: withHalf(0, halfFromHit(ctx.ny, ctx.hy)) };
    case ShapeKind.Stairs:
      // stairs face away from you — place them and walk up them going forward
      return {
        x,
        y,
        z,
        id,
        state: withHalf(withFacing(0, yawToFacing(ctx.yaw)), halfFromHit(ctx.ny, ctx.hy)),
      };
    default:
      return { x, y, z, id, state: 0 };
  }
}

/** Is this block oriented at all? (co-op refuses these until the protocol carries state) */
export function isShaped(id: number): boolean {
  const k = SHAPE_KIND_BY_ID[id] ?? ShapeKind.Cube;
  return k !== ShapeKind.Cube && k !== ShapeKind.Cross;
}
