// The per-block state byte (P5). Pure — no Three.js, no DOM.
//
// One shared field layout across every shaped block, rather than an ad-hoc packing per
// shape. That buys one validator, one sanitiser and one set of accessors — and it is what
// makes STATE 0 the sensible default everywhere, which is load-bearing: Chunk.set only
// allocates the state plane on a non-zero write, so a chunk holding nothing but bottom
// slabs legitimately has `states === null` and every reader sees 0.
//
// No call site outside this file may touch a bit directly.

/** Horizontal directions. north = -Z, east = +X, south = +Z, west = -X. */
export const Facing = {
  North: 0,
  East: 1,
  South: 2,
  West: 3,
} as const;
export type FacingValue = (typeof Facing)[keyof typeof Facing];

export const FACING_DX = [0, 1, 0, -1];
export const FACING_DZ = [-1, 0, 1, 0];

export const S_FACING = 0b0000_0011;
export const S_HALF = 0b0000_0100; // 0 = bottom / lower, 1 = top / upper
export const S_FLAG = 0b0000_1000; // slab: unused · torch: wall-mounted · door/trapdoor: open
export const S_HINGE = 0b0001_0000; // doors only (P5 pass 2)
export const S_RESERVED = 0b1110_0000; // must be zero — room for waterlogging etc.

export function facingOf(state: number): number {
  return state & S_FACING;
}
export function isTopHalf(state: number): boolean {
  return (state & S_HALF) !== 0;
}
export function flagOf(state: number): boolean {
  return (state & S_FLAG) !== 0;
}
export function hingeRight(state: number): boolean {
  return (state & S_HINGE) !== 0;
}

export function withFacing(state: number, facing: number): number {
  return (state & ~S_FACING) | (facing & S_FACING);
}
export function withHalf(state: number, top: boolean): number {
  return top ? state | S_HALF : state & ~S_HALF;
}
export function withFlag(state: number, on: boolean): number {
  return on ? state | S_FLAG : state & ~S_FLAG;
}

export function opposite(facing: number): number {
  return (facing + 2) & 3;
}

/** Facing from a face normal's horizontal part; null for a purely vertical face. */
export function facingFromNormal(nx: number, nz: number): number | null {
  if (nx === 1) return Facing.East;
  if (nx === -1) return Facing.West;
  if (nz === 1) return Facing.South;
  if (nz === -1) return Facing.North;
  return null;
}

/**
 * The direction the player is looking, quantised to 4.
 *
 * Derived from the FORWARD VECTOR, never from `Math.round(yaw / (PI/2))`. This project's
 * `Player.forward()` is `(-sin(yaw), 0, -cos(yaw))`, so yaw grows toward -X; rounding the
 * angle instead gives a mirrored facing — stairs that face east when you meant west, which
 * reads as "placement is random" rather than as an off-by-one.
 */
export function yawToFacing(yaw: number): number {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  if (Math.abs(fx) > Math.abs(fz)) return fx > 0 ? Facing.East : Facing.West;
  return fz > 0 ? Facing.South : Facing.North;
}

/** Pack a block + state into the single number saves and the co-op edit map store. */
export function packBlock(id: number, state: number): number {
  return (id & 0xffff) | ((state & 0xff) << 16);
}
export function unpackId(packed: number): number {
  return packed & 0xffff;
}
export function unpackState(packed: number): number {
  return (packed >>> 16) & 0xff;
}

/** Reject anything a legitimate client could not have produced. */
export function isValidState(state: number): boolean {
  return Number.isInteger(state) && state >= 0 && state <= 0xff && (state & S_RESERVED) === 0;
}
