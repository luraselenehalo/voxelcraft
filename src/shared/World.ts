import { Chunk } from './Chunk';
import {
  CHUNK_SIZE,
  COLUMN_CHUNKS,
  WORLD_HEIGHT,
  chunkKey,
  localIndex,
  worldToChunk,
  worldToLocal,
  type ChunkKey,
} from './coords';

/**
 * Central block API for the whole world. Owns the loaded chunk map.
 * getBlock/setBlock take WORLD coordinates.
 */
export class World {
  readonly chunks = new Map<ChunkKey, Chunk>();

  // 1-entry chunk lookup cache. The lighting + meshing scans hammer getBlock with
  // spatially-coherent coords, so caching the last (cx,cy,cz)→chunk avoids building
  // a string key + Map.get on ~90% of calls — the difference between a smooth
  // stream and a ~100 ms/column stall.
  private cCx = 0x7fffffff;
  private cCy = 0;
  private cCz = 0;
  private cChunk: Chunk | undefined = undefined;

  private chunkAt(cx: number, cy: number, cz: number): Chunk | undefined {
    if (cx === this.cCx && cy === this.cCy && cz === this.cCz) return this.cChunk;
    const c = this.chunks.get(chunkKey(cx, cy, cz));
    this.cCx = cx;
    this.cCy = cy;
    this.cCz = cz;
    this.cChunk = c;
    return c;
  }

  private invalidateCache(): void {
    this.cCx = 0x7fffffff;
    this.cChunk = undefined;
  }

  /** Remove every chunk (and reset the lookup cache). */
  clear(): void {
    this.chunks.clear();
    this.invalidateCache();
  }

  getChunk(cx: number, cy: number, cz: number): Chunk | undefined {
    return this.chunkAt(cx, cy, cz);
  }

  hasChunk(cx: number, cy: number, cz: number): boolean {
    return this.chunks.has(chunkKey(cx, cy, cz));
  }

  /** True if any sub-chunk of the (cx,cz) column is loaded. */
  hasChunkColumn(cx: number, cz: number): boolean {
    for (let cy = 0; cy < COLUMN_CHUNKS; cy++) {
      if (this.chunks.has(chunkKey(cx, cy, cz))) return true;
    }
    return false;
  }

  setChunk(chunk: Chunk): void {
    this.chunks.set(chunkKey(chunk.cx, chunk.cy, chunk.cz), chunk);
    this.invalidateCache();
  }

  removeChunk(cx: number, cy: number, cz: number): void {
    this.chunks.delete(chunkKey(cx, cy, cz));
    this.invalidateCache();
  }

  /** Returns block id at world coords. Out-of-height or unloaded → Air (0). */
  getBlock(x: number, y: number, z: number): number {
    if (y < 0 || y >= WORLD_HEIGHT) return 0;
    const chunk = this.chunkAt(worldToChunk(x), worldToChunk(y), worldToChunk(z));
    if (!chunk) return 0;
    return chunk.get(worldToLocal(x), worldToLocal(y), worldToLocal(z));
  }

  /** Per-block state bits at world coords (orientation, slab half, …). 0 if stateless. */
  getState(x: number, y: number, z: number): number {
    if (y < 0 || y >= WORLD_HEIGHT) return 0;
    const chunk = this.chunkAt(worldToChunk(x), worldToChunk(y), worldToChunk(z));
    if (!chunk) return 0;
    return chunk.getState(worldToLocal(x), worldToLocal(y), worldToLocal(z));
  }

  /**
   * Sets a block at world coords. Returns true if it changed (and which chunk
   * keys were affected, so callers can mark neighbours dirty for edge re-mesh).
   * `state` carries per-block bits; 0 (the default) for every block today.
   */
  setBlock(x: number, y: number, z: number, id: number, state = 0): boolean {
    if (y < 0 || y >= WORLD_HEIGHT) return false;
    const chunk = this.chunkAt(worldToChunk(x), worldToChunk(y), worldToChunk(z));
    if (!chunk) return false;
    const lx = worldToLocal(x);
    const ly = worldToLocal(y);
    const lz = worldToLocal(z);
    if (chunk.get(lx, ly, lz) === id && chunk.getState(lx, ly, lz) === state) return false;
    chunk.set(lx, ly, lz, id, state);
    return true;
  }

  // ---- baked light (world coords). Out-of-range/unloaded → 0. ----

  getSkyLight(x: number, y: number, z: number): number {
    if (y < 0 || y >= WORLD_HEIGHT) return 0;
    const chunk = this.chunkAt(worldToChunk(x), worldToChunk(y), worldToChunk(z));
    return chunk ? chunk.skyLight[localIndex(worldToLocal(x), worldToLocal(y), worldToLocal(z))]! : 0;
  }

  getBlockLight(x: number, y: number, z: number): number {
    if (y < 0 || y >= WORLD_HEIGHT) return 0;
    const chunk = this.chunkAt(worldToChunk(x), worldToChunk(y), worldToChunk(z));
    return chunk ? chunk.blockLight[localIndex(worldToLocal(x), worldToLocal(y), worldToLocal(z))]! : 0;
  }

  /** Sets sky light at world coords. Returns true if a loaded cell actually changed. */
  setSkyLight(x: number, y: number, z: number, v: number): boolean {
    if (y < 0 || y >= WORLD_HEIGHT) return false;
    const chunk = this.chunkAt(worldToChunk(x), worldToChunk(y), worldToChunk(z));
    if (!chunk) return false;
    const i = localIndex(worldToLocal(x), worldToLocal(y), worldToLocal(z));
    if (chunk.skyLight[i] === v) return false;
    chunk.skyLight[i] = v;
    return true;
  }

  /** Sets block light at world coords. Returns true if a loaded cell actually changed. */
  setBlockLight(x: number, y: number, z: number, v: number): boolean {
    if (y < 0 || y >= WORLD_HEIGHT) return false;
    const chunk = this.chunkAt(worldToChunk(x), worldToChunk(y), worldToChunk(z));
    if (!chunk) return false;
    const i = localIndex(worldToLocal(x), worldToLocal(y), worldToLocal(z));
    if (chunk.blockLight[i] === v) return false;
    chunk.blockLight[i] = v;
    return true;
  }

  /**
   * Chunk keys whose mesh depends on the block at (x,y,z): the owning chunk plus
   * any neighbour chunk it borders (edge blocks affect the neighbour's culling).
   */
  affectedChunks(x: number, y: number, z: number): ChunkKey[] {
    const cx = worldToChunk(x);
    const cy = worldToChunk(y);
    const cz = worldToChunk(z);
    const keys: ChunkKey[] = [chunkKey(cx, cy, cz)];
    const lx = worldToLocal(x);
    const ly = worldToLocal(y);
    const lz = worldToLocal(z);
    if (lx === 0) keys.push(chunkKey(cx - 1, cy, cz));
    if (lx === CHUNK_SIZE - 1) keys.push(chunkKey(cx + 1, cy, cz));
    if (ly === 0) keys.push(chunkKey(cx, cy - 1, cz));
    if (ly === CHUNK_SIZE - 1) keys.push(chunkKey(cx, cy + 1, cz));
    if (lz === 0) keys.push(chunkKey(cx, cy, cz - 1));
    if (lz === CHUNK_SIZE - 1) keys.push(chunkKey(cx, cy, cz + 1));
    return keys;
  }
}
