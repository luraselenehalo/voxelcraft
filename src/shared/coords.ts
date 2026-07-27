// Single source of truth for world/chunk/local coordinate conversions.
// (PLAN.md §8: negative modulo is a common bug — keep these in one place.)

/** Edge length of a (cubic) chunk in blocks. */
export const CHUNK_SIZE = 16;

/** Number of stacked sub-chunks per column → world height. */
export const COLUMN_CHUNKS = 8;

/** World height in blocks (8 * 16 = 128). */
export const WORLD_HEIGHT = CHUNK_SIZE * COLUMN_CHUNKS;

export const CHUNK_SIZE_SQ = CHUNK_SIZE * CHUNK_SIZE;
export const CHUNK_VOLUME = CHUNK_SIZE * CHUNK_SIZE * CHUNK_SIZE;

/** world coord (any axis) → chunk coord */
export function worldToChunk(w: number): number {
  return Math.floor(w / CHUNK_SIZE);
}

/** world coord (any axis) → local coord inside chunk [0, CHUNK_SIZE) */
export function worldToLocal(w: number): number {
  return ((w % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
}

/** local (x,y,z) → flat index into the chunk's voxel / light / state arrays */
export function localIndex(x: number, y: number, z: number): number {
  return x + y * CHUNK_SIZE + z * CHUNK_SIZE_SQ;
}

export type ChunkKey = string; // `${cx},${cy},${cz}`
export type ColumnKey = string; // `${cx},${cz}`

export function chunkKey(cx: number, cy: number, cz: number): ChunkKey {
  return `${cx},${cy},${cz}`;
}

export function columnKey(cx: number, cz: number): ColumnKey {
  return `${cx},${cz}`;
}

export function parseChunkKey(key: ChunkKey): [number, number, number] {
  const parts = key.split(',');
  return [Number(parts[0]), Number(parts[1]), Number(parts[2])];
}
