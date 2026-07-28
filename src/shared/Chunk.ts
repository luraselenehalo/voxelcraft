import { CHUNK_VOLUME, localIndex } from './coords';

/**
 * A 16×16×16 block of voxels. Storage only — no rendering knowledge.
 * Coordinates passed to get/set are LOCAL (0..15).
 *
 * STORAGE (P1 "format prep"):
 *  - `voxels` is Uint16, not Uint8. Minecraft-style block variants (slabs, stairs,
 *    fences, doors × every material) blow past 256 ids very quickly, and widening the
 *    array later — once saves, the worker protocol and the lighting hot path all depend
 *    on it — is far more invasive than doing it now. Costs 4 KB per sub-chunk.
 *  - `states` holds 8 bits of per-block state (orientation, slab half, open/closed, …)
 *    and is allocated ONLY when a chunk actually contains a stateful block. Terrain is
 *    stateless, so in practice almost no chunk pays for it.
 */
export class Chunk {
  readonly voxels: Uint16Array;
  /**
   * Per-voxel state bits, or null while every block in this chunk is stateless.
   * Read through `getState`; never index this directly without a null check.
   */
  states: Uint8Array | null = null;
  /** baked sky light per voxel (0..15) — how much daylight reaches the cell */
  readonly skyLight: Uint8Array;
  /** baked block light per voxel (0..15) — torches / glowstone / candles */
  readonly blockLight: Uint8Array;
  /** needs (re)meshing */
  dirty = true;
  /** number of non-air blocks — lets us skip meshing empty chunks cheaply */
  nonAir = 0;

  constructor(
    readonly cx: number,
    readonly cy: number,
    readonly cz: number,
  ) {
    this.voxels = new Uint16Array(CHUNK_VOLUME);
    this.skyLight = new Uint8Array(CHUNK_VOLUME);
    this.blockLight = new Uint8Array(CHUNK_VOLUME);
  }

  get(x: number, y: number, z: number): number {
    return this.voxels[localIndex(x, y, z)]!;
  }

  /** how many cells currently hold a non-zero state; frees `states` when it hits 0 */
  private stateCount = 0;

  /** State bits at a local coord. 0 when this chunk has no state array yet. */
  getState(x: number, y: number, z: number): number {
    return this.states ? this.states[localIndex(x, y, z)]! : 0;
  }

  set(x: number, y: number, z: number, id: number, state = 0): void {
    const i = localIndex(x, y, z);
    const prev = this.voxels[i]!;
    const prevState = this.states ? this.states[i]! : 0;
    if (prev === id && prevState === state) return;
    if (prev === 0 && id !== 0) this.nonAir++;
    else if (prev !== 0 && id === 0) this.nonAir--;
    this.voxels[i] = id;
    // only pay for the state plane once something in this chunk is actually stateful
    if (state !== 0 && !this.states) this.states = new Uint8Array(CHUNK_VOLUME);
    if (this.states) {
      this.states[i] = state;
      if (prevState === 0 && state !== 0) this.stateCount++;
      else if (prevState !== 0 && state === 0) this.stateCount--;
      /**
       * Hand the plane back when the last stateful block leaves. Without this, ONE top slab
       * placed and then mined would leave the plane allocated for good — and because
       * ChunkManager.needsStateVolume scans the 27 chunks around a target, that one ghost
       * plane taxes its whole neighbourhood with a 5,832-byte build and transfer on every
       * single re-mesh, forever, with nothing on screen to explain it.
       */
      if (this.stateCount === 0) this.states = null;
    }
    this.dirty = true;
  }

  /** Bulk fill used by the generator — keeps nonAir in sync without per-set overhead. */
  fillFrom(data: Uint16Array): void {
    this.voxels.set(data);
    let count = 0;
    for (let i = 0; i < data.length; i++) if (data[i] !== 0) count++;
    this.nonAir = count;
    this.states = null; // generated terrain is stateless
    this.stateCount = 0;
    this.dirty = true;
  }

  isEmpty(): boolean {
    return this.nonAir === 0;
  }
}
