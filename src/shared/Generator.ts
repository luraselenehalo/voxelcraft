import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';
import { Chunk } from './Chunk';
import { CHUNK_SIZE, COLUMN_CHUNKS, WORLD_HEIGHT, localIndex } from './coords';
import { Block } from './registry';
import { ARENA_TOP, arenaBlockAt } from './arena';

export const SEA_LEVEL = 46;
const SNOW_LEVEL = 88;
const BEACH_BAND = 2;
const TREE_DENSITY = 0.016;
const LEAF_RADIUS = 2;

/** Deterministic 32-bit PRNG so a given seed always rebuilds the same world. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Noise → terrain. Generates a whole COLUMN (8 stacked sub-chunks) at once so
 * vertical features (trees, water, mountains) never seam at sub-chunk borders.
 */
export class Generator {
  private readonly noise: NoiseFunction2D;
  /** when true, generateColumn produces the bounded co-op arena (M2) instead of terrain */
  private arena = false;

  constructor(readonly seed: number) {
    this.noise = createNoise2D(mulberry32(seed));
  }

  /** Switch between infinite terrain (single-player) and the fixed arena (co-op). */
  setArena(on: boolean): void {
    this.arena = on;
  }

  /** Fractal (fBm) sample in [-1, 1]. */
  private fbm(x: number, z: number, octaves: number, freq: number): number {
    let amp = 1;
    let f = freq;
    let sum = 0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * this.noise(x * f, z * f);
      norm += amp;
      amp *= 0.5;
      f *= 2;
    }
    return sum / norm;
  }

  /** Surface height (top solid block y) at a world column. */
  heightAt(wx: number, wz: number): number {
    const base = this.fbm(wx, wz, 4, 1 / 220);
    const detail = this.fbm(wx + 1000, wz - 1000, 4, 1 / 60) * 0.3;
    let mountain = this.fbm(wx - 500, wz + 500, 2, 1 / 380);
    mountain = mountain > 0 ? Math.pow(mountain, 1.6) : 0;
    const e = base * 0.7 + detail * 0.3;
    // +6 biases toward land so the world isn't mostly ocean
    const h = SEA_LEVEL + 6 + e * 18 + mountain * 42;
    return clamp(Math.round(h), 1, WORLD_HEIGHT - 1);
  }

  private hash2(x: number, z: number): number {
    let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(this.seed, 2147483647)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  /** Is there a tree rooted at this world column? */
  private treeAt(wx: number, wz: number): boolean {
    const h = this.heightAt(wx, wz);
    if (h <= SEA_LEVEL + 1 || h >= SNOW_LEVEL) return false;
    return this.hash2(wx, wz) < TREE_DENSITY;
  }

  /**
   * Generate the 8 sub-chunks of column (cx, cz). Returns them top-to-bottom by
   * index = cy (0 lowest). Empty (all-air) chunks are still returned so callers
   * can decide what to keep.
   */
  generateColumn(cx: number, cz: number): Chunk[] {
    if (this.arena) return this.generateArenaColumn(cx, cz);

    const chunks: Chunk[] = [];
    for (let cy = 0; cy < COLUMN_CHUNKS; cy++) chunks.push(new Chunk(cx, cy, cz));

    const baseX = cx * CHUNK_SIZE;
    const baseZ = cz * CHUNK_SIZE;

    const setBlock = (lx: number, wy: number, lz: number, id: Block): void => {
      if (wy < 0 || wy >= WORLD_HEIGHT) return;
      const cy = wy >> 4;
      const ly = wy & 15;
      chunks[cy]!.voxels[localIndex(lx, ly, lz)] = id;
    };
    const getBlock = (lx: number, wy: number, lz: number): number => {
      if (wy < 0 || wy >= WORLD_HEIGHT) return 0;
      return chunks[wy >> 4]!.voxels[localIndex(lx, wy & 15, lz)];
    };

    // 1) terrain columns + water
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = baseX + lx;
        const wz = baseZ + lz;
        const h = this.heightAt(wx, wz);
        const underwater = h < SEA_LEVEL;
        const beach = h <= SEA_LEVEL + BEACH_BAND;
        const snowy = h >= SNOW_LEVEL;

        for (let wy = 0; wy <= h; wy++) {
          let id: Block;
          if (wy === 0) {
            id = Block.Bedrock;
          } else if (wy <= h - 4) {
            id = Block.Stone;
          } else if (wy < h) {
            id = beach ? Block.Sand : Block.Dirt;
          } else {
            // surface
            if (underwater) id = Block.Sand;
            else if (beach) id = Block.Sand;
            else if (snowy) id = Block.Snow;
            else id = Block.Grass;
          }
          setBlock(lx, wy, lz, id);
        }

        // water fills up to sea level
        if (underwater) {
          for (let wy = h + 1; wy <= SEA_LEVEL; wy++) setBlock(lx, wy, lz, Block.Water);
        }
      }
    }

    // 2) trees — consider origins in neighbouring columns whose canopy reaches in
    for (let oz = baseZ - LEAF_RADIUS; oz < baseZ + CHUNK_SIZE + LEAF_RADIUS; oz++) {
      for (let ox = baseX - LEAF_RADIUS; ox < baseX + CHUNK_SIZE + LEAF_RADIUS; ox++) {
        if (!this.treeAt(ox, oz)) continue;
        const groundH = this.heightAt(ox, oz);
        const trunkH = 4 + Math.floor(this.hash2(ox + 7, oz - 7) * 3); // 4..6
        const base = groundH + 1;
        const topY = base + trunkH - 1;

        // canopy
        for (let dy = -1; dy <= 2; dy++) {
          const y = topY + dy;
          const r = dy <= 0 ? LEAF_RADIUS : 1;
          for (let dz = -r; dz <= r; dz++) {
            for (let dx = -r; dx <= r; dx++) {
              if (r === LEAF_RADIUS && Math.abs(dx) === r && Math.abs(dz) === r) continue; // round corners
              const wx = ox + dx;
              const wz = oz + dz;
              if (wx < baseX || wx >= baseX + CHUNK_SIZE) continue;
              if (wz < baseZ || wz >= baseZ + CHUNK_SIZE) continue;
              const lx = wx - baseX;
              const lz = wz - baseZ;
              if (getBlock(lx, y, lz) === Block.Air) setBlock(lx, y, lz, Block.Leaves);
            }
          }
        }

        // trunk (after leaves so it overwrites any leaf at its column)
        if (ox >= baseX && ox < baseX + CHUNK_SIZE && oz >= baseZ && oz < baseZ + CHUNK_SIZE) {
          const lx = ox - baseX;
          const lz = oz - baseZ;
          for (let wy = base; wy <= topY; wy++) setBlock(lx, wy, lz, Block.Log);
        }
      }
    }

    // 3) grass/flower decorations on grass surfaces
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = baseX + lx;
        const wz = baseZ + lz;
        const h = this.heightAt(wx, wz);
        if (h <= SEA_LEVEL || h >= SNOW_LEVEL) continue;
        if (getBlock(lx, h, lz) !== Block.Grass) continue;
        if (getBlock(lx, h + 1, lz) !== Block.Air) continue;
        const roll = this.hash2(wx + 2000, wz - 2000);
        if (roll < 0.1) setBlock(lx, h + 1, lz, Block.TallGrass);
        else if (roll < 0.12) setBlock(lx, h + 1, lz, Block.Poppy);
        else if (roll < 0.14) setBlock(lx, h + 1, lz, Block.Dandelion);
      }
    }

    // 4) finalise nonAir counts
    for (const c of chunks) {
      let count = 0;
      const v = c.voxels;
      for (let i = 0; i < v.length; i++) if (v[i] !== 0) count++;
      c.nonAir = count;
      c.dirty = true;
    }

    return chunks;
  }

  /** Build the 8 sub-chunks of a column from the deterministic arena geometry. */
  private generateArenaColumn(cx: number, cz: number): Chunk[] {
    const chunks: Chunk[] = [];
    for (let cy = 0; cy < COLUMN_CHUNKS; cy++) chunks.push(new Chunk(cx, cy, cz));

    const baseX = cx * CHUNK_SIZE;
    const baseZ = cz * CHUNK_SIZE;
    const maxY = Math.min(ARENA_TOP, WORLD_HEIGHT);

    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = baseX + lx;
        const wz = baseZ + lz;
        for (let wy = 0; wy < maxY; wy++) {
          const id = arenaBlockAt(wx, wy, wz);
          if (id !== Block.Air) chunks[wy >> 4]!.voxels[localIndex(lx, wy & 15, lz)] = id;
        }
      }
    }

    for (const c of chunks) {
      let count = 0;
      const v = c.voxels;
      for (let i = 0; i < v.length; i++) if (v[i] !== 0) count++;
      c.nonAir = count;
      c.dirty = true;
    }
    return chunks;
  }
}
