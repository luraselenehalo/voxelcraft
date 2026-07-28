// Non-cube block geometry (P5). Pure: no Three.js, no DOM — the co-op server reaches
// this through shared/physics.ts.
//
// Shapes are authored the way Minecraft authors block models: as a list of axis-aligned
// boxes in SIXTEENTHS of a block, as INTEGERS 0..16. Integers matter — every "is this face
// on the cell boundary" and "does this box cover that one" test below is an exact integer
// comparison, and none of them would be exact in floats.
//
// The mesher consumes the flat typed-array form (buildShapeTables); physics and the
// selection outline consume the same boxes as 0..1 floats. One source, so the thing you
// walk on can never disagree with the thing you see.

/** A box in sixteenths: minX, minY, minZ, maxX, maxY, maxZ, each 0..16. */
export type Box16 = readonly [number, number, number, number, number, number];

/** A box in cell-local 0..1 units (what physics and the highlight box want). */
export interface Box {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

/**
 * Geometry family. Kept numeric because it is shipped to the mesh worker in a typed array;
 * the registry maps its string `renderType` onto these (see SHAPE_CODE there).
 *
 * Cross keeps code 1 for the mesher's existing `renderType === 1` plant branch.
 */
export const ShapeKind = {
  Cube: 0,
  Cross: 1,
  Slab: 2,
  Stairs: 3,
  Fence: 4,
} as const;
export type ShapeKindValue = (typeof ShapeKind)[keyof typeof ShapeKind];

/**
 * Slots per block in the shape index. A shape is selected by 4 bits: either the low 3 state
 * bits (facing + half) or, for fences, a derived 4-bit neighbour mask — so 16 covers both.
 */
export const SHAPE_SLOTS = 16;

/** The state bits that pick a shape: facing (0-1) and half (2). See blockState.ts. */
export const SHAPE_STATE_MASK = 0x07;

/** How a block's shape slot is chosen. */
export const ShapeSource = {
  /** from the block's own state byte (`state & SHAPE_STATE_MASK`) */
  State: 0,
  /** from the 4 horizontal neighbours, derived at mesh time (fences store nothing) */
  FenceMask: 1,
} as const;

/**
 * Fence neighbour-mask bit order. Defined ONCE here and imported by the mesher: the shape
 * catalogue below is authored against these bits, so a mesher that re-derived its own bit
 * order would connect rails to the wrong sides and nothing would fail loudly.
 */
export const FENCE_PX = 1;
export const FENCE_NX = 2;
export const FENCE_PZ = 4;
export const FENCE_NZ = 8;

// ── the shape catalogue ────────────────────────────────────────────────────────────────

const CUBE: Box16[] = [[0, 0, 0, 16, 16, 16]];
const SLAB_BOTTOM: Box16[] = [[0, 0, 0, 16, 8, 16]];
const SLAB_TOP: Box16[] = [[0, 8, 0, 16, 16, 16]];

/**
 * Stairs. `facing` is the side the FULL-HEIGHT part is on — you place stairs looking north
 * and walk up them heading north, which is Minecraft's `facing=north`. Bottom-half stairs
 * are a bottom slab plus a half-depth step on the facing side; top-half ("upside-down")
 * stairs mirror that in Y.
 */
function stairBoxes(facing: number, top: boolean): Box16[] {
  const base: Box16 = top ? [0, 8, 0, 16, 16, 16] : [0, 0, 0, 16, 8, 16];
  const y0 = top ? 0 : 8;
  const y1 = top ? 8 : 16;
  let step: Box16;
  switch (facing) {
    case 0: // north, -Z
      step = [0, y0, 0, 16, y1, 8];
      break;
    case 1: // east, +X
      step = [8, y0, 0, 16, y1, 16];
      break;
    case 2: // south, +Z
      step = [0, y0, 8, 16, y1, 16];
      break;
    default: // 3 = west, -X
      step = [0, y0, 0, 8, y1, 16];
      break;
  }
  return [base, step];
}

const FENCE_POST: Box16 = [6, 0, 6, 10, 16, 10];
/** Two rails per connected side, at the same heights Minecraft uses. */
const FENCE_ARMS: Record<number, Box16[]> = {
  [FENCE_PX]: [
    [10, 6, 7, 16, 9, 9],
    [10, 12, 7, 16, 15, 9],
  ],
  [FENCE_NX]: [
    [0, 6, 7, 6, 9, 9],
    [0, 12, 7, 6, 15, 9],
  ],
  [FENCE_PZ]: [
    [7, 6, 10, 9, 9, 16],
    [7, 12, 10, 9, 15, 16],
  ],
  [FENCE_NZ]: [
    [7, 6, 0, 9, 9, 6],
    [7, 12, 0, 9, 15, 6],
  ],
};

function fenceBoxes(mask: number): Box16[] {
  const out: Box16[] = [FENCE_POST];
  for (const bit of [FENCE_PX, FENCE_NX, FENCE_PZ, FENCE_NZ]) {
    if (mask & bit) out.push(...FENCE_ARMS[bit]!);
  }
  return out;
}

/** Shape ids. 0 is the full cube and is the fallback for every unknown id/state. */
export const SHAPE_FULL_CUBE = 0;
const SHAPE_SLAB_BOTTOM = 1;
const SHAPE_SLAB_TOP = 2;
const SHAPE_STAIRS_BASE = 3; // + half*4 + facing  → 3..10
const SHAPE_FENCE_BASE = 11; // + mask            → 11..26

const CATALOG: Box16[][] = (() => {
  const c: Box16[][] = [];
  c[SHAPE_FULL_CUBE] = CUBE;
  c[SHAPE_SLAB_BOTTOM] = SLAB_BOTTOM;
  c[SHAPE_SLAB_TOP] = SLAB_TOP;
  for (let half = 0; half < 2; half++) {
    for (let f = 0; f < 4; f++) c[SHAPE_STAIRS_BASE + half * 4 + f] = stairBoxes(f, half === 1);
  }
  for (let m = 0; m < 16; m++) c[SHAPE_FENCE_BASE + m] = fenceBoxes(m);
  return c;
})();

/**
 * Shape id for a (kind, selector) pair. The selector is `state & SHAPE_STATE_MASK` for
 * state-driven shapes and the neighbour mask for fences.
 *
 * State 0 MUST map to the sensible default of every shape. That is not tidiness: Chunk.set
 * only allocates the state plane on a non-zero write, so a chunk of bottom slabs ships
 * `states === null` and the mesher reads 0 for every cell. If state 0 decoded to anything
 * else, such a chunk would render the wrong shape — and only in a saved world, never while
 * you are placing blocks and watching.
 */
export function shapeIdFor(kind: number, sel: number): number {
  switch (kind) {
    case ShapeKind.Slab:
      return sel & 0x04 ? SHAPE_SLAB_TOP : SHAPE_SLAB_BOTTOM;
    case ShapeKind.Stairs:
      return SHAPE_STAIRS_BASE + (sel & 0x04 ? 4 : 0) + (sel & 0x03);
    case ShapeKind.Fence:
      return SHAPE_FENCE_BASE + (sel & 0x0f);
    default:
      return SHAPE_FULL_CUBE;
  }
}

// ── flat tables for the mesh worker ────────────────────────────────────────────────────

export interface ShapeTables {
  /** ShapeSource per block id */
  shapeSource: Uint8Array;
  /** shape id per (block id * SHAPE_SLOTS + selector) */
  shapeIndex: Uint16Array;
  /** prefix offsets into `boxes`, length = shapeCount + 1 */
  boxOffset: Uint32Array;
  /** 6 bytes per box: minX,minY,minZ,maxX,maxY,maxZ in sixteenths */
  boxes: Uint8Array;
  /** per box, bit f set = face f is fully covered by a sibling box of the same shape */
  boxFaceMask: Uint8Array;
  /**
   * What this shape covers on each cell face, as (u0, v0, u1, v1) in sixteenths on that
   * face's two span axes — 4 bytes per (shape*6 + face).
   */
  shapeFaceRect: Uint8Array;
  /**
   * 1 when the coverage really IS that solid rectangle (not an L, not two strips). Only an
   * exact rect may hide a neighbour's face: the bounding box of an L-shape would claim to
   * cover the notch and punch a hole in the world.
   */
  shapeFaceExact: Uint8Array;
  /** 1 = fences connect to this block id */
  connects: Uint8Array;
}

/** Face order matches the mesher's FACES table: +X, -X, +Y, -Y, +Z, -Z. */
const FACE_AXIS = [0, 0, 1, 1, 2, 2];
const FACE_POSITIVE = [true, false, true, false, true, false];

/** The two axes spanning face f, used for the coverage rasterisation. */
const FACE_SPAN: number[][] = [
  [1, 2],
  [1, 2],
  [0, 2],
  [0, 2],
  [0, 1],
  [0, 1],
];

/**
 * What the shape covers on cell face `f`: the bounding rectangle of the union of every box
 * that reaches that face's plane, plus whether the union is exactly that rectangle.
 *
 * Rasterised on a 16×16 grid rather than reasoned about analytically, so a shape made of
 * several boxes (a stair's tall side is two of them) gets the right answer without a
 * general rectangle-union algorithm — and it runs once at start-up, never per chunk.
 */
function faceCoverage(boxes: Box16[], f: number): { u0: number; v0: number; u1: number; v1: number; exact: boolean } {
  const axis = FACE_AXIS[f]!;
  const plane = FACE_POSITIVE[f] ? 16 : 0;
  const [a, b] = FACE_SPAN[f]! as [number, number];
  const grid = new Uint8Array(16 * 16);
  let filled = 0;
  let u0 = 16;
  let v0 = 16;
  let u1 = 0;
  let v1 = 0;
  for (const box of boxes) {
    const reaches = FACE_POSITIVE[f] ? box[axis + 3] === plane : box[axis] === plane;
    if (!reaches) continue;
    if (box[a]! < u0) u0 = box[a]!;
    if (box[a + 3]! > u1) u1 = box[a + 3]!;
    if (box[b]! < v0) v0 = box[b]!;
    if (box[b + 3]! > v1) v1 = box[b + 3]!;
    for (let v = box[b]!; v < box[b + 3]!; v++) {
      for (let u = box[a]!; u < box[a + 3]!; u++) {
        if (!grid[v * 16 + u]) {
          grid[v * 16 + u] = 1;
          filled++;
        }
      }
    }
  }
  if (filled === 0) return { u0: 0, v0: 0, u1: 0, v1: 0, exact: false };
  return { u0, v0, u1, v1, exact: filled === (u1 - u0) * (v1 - v0) };
}

/** Is box `o` adjacent to face `f` of box `b` and wide enough to hide it completely? */
function siblingCovers(b: Box16, o: Box16, f: number): boolean {
  const axis = FACE_AXIS[f]!;
  if (FACE_POSITIVE[f]) {
    if (o[axis] !== b[axis + 3]) return false;
  } else {
    if (o[axis + 3] !== b[axis]) return false;
  }
  const [p, q] = FACE_SPAN[f]! as [number, number];
  return o[p]! <= b[p]! && o[p + 3]! >= b[p + 3]! && o[q]! <= b[q]! && o[q + 3]! >= b[q + 3]!;
}

/**
 * Build the flat shape tables. `kindById` is the registry's per-block ShapeKind and
 * `connectsById` marks what a fence links to — both are owned by the registry, so this
 * module never has to import it (and so stays a leaf that physics can pull in).
 */
export function buildShapeTables(kindById: Uint8Array, connectsById: Uint8Array): ShapeTables {
  const shapeCount = CATALOG.length;

  const boxOffset = new Uint32Array(shapeCount + 1);
  let total = 0;
  for (let s = 0; s < shapeCount; s++) {
    boxOffset[s] = total;
    total += CATALOG[s]!.length;
  }
  boxOffset[shapeCount] = total;

  const boxes = new Uint8Array(total * 6);
  const boxFaceMask = new Uint8Array(total);
  const shapeFaceRect = new Uint8Array(shapeCount * 6 * 4);
  const shapeFaceExact = new Uint8Array(shapeCount * 6);

  for (let s = 0; s < shapeCount; s++) {
    const list = CATALOG[s]!;
    for (let f = 0; f < 6; f++) {
      const cov = faceCoverage(list, f);
      const r = (s * 6 + f) * 4;
      shapeFaceRect[r] = cov.u0;
      shapeFaceRect[r + 1] = cov.v0;
      shapeFaceRect[r + 2] = cov.u1;
      shapeFaceRect[r + 3] = cov.v1;
      shapeFaceExact[s * 6 + f] = cov.exact ? 1 : 0;
    }
    for (let i = 0; i < list.length; i++) {
      const box = list[i]!;
      const bi = boxOffset[s]! + i;
      for (let k = 0; k < 6; k++) boxes[bi * 6 + k] = box[k]!;
      let mask = 0;
      for (let f = 0; f < 6; f++) {
        for (let j = 0; j < list.length; j++) {
          if (j !== i && siblingCovers(box, list[j]!, f)) {
            mask |= 1 << f;
            break;
          }
        }
      }
      boxFaceMask[bi] = mask;
    }
  }

  const n = kindById.length;
  const shapeSource = new Uint8Array(n);
  const shapeIndex = new Uint16Array(n * SHAPE_SLOTS);
  for (let id = 0; id < n; id++) {
    const kind = kindById[id]!;
    shapeSource[id] = kind === ShapeKind.Fence ? ShapeSource.FenceMask : ShapeSource.State;
    for (let sel = 0; sel < SHAPE_SLOTS; sel++) shapeIndex[id * SHAPE_SLOTS + sel] = shapeIdFor(kind, sel);
  }

  return {
    shapeSource,
    shapeIndex,
    boxOffset,
    boxes,
    boxFaceMask,
    shapeFaceRect,
    shapeFaceExact,
    connects: connectsById,
  };
}

// ── the 0..1 view, for physics / selection / placement ────────────────────────────────

const FULL_BOX: Box = { minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 1, maxZ: 1 };
export const FULL_CUBE_BOXES: readonly Box[] = [FULL_BOX];

function toBox(b: Box16): Box {
  return {
    minX: b[0] / 16,
    minY: b[1] / 16,
    minZ: b[2] / 16,
    maxX: b[3] / 16,
    maxY: b[4] / 16,
    maxZ: b[5] / 16,
  };
}

const BOX_CACHE: (readonly Box[])[] = CATALOG.map((list) => list.map(toBox));

/**
 * Collision boxes for a shaped block, in cell-local 0..1.
 *
 * Fences deliberately collide as a FULL CUBE rather than as their post-and-rails geometry.
 * Two reasons, both load-bearing: collision stays a pure function of (kind, state) with no
 * neighbour reads (the rails depend on neighbours), and every box stays inside its own cell
 * — `moveAABB` scans only the cells its AABB overlaps, so a taller-than-1 fence would make
 * every mob and every dropped item probe an extra row of cells forever. The visible cost is
 * that you cannot squeeze diagonally between two posts; the gameplay (a fence blocks) is right.
 */
export function collisionBoxesForKind(kind: number, state: number): readonly Box[] {
  switch (kind) {
    case ShapeKind.Slab:
    case ShapeKind.Stairs:
      return BOX_CACHE[shapeIdFor(kind, state & SHAPE_STATE_MASK)]!;
    case ShapeKind.Cross:
      return [];
    default:
      return FULL_CUBE_BOXES;
  }
}

/**
 * The shortest a collision box can be on any axis. The per-step collision probe looks at a
 * single cell layer, so a move longer than this could jump clean over a collider — physics
 * sub-steps by it. It is asserted against the real catalogue in scripts/p5-shapes.ts, so
 * adding a thinner collider (a trapdoor, a door leaf) fails a test instead of quietly
 * reopening the fall-through-the-floor bug.
 */
export const MIN_COLLISION_EXTENT = 0.5;

/**
 * Boxes for the aim/selection outline.
 *
 * Plants keep the FULL cell rather than a slim box: the raycaster still targets them by
 * cell (they are not solid, so they never take the shaped path), and an outline smaller than
 * the thing you can actually click reads as a broken hitbox.
 */
export function selectionBoxesForKind(kind: number, state: number): readonly Box[] {
  if (kind === ShapeKind.Cross) return FULL_CUBE_BOXES;
  return collisionBoxesForKind(kind, state);
}

/** Does this shape present a flat, full 1×1 top surface? (what you can stand on / build on) */
export function hasFullTopFace(kind: number, state: number): boolean {
  switch (kind) {
    case ShapeKind.Slab:
      return (state & 0x04) !== 0; // only a TOP slab's top is flush with the cell top
    case ShapeKind.Stairs:
      return (state & 0x04) !== 0; // upside-down stairs are flat on top
    case ShapeKind.Fence:
    case ShapeKind.Cross:
      return false;
    default:
      return true;
  }
}

/** Ray vs. one cell-local box, offset to the cell. Returns entry distance and face normal. */
export function rayBox(
  box: Box,
  cx: number,
  cy: number,
  cz: number,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
): { t: number; nx: number; ny: number; nz: number } | null {
  const lo = [cx + box.minX, cy + box.minY, cz + box.minZ];
  const hi = [cx + box.maxX, cy + box.maxY, cz + box.maxZ];
  const o = [ox, oy, oz];
  const d = [dx, dy, dz];

  let tMin = 0;
  let tMax = Infinity;
  let hitAxis = -1;
  let hitSign = 0;

  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]!) < 1e-12) {
      if (o[a]! < lo[a]! || o[a]! > hi[a]!) return null;
      continue;
    }
    const inv = 1 / d[a]!;
    let t1 = (lo[a]! - o[a]!) * inv;
    let t2 = (hi[a]! - o[a]!) * inv;
    let sign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      hitAxis = a;
      hitSign = sign;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }
  if (hitAxis < 0) return null; // started inside the box
  return {
    t: tMin,
    nx: hitAxis === 0 ? hitSign : 0,
    ny: hitAxis === 1 ? hitSign : 0,
    nz: hitAxis === 2 ? hitSign : 0,
  };
}
