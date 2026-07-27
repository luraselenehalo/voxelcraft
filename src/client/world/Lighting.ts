import type { World } from './World';
import {
  CHUNK_SIZE,
  CHUNK_SIZE_SQ,
  COLUMN_CHUNKS,
  WORLD_HEIGHT,
  chunkKey,
  worldToChunk,
  worldToLocal,
  type ChunkKey,
} from './coords';
import { MAX_LIGHT } from '../blocks/registry';

/** Minimal slice of the block tables the lighting engine needs. */
interface LightTables {
  opaque: Uint8Array; // 1 = blocks light
  emission: Uint8Array; // 0..15 emitted block light
}

// 6 face directions; index 3 is straight down (skylight keeps full strength downward).
const DIRS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];
const DOWN = 3;

/** FIFO queue of (x,y,z) triples backed by a flat array (cheap push/pop, no GC churn). */
class CellQueue {
  private data: number[] = [];
  private head = 0;

  push(x: number, y: number, z: number): void {
    this.data.push(x, y, z);
  }

  get size(): number {
    return (this.data.length - this.head) / 3;
  }

  clear(): void {
    this.data.length = 0;
    this.head = 0;
  }

  /** Pops into out=[x,y,z]; returns false when empty (and compacts the backing array). */
  pop(out: number[]): boolean {
    if (this.head >= this.data.length) {
      if (this.data.length) {
        this.data.length = 0;
        this.head = 0;
      }
      return false;
    }
    out[0] = this.data[this.head]!;
    out[1] = this.data[this.head + 1]!;
    out[2] = this.data[this.head + 2]!;
    this.head += 3;
    return true;
  }
}

/** Cell visits a single block edit may spend before the rest is deferred to the
 *  per-frame budget in ChunkManager.update. Big enough that a torch in a corridor
 *  finishes immediately; small enough that one in the open never stalls a frame. */
const EDIT_LIGHT_BUDGET = 2000;

/**
 * Minecraft-style baked voxel lighting: a sky-light channel (daylight reaching a
 * cell) and a block-light channel (torches / glowstone / candles). Both are
 * incremental flood fills — generation seeds and add-propagates; edits remove and
 * re-add only the affected light. Results live in each chunk's skyLight/blockLight
 * arrays; the mesher bakes them into vertex colours. No per-frame shader cost.
 */
export class Lighting {
  private readonly skyQ = new CellQueue();
  private readonly blockQ = new CellQueue();
  private readonly touched = new Set<ChunkKey>();
  private readonly out = [0, 0, 0];

  constructor(
    private readonly world: World,
    private readonly tables: LightTables,
  ) {}

  private isOpaque(x: number, y: number, z: number): boolean {
    return this.tables.opaque[this.world.getBlock(x, y, z)] === 1;
  }

  /** Mark the chunk owning (x,y,z) — and any neighbour it borders — for re-meshing. */
  private mark(x: number, y: number, z: number): void {
    const cx = worldToChunk(x);
    const cy = worldToChunk(y);
    const cz = worldToChunk(z);
    this.touched.add(chunkKey(cx, cy, cz));
    const lx = worldToLocal(x);
    const ly = worldToLocal(y);
    const lz = worldToLocal(z);
    if (lx === 0) this.touched.add(chunkKey(cx - 1, cy, cz));
    else if (lx === CHUNK_SIZE - 1) this.touched.add(chunkKey(cx + 1, cy, cz));
    if (ly === 0) this.touched.add(chunkKey(cx, cy - 1, cz));
    else if (ly === CHUNK_SIZE - 1) this.touched.add(chunkKey(cx, cy + 1, cz));
    if (lz === 0) this.touched.add(chunkKey(cx, cy, cz - 1));
    else if (lz === CHUNK_SIZE - 1) this.touched.add(chunkKey(cx, cy, cz + 1));
  }

  /** Chunks whose baked light changed since the last call (clears the set). */
  takeTouched(): ChunkKey[] {
    const arr = [...this.touched];
    this.touched.clear();
    return arr;
  }

  /** Drop all queued propagation + touched marks (used when the world is reset). */
  clear(): void {
    this.skyQ.clear();
    this.blockQ.clear();
    this.touched.clear();
  }

  // ---------------- generation ----------------

  /**
   * Seed sky + block light for a freshly generated column and queue propagation.
   * Hot path while streaming: works on the 8 sub-chunks' typed arrays DIRECTLY
   * (one Map lookup per sub-chunk, then plain array indexing) instead of ~500k
   * string-keyed world.getBlock calls — that's the difference between ~40 ms and
   * a couple ms per column. Only the column-edge neighbour checks fall back to
   * world lookups.
   */
  seedColumn(cx: number, cz: number): void {
    const baseX = cx * CHUNK_SIZE;
    const baseZ = cz * CHUNK_SIZE;
    const op = this.tables.opaque;
    const em = this.tables.emission;

    const vox: Array<Uint16Array | null> = new Array(COLUMN_CHUNKS);
    const skyA: Array<Uint8Array | null> = new Array(COLUMN_CHUNKS);
    const blkA: Array<Uint8Array | null> = new Array(COLUMN_CHUNKS);
    for (let cy = 0; cy < COLUMN_CHUNKS; cy++) {
      const c = this.world.getChunk(cx, cy, cz);
      vox[cy] = c ? c.voxels : null;
      skyA[cy] = c ? c.skyLight : null;
      blkA[cy] = c ? c.blockLight : null;
    }
    const opaqueLocal = (lx: number, wy: number, lz: number): boolean => {
      const a = vox[wy >> 4];
      return a ? op[a[lx + (wy & 15) * CHUNK_SIZE + lz * CHUNK_SIZE_SQ]!] === 1 : false;
    };
    const skyLocal = (lx: number, wy: number, lz: number): number => {
      const a = skyA[wy >> 4];
      return a ? a[lx + (wy & 15) * CHUNK_SIZE + lz * CHUNK_SIZE_SQ]! : 0;
    };

    // 1. vertical sky: 15 from the top down until the first opaque block in each column.
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        for (let wy = WORLD_HEIGHT - 1; wy >= 0; wy--) {
          if (opaqueLocal(lx, wy, lz)) break;
          const a = skyA[wy >> 4];
          if (a) a[lx + (wy & 15) * CHUNK_SIZE + lz * CHUNK_SIZE_SQ] = MAX_LIGHT;
        }
      }
    }

    // 2. queue boundary sky cells (next to a shadowed cell — only these spread) + emitters.
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const x = baseX + lx;
        const z = baseZ + lz;
        for (let wy = 0; wy < WORLD_HEIGHT; wy++) {
          if (skyLocal(lx, wy, lz) === MAX_LIGHT) {
            let boundary = false;
            for (let d = 0; d < 6 && !boundary; d++) {
              const dir = DIRS[d]!;
              const nlx = lx + dir[0];
              const nwy = wy + dir[1];
              const nlz = lz + dir[2];
              if (nlx >= 0 && nlx < CHUNK_SIZE && nlz >= 0 && nlz < CHUNK_SIZE && nwy >= 0 && nwy < WORLD_HEIGHT) {
                if (!opaqueLocal(nlx, nwy, nlz) && skyLocal(nlx, nwy, nlz) < MAX_LIGHT) boundary = true;
              } else {
                const nx = x + dir[0];
                const nz = z + dir[2];
                if (!this.isOpaque(nx, nwy, nz) && this.world.getSkyLight(nx, nwy, nz) < MAX_LIGHT) boundary = true;
              }
            }
            if (boundary) this.skyQ.push(x, wy, z);
          }
          const a = vox[wy >> 4];
          if (!a) continue;
          const i = lx + (wy & 15) * CHUNK_SIZE + lz * CHUNK_SIZE_SQ;
          const e = em[a[i]!]!;
          if (e > 0) {
            const bl = blkA[wy >> 4];
            if (bl && bl[i]! < e) {
              bl[i] = e;
              this.mark(x, wy, z);
              this.blockQ.push(x, wy, z);
            }
          }
        }
      }
    }

    // 3. let already-lit neighbour columns spill back into this one.
    this.enqueueSeam(cx, cz);
  }

  /** Re-queue the lit border cells of loaded neighbour columns so they flow inward. */
  private enqueueSeam(cx: number, cz: number): void {
    const planes: Array<[number, number, 'x' | 'z']> = [
      [cx - 1, cz, 'x'],
      [cx + 1, cz, 'x'],
      [cx, cz - 1, 'z'],
      [cx, cz + 1, 'z'],
    ];
    for (const [ncx, ncz, axis] of planes) {
      if (!this.world.hasChunkColumn(ncx, ncz)) continue;
      // the neighbour's row of cells adjacent to this column
      const fx = axis === 'x' ? (ncx > cx ? ncx * CHUNK_SIZE : ncx * CHUNK_SIZE + CHUNK_SIZE - 1) : 0;
      const fz = axis === 'z' ? (ncz > cz ? ncz * CHUNK_SIZE : ncz * CHUNK_SIZE + CHUNK_SIZE - 1) : 0;
      for (let i = 0; i < CHUNK_SIZE; i++) {
        const x = axis === 'x' ? fx : ncx * CHUNK_SIZE + i;
        const z = axis === 'z' ? fz : ncz * CHUNK_SIZE + i;
        for (let y = 0; y < WORLD_HEIGHT; y++) {
          if (this.world.getSkyLight(x, y, z) > 1) this.skyQ.push(x, y, z);
          if (this.world.getBlockLight(x, y, z) > 1) this.blockQ.push(x, y, z);
        }
      }
    }
  }

  // ---------------- edits ----------------

  /** Update lighting for a single block change (call after World.setBlock). */
  onBlockChanged(x: number, y: number, z: number, oldId: number, newId: number): void {
    const oldOpaque = this.tables.opaque[oldId] === 1;
    const newOpaque = this.tables.opaque[newId] === 1;
    const oldEm = this.tables.emission[oldId]!;
    const newEm = this.tables.emission[newId]!;

    // block light
    if (newOpaque || oldEm > 0) this.removeLight(false, x, y, z);
    if (newEm > 0) {
      this.world.setBlockLight(x, y, z, newEm);
      this.mark(x, y, z);
      this.blockQ.push(x, y, z);
    } else if (!newOpaque && oldOpaque) {
      this.pushNeighbours(this.blockQ, x, y, z);
    }

    // sky light
    if (newOpaque && !oldOpaque) {
      this.removeLight(true, x, y, z);
    } else if (!newOpaque && oldOpaque) {
      this.pushNeighbours(this.skyQ, x, y, z);
    }

    // Settle what we can THIS frame, then let ChunkManager's per-frame budget finish the
    // tail. `process(Infinity)` was fine when the only light sources were placed one at a
    // time in the open, but a light-14 torch is on the order of 10^4 cell visits of BFS,
    // and hold-to-place puts one down every 0.2 s — which turned a click into a visible
    // hitch. The remaining queue is drained by the existing budgeted pass, so the result
    // is identical a frame or two later.
    this.process(EDIT_LIGHT_BUDGET);
  }

  private pushNeighbours(q: CellQueue, x: number, y: number, z: number): void {
    for (let d = 0; d < 6; d++) {
      const dir = DIRS[d]!;
      q.push(x + dir[0], y + dir[1], z + dir[2]);
    }
  }

  /** Darken a channel from a cell, re-queuing independent sources to refill the gap. */
  private removeLight(sky: boolean, sx: number, sy: number, sz: number): void {
    const get = sky ? (x: number, y: number, z: number) => this.world.getSkyLight(x, y, z) : (x: number, y: number, z: number) => this.world.getBlockLight(x, y, z);
    const set = sky ? (x: number, y: number, z: number, v: number) => this.world.setSkyLight(x, y, z, v) : (x: number, y: number, z: number, v: number) => this.world.setBlockLight(x, y, z, v);
    const addQ = sky ? this.skyQ : this.blockQ;

    const qx: number[] = [sx];
    const qy: number[] = [sy];
    const qz: number[] = [sz];
    const qv: number[] = [get(sx, sy, sz)];
    if (set(sx, sy, sz, 0)) this.mark(sx, sy, sz);

    let head = 0;
    while (head < qx.length) {
      const x = qx[head]!;
      const y = qy[head]!;
      const z = qz[head]!;
      const val = qv[head]!;
      head++;
      for (let d = 0; d < 6; d++) {
        const dir = DIRS[d]!;
        const nx = x + dir[0];
        const ny = y + dir[1];
        const nz = z + dir[2];
        const nL = get(nx, ny, nz);
        if (nL === 0) continue;
        const downKept = sky && d === DOWN && val === MAX_LIGHT && nL === MAX_LIGHT;
        if (nL < val || downKept) {
          if (set(nx, ny, nz, 0)) this.mark(nx, ny, nz);
          qx.push(nx);
          qy.push(ny);
          qz.push(nz);
          qv.push(nL);
        } else {
          // brighter or equal neighbour — an independent source; refill from it
          addQ.push(nx, ny, nz);
        }
      }
    }
  }

  // ---------------- propagation ----------------

  /** Drain queued light up to `budget` cell visits per channel. */
  process(budget: number): void {
    this.propagate(true, budget);
    this.propagate(false, budget);
  }

  private propagate(sky: boolean, budget: number): void {
    const q = sky ? this.skyQ : this.blockQ;
    const get = sky ? (x: number, y: number, z: number) => this.world.getSkyLight(x, y, z) : (x: number, y: number, z: number) => this.world.getBlockLight(x, y, z);
    const set = sky ? (x: number, y: number, z: number, v: number) => this.world.setSkyLight(x, y, z, v) : (x: number, y: number, z: number, v: number) => this.world.setBlockLight(x, y, z, v);

    let work = 0;
    while (work < budget && q.pop(this.out)) {
      work++;
      const x = this.out[0]!;
      const y = this.out[1]!;
      const z = this.out[2]!;
      const L = get(x, y, z);
      if (L <= 1) continue;
      for (let d = 0; d < 6; d++) {
        const dir = DIRS[d]!;
        const nx = x + dir[0];
        const ny = y + dir[1];
        const nz = z + dir[2];
        if (this.isOpaque(nx, ny, nz)) continue;
        const child = sky && d === DOWN && L === MAX_LIGHT ? MAX_LIGHT : L - 1;
        if (child <= 0 || get(nx, ny, nz) >= child) continue;
        if (set(nx, ny, nz, child)) {
          this.mark(nx, ny, nz);
          q.push(nx, ny, nz);
        }
      }
    }
  }
}
