import { CHUNK_VOLUME, localIndex } from './coords';

/**
 * A 16×16×16 block of voxels. Storage only — no rendering knowledge.
 * Coordinates passed to get/set are LOCAL (0..15).
 */
export class Chunk {
  readonly voxels: Uint8Array;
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
    this.voxels = new Uint8Array(CHUNK_VOLUME);
    this.skyLight = new Uint8Array(CHUNK_VOLUME);
    this.blockLight = new Uint8Array(CHUNK_VOLUME);
  }

  get(x: number, y: number, z: number): number {
    return this.voxels[localIndex(x, y, z)];
  }

  set(x: number, y: number, z: number, id: number): void {
    const i = localIndex(x, y, z);
    const prev = this.voxels[i];
    if (prev === id) return;
    if (prev === 0 && id !== 0) this.nonAir++;
    else if (prev !== 0 && id === 0) this.nonAir--;
    this.voxels[i] = id;
    this.dirty = true;
  }

  /** Bulk fill used by the generator — keeps nonAir in sync without per-set overhead. */
  fillFrom(data: Uint8Array): void {
    this.voxels.set(data);
    let count = 0;
    for (let i = 0; i < data.length; i++) if (data[i] !== 0) count++;
    this.nonAir = count;
    this.dirty = true;
  }

  isEmpty(): boolean {
    return this.nonAir === 0;
  }
}
