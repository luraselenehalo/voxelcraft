import * as THREE from 'three';
import { World } from './World';
import { Generator } from './Generator';
import { Chunk } from './Chunk';
import {
  CHUNK_SIZE,
  COLUMN_CHUNKS,
  chunkKey,
  columnKey,
  worldToChunk,
  type ChunkKey,
} from './coords';
import { MesherPool } from '../mesh/MesherPool';
import { PADDED_VOLUME, PAD, type ChunkMeshResult, type MeshArrays } from '../mesh/Mesher';
import type { AtlasResult } from '../mesh/TextureAtlas';
import type { SaveManager } from '../persistence/SaveManager';
import type { BlockTables } from '../blocks/registry';
import { createTerrainUniforms, patchTerrainMaterial, type TerrainUniforms } from './terrainLight';
import { Lighting } from './Lighting';

const MAX_COLUMNS_PER_FRAME = 2;
const MAX_MESH_BUILDS_PER_FRAME = 4;
/** baked-light cell visits processed per frame (spread propagation over frames) */
const LIGHT_BUDGET = 9000;
// Per-frame time budgets (ms). Column generation + meshing are the main hitch
// sources; capping by wall-clock adapts to the machine — slower CPUs simply
// stream fewer chunks per frame instead of stuttering.
const GEN_BUDGET_MS = 4;
const FRAME_BUDGET_MS = 9;

interface ChunkMeshes {
  opaque?: THREE.Mesh;
  transparent?: THREE.Mesh;
  cutout?: THREE.Mesh;
  emissive?: THREE.Mesh;
}

/**
 * Streams chunk columns in/out around the player and keeps their meshes in sync.
 * Generation is column-based; meshing is delegated to the worker pool.
 */
export class ChunkManager {
  readonly opaqueMaterial: THREE.MeshBasicMaterial;
  readonly transparentMaterial: THREE.MeshBasicMaterial;
  readonly cutoutMaterial: THREE.MeshBasicMaterial;
  readonly emissiveMaterial: THREE.MeshBasicMaterial;
  /** day/night sky colour + block-light colour, shared by the terrain shaders */
  readonly terrainUniforms: TerrainUniforms = createTerrainUniforms();
  /** baked sky/block light flood-fill engine */
  readonly lighting: Lighting;

  private readonly meshes = new Map<ChunkKey, ChunkMeshes>();
  private readonly loadedColumns = new Set<string>();
  private readonly dirty = new Set<ChunkKey>();
  private readonly inFlight = new Set<ChunkKey>();

  private renderDistance = 6;
  /** Fancy = smooth lighting + AO; Fast = flat per-face. Re-meshes all on change. */
  private smoothLighting = true;
  /** co-op arena half-size (blocks). null = infinite streaming (single-player). */
  private arenaHalf: number | null = null;

  constructor(
    readonly world: World,
    readonly generator: Generator,
    private readonly pool: MesherPool,
    private readonly scene: THREE.Scene,
    atlas: AtlasResult,
    private readonly save: SaveManager,
    tables: BlockTables,
  ) {
    this.lighting = new Lighting(world, tables);
    this.opaqueMaterial = new THREE.MeshBasicMaterial({ map: atlas.texture, vertexColors: true });
    this.transparentMaterial = new THREE.MeshBasicMaterial({
      map: atlas.texture,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    // plants: alpha-tested cutout (writes depth, no blending sort issues)
    this.cutoutMaterial = new THREE.MeshBasicMaterial({
      map: atlas.texture,
      vertexColors: true,
      transparent: true,
      alphaTest: 0.5,
      depthWrite: true,
      side: THREE.DoubleSide,
    });
    // light sources: alpha-tested AND never dimmed by the day/night tint
    this.emissiveMaterial = new THREE.MeshBasicMaterial({
      map: atlas.texture,
      vertexColors: true,
      transparent: true,
      alphaTest: 0.5,
      depthWrite: true,
      side: THREE.DoubleSide,
    });

    // day/night tint + candle light handled in-shader (not via material.color)
    patchTerrainMaterial(this.opaqueMaterial, this.terrainUniforms);
    patchTerrainMaterial(this.transparentMaterial, this.terrainUniforms);
    patchTerrainMaterial(this.cutoutMaterial, this.terrainUniforms);
  }

  get loadedChunkCount(): number {
    return this.world.chunks.size;
  }

  get meshCount(): number {
    return this.meshes.size;
  }

  getRenderDistance(): number {
    return this.renderDistance;
  }

  isColumnLoaded(cx: number, cz: number): boolean {
    return this.loadedColumns.has(columnKey(cx, cz));
  }

  setRenderDistance(d: number): void {
    this.renderDistance = Math.max(2, Math.min(16, d));
  }

  /** Toggle smooth (Fancy) vs flat (Fast) lighting; re-meshes every loaded chunk. */
  setSmoothLighting(smooth: boolean): void {
    if (this.smoothLighting === smooth) return;
    this.smoothLighting = smooth;
    for (const key of this.meshes.keys()) this.dirty.add(key);
  }

  /** Switch to the fixed co-op arena (no streaming) or back to infinite (null). */
  setArena(half: number | null): void {
    this.arenaHalf = half;
  }

  /** Tear down all loaded chunks/meshes/light — used when switching world (SP ↔ co-op). */
  reset(): void {
    for (const key of [...this.meshes.keys()]) this.disposeMeshes(key);
    this.meshes.clear();
    this.loadedColumns.clear();
    this.dirty.clear();
    this.inFlight.clear();
    this.world.clear();
    this.lighting.clear();
  }

  /** Synchronously generate every column of the arena so collision is ready at once. */
  ensureArenaLoaded(): void {
    if (this.arenaHalf === null) return;
    const cMin = Math.floor(-this.arenaHalf / CHUNK_SIZE);
    const cMax = Math.floor((this.arenaHalf - 1) / CHUNK_SIZE);
    for (let cz = cMin; cz <= cMax; cz++) {
      for (let cx = cMin; cx <= cMax; cx++) this.ensureColumnNow(cx, cz);
    }
  }

  /** Drain a large chunk of light propagation up-front (used after spawn pre-gen). */
  settleInitialLight(): void {
    this.lighting.process(400_000);
    for (const k of this.lighting.takeTouched()) this.dirty.add(k);
  }

  /** Recompute baked light after a block edit (call after World.setBlock). */
  notifyEdit(x: number, y: number, z: number, oldId: number, newId: number): void {
    this.lighting.onBlockChanged(x, y, z, oldId, newId);
    for (const k of this.lighting.takeTouched()) this.dirty.add(k);
  }

  /** Synchronously generate one column (used to prepare the spawn area). */
  ensureColumnNow(cx: number, cz: number): void {
    if (this.loadedColumns.has(columnKey(cx, cz))) return;
    this.generateColumn(cx, cz);
  }

  /** Mark the chunks touched by a world edit for re-meshing. */
  markDirty(keys: ChunkKey[]): void {
    for (const k of keys) this.dirty.add(k);
  }

  update(playerPos: THREE.Vector3): void {
    const frameStart = performance.now();
    const pcx = worldToChunk(playerPos.x);
    const pcz = worldToChunk(playerPos.z);
    this.streamColumns(pcx, pcz, frameStart);
    // advance baked light, then re-mesh whatever it touched this frame
    this.lighting.process(LIGHT_BUDGET);
    for (const k of this.lighting.takeTouched()) this.dirty.add(k);
    this.processDirty(pcx, pcz, frameStart);
  }

  // ---- column streaming ----

  private streamColumns(pcx: number, pcz: number, frameStart: number): void {
    if (this.arenaHalf !== null) return; // arena is fully pre-loaded; never stream/unload
    const R = this.renderDistance;
    const R2 = R * R;

    // load nearest missing columns first
    const missing: { cx: number; cz: number; d: number }[] = [];
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        const d = dx * dx + dz * dz;
        if (d > R2) continue;
        const cx = pcx + dx;
        const cz = pcz + dz;
        if (!this.loadedColumns.has(columnKey(cx, cz))) missing.push({ cx, cz, d });
      }
    }
    missing.sort((a, b) => a.d - b.d);
    // generate nearest-first, but stop early once we've spent the gen budget so a
    // burst of new columns never causes one big hitch (always do at least one)
    const limit = Math.min(MAX_COLUMNS_PER_FRAME, missing.length);
    for (let i = 0; i < limit; i++) {
      if (i > 0 && performance.now() - frameStart > GEN_BUDGET_MS) break;
      this.generateColumn(missing[i]!.cx, missing[i]!.cz);
    }

    // unload far columns (with hysteresis margin)
    const unloadR = R + 1;
    const unloadR2 = unloadR * unloadR;
    for (const key of this.loadedColumns) {
      const [cx, cz] = key.split(',').map(Number) as [number, number];
      const dx = cx - pcx;
      const dz = cz - pcz;
      if (dx * dx + dz * dz > unloadR2) this.unloadColumn(cx, cz);
    }
  }

  private generateColumn(cx: number, cz: number): void {
    const chunks = this.generator.generateColumn(cx, cz);
    for (const chunk of chunks) {
      this.save.applyEdits(chunk);
      this.world.setChunk(chunk);
      if (!chunk.isEmpty()) this.dirty.add(chunkKey(chunk.cx, chunk.cy, chunk.cz));
    }
    this.loadedColumns.add(columnKey(cx, cz));

    // seed baked sky/block light for the new column (propagation runs in update())
    this.lighting.seedColumn(cx, cz);

    // neighbouring columns must re-cull their shared border faces
    for (const [ncx, ncz] of [
      [cx - 1, cz],
      [cx + 1, cz],
      [cx, cz - 1],
      [cx, cz + 1],
    ] as const) {
      if (!this.loadedColumns.has(columnKey(ncx, ncz))) continue;
      for (let cy = 0; cy < COLUMN_CHUNKS; cy++) {
        const c = this.world.getChunk(ncx, cy, ncz);
        if (c && !c.isEmpty()) this.dirty.add(chunkKey(ncx, cy, ncz));
      }
    }
  }

  private unloadColumn(cx: number, cz: number): void {
    for (let cy = 0; cy < COLUMN_CHUNKS; cy++) {
      const key = chunkKey(cx, cy, cz);
      this.disposeMeshes(key);
      this.dirty.delete(key);
      this.world.removeChunk(cx, cy, cz);
    }
    this.loadedColumns.delete(columnKey(cx, cz));
  }

  // ---- meshing ----

  private processDirty(pcx: number, pcz: number, frameStart: number): void {
    if (this.dirty.size === 0) return;

    const candidates: { key: ChunkKey; d: number }[] = [];
    for (const key of this.dirty) {
      const parts = key.split(',');
      const cx = Number(parts[0]);
      const cz = Number(parts[2]);
      const dx = cx - pcx;
      const dz = cz - pcz;
      candidates.push({ key, d: dx * dx + dz * dz });
    }
    candidates.sort((a, b) => a.d - b.d);

    let builds = 0;
    for (const { key } of candidates) {
      if (builds >= MAX_MESH_BUILDS_PER_FRAME) break;
      // also stop once the frame's time budget is gone (remaining stay dirty)
      if (builds > 0 && performance.now() - frameStart > FRAME_BUDGET_MS) break;
      if (this.inFlight.has(key)) continue;

      const parts = key.split(',').map(Number) as [number, number, number];
      const [cx, cy, cz] = parts;
      const chunk = this.world.getChunk(cx, cy, cz);
      this.dirty.delete(key);
      if (!chunk) continue;
      if (chunk.isEmpty()) {
        this.disposeMeshes(key);
        continue;
      }

      this.submitMesh(chunk);
      builds++;
    }
  }

  private submitMesh(chunk: Chunk): void {
    const key = chunkKey(chunk.cx, chunk.cy, chunk.cz);
    const { volume, sky, block, state } = this.buildPaddedVolumes(chunk);
    this.inFlight.add(key);
    chunk.dirty = false;
    this.pool.mesh(
      chunk.cx,
      chunk.cy,
      chunk.cz,
      volume,
      sky,
      block,
      state,
      this.smoothLighting,
      (result) => this.onMeshResult(chunk.cx, chunk.cy, chunk.cz, result),
    );
  }

  /** Does any chunk overlapping this one's padded region carry per-block state?
   *  27 map lookups, vs 5832 extra world reads if we sampled state unconditionally. */
  private needsStateVolume(chunk: Chunk): boolean {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (this.world.getChunk(chunk.cx + dx, chunk.cy + dy, chunk.cz + dz)?.states) return true;
        }
      }
    }
    return false;
  }

  /** Fill 18³ block + sky-light + block-light volumes (chunk + 1-block neighbour skirt).
   *  The state volume is built only when something in range is actually stateful, so
   *  stateless terrain (i.e. everything today) allocates and transfers nothing extra. */
  private buildPaddedVolumes(chunk: Chunk): {
    volume: Uint16Array;
    sky: Uint8Array;
    block: Uint8Array;
    state: Uint8Array | null;
  } {
    const volume = new Uint16Array(PADDED_VOLUME);
    const sky = new Uint8Array(PADDED_VOLUME);
    const block = new Uint8Array(PADDED_VOLUME);
    const state = this.needsStateVolume(chunk) ? new Uint8Array(PADDED_VOLUME) : null;
    const baseX = chunk.cx * CHUNK_SIZE - 1;
    const baseY = chunk.cy * CHUNK_SIZE - 1;
    const baseZ = chunk.cz * CHUNK_SIZE - 1;
    let i = 0;
    for (let pz = 0; pz < PAD; pz++) {
      const wz = baseZ + pz;
      for (let py = 0; py < PAD; py++) {
        const wy = baseY + py;
        for (let px = 0; px < PAD; px++) {
          const wx = baseX + px;
          volume[i] = this.world.getBlock(wx, wy, wz);
          sky[i] = this.world.getSkyLight(wx, wy, wz);
          block[i] = this.world.getBlockLight(wx, wy, wz);
          if (state) state[i] = this.world.getState(wx, wy, wz);
          i++;
        }
      }
    }
    return { volume, sky, block, state };
  }

  private onMeshResult(cx: number, cy: number, cz: number, result: ChunkMeshResult): void {
    const key = chunkKey(cx, cy, cz);
    this.inFlight.delete(key);
    // chunk may have been unloaded while meshing
    if (!this.world.hasChunk(cx, cy, cz)) return;

    let entry = this.meshes.get(key);
    if (!entry) {
      entry = {};
      this.meshes.set(key, entry);
    }

    const origin = new THREE.Vector3(cx * CHUNK_SIZE, cy * CHUNK_SIZE, cz * CHUNK_SIZE);
    entry.opaque = this.updateMesh(entry.opaque, result.opaque, this.opaqueMaterial, origin);
    entry.transparent = this.updateMesh(entry.transparent, result.transparent, this.transparentMaterial, origin);
    entry.cutout = this.updateMesh(entry.cutout, result.cutout, this.cutoutMaterial, origin);
    entry.emissive = this.updateMesh(entry.emissive, result.emissive, this.emissiveMaterial, origin);
    // opaque terrain casts the sun shadow (Fancy mode); cutout plants cast too
    if (entry.opaque) entry.opaque.castShadow = true;
    if (entry.cutout) entry.cutout.castShadow = true;

    if (!entry.opaque && !entry.transparent && !entry.cutout && !entry.emissive) this.meshes.delete(key);
  }

  private updateMesh(
    existing: THREE.Mesh | undefined,
    arrays: MeshArrays | null,
    material: THREE.Material,
    origin: THREE.Vector3,
  ): THREE.Mesh | undefined {
    if (!arrays) {
      if (existing) {
        this.scene.remove(existing);
        existing.geometry.dispose();
      }
      return undefined;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(arrays.positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(arrays.uv, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(arrays.color, 3));
    geo.setIndex(new THREE.BufferAttribute(arrays.index, 1));
    geo.computeBoundingSphere();

    if (existing) {
      existing.geometry.dispose();
      existing.geometry = geo;
      return existing;
    }
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.copy(origin);
    this.scene.add(mesh);
    return mesh;
  }

  private disposeMeshes(key: ChunkKey): void {
    const entry = this.meshes.get(key);
    if (!entry) return;
    if (entry.opaque) {
      this.scene.remove(entry.opaque);
      entry.opaque.geometry.dispose();
    }
    if (entry.transparent) {
      this.scene.remove(entry.transparent);
      entry.transparent.geometry.dispose();
    }
    if (entry.cutout) {
      this.scene.remove(entry.cutout);
      entry.cutout.geometry.dispose();
    }
    if (entry.emissive) {
      this.scene.remove(entry.emissive);
      entry.emissive.geometry.dispose();
    }
    this.meshes.delete(key);
  }
}
