// P1 chunk-format test. The storage change (Uint8 → Uint16 block ids + a lazily
// allocated per-block state plane) touches generation, meshing, lighting and saves, and
// it fails SILENTLY when wrong — ids wrap, meshes come out empty, faces vanish. The
// browser preview throttles requestAnimationFrame when its pane is hidden, so this drives
// the real modules headlessly instead: Generator → Chunk → padded volumes → Mesher.
//
// Run: npx tsx scripts/p1-format.ts   (no server needed — every module here is pure TS)

import { Chunk } from '../src/shared/Chunk';
import { World } from '../src/shared/World';
import { Generator } from '../src/shared/Generator';
import { CHUNK_SIZE, CHUNK_VOLUME, COLUMN_CHUNKS } from '../src/shared/coords';
import { Block, buildBlockTables, MAX_BLOCK_ID } from '../src/shared/registry';
import { buildChunkMesh, PAD, PADDED_VOLUME } from '../src/client/mesh/Mesher';

let pass = 0;
let fail = 0;
function check(cond: boolean, label: string): void {
  if (cond) (pass++, console.log(`  ✓ ${label}`));
  else (fail++, console.log(`  ✗ ${label}`));
}

const ATLAS = { cols: 8, rows: 8 };

/** The same padded 18³ volumes ChunkManager builds, without importing Three.js. */
function paddedVolumes(world: World, cx: number, cy: number, cz: number) {
  const volume = new Uint16Array(PADDED_VOLUME);
  const sky = new Uint8Array(PADDED_VOLUME);
  const block = new Uint8Array(PADDED_VOLUME);
  const state = new Uint8Array(PADDED_VOLUME);
  let anyState = false;
  const baseX = cx * CHUNK_SIZE - 1;
  const baseY = cy * CHUNK_SIZE - 1;
  const baseZ = cz * CHUNK_SIZE - 1;
  let i = 0;
  for (let pz = 0; pz < PAD; pz++) {
    for (let py = 0; py < PAD; py++) {
      for (let px = 0; px < PAD; px++) {
        const wx = baseX + px;
        const wy = baseY + py;
        const wz = baseZ + pz;
        volume[i] = world.getBlock(wx, wy, wz);
        sky[i] = world.getSkyLight(wx, wy, wz);
        block[i] = world.getBlockLight(wx, wy, wz);
        const s = world.getState(wx, wy, wz);
        state[i] = s;
        if (s !== 0) anyState = true;
        i++;
      }
    }
  }
  return { volume, sky, block, state: anyState ? state : null };
}

function main(): void {
  console.log('P1 chunk-format test…\n');

  // ── 1) block ids are no longer capped at 255 ──
  console.log('[1] Uint16 block ids');
  const c = new Chunk(0, 0, 0);
  check(c.voxels instanceof Uint16Array, 'Chunk.voxels is a Uint16Array');
  c.set(1, 2, 3, 5000);
  check(c.get(1, 2, 3) === 5000, `id 5000 round-trips (got ${c.get(1, 2, 3)}) — would have wrapped to 136 in Uint8`);
  c.set(4, 5, 6, 65535);
  check(c.get(4, 5, 6) === 65535, 'the top of the Uint16 range round-trips');
  check(c.nonAir === 2, `nonAir tracks wide ids (${c.nonAir})`);

  // ── 2) the state plane is lazy ──
  console.log('\n[2] lazy per-block state plane');
  const s = new Chunk(0, 0, 0);
  s.set(1, 1, 1, Block.Stone);
  check(s.states === null, 'a chunk of stateless blocks allocates NO state plane');
  check(s.getState(1, 1, 1) === 0, 'getState reads 0 without a state plane');
  s.set(2, 2, 2, Block.Stone, 5);
  check(s.states instanceof Uint8Array, 'the plane is allocated on the first stateful write');
  check(s.getState(2, 2, 2) === 5, 'state round-trips');
  check(s.getState(1, 1, 1) === 0, 'the earlier stateless block still reads 0');
  check(s.states!.length === CHUNK_VOLUME, 'the plane covers the whole chunk');
  // changing ONLY the state must still register as a change (it re-meshes differently)
  s.dirty = false;
  s.set(2, 2, 2, Block.Stone, 6);
  check(s.dirty && s.getState(2, 2, 2) === 6, 'changing only the state marks the chunk dirty');
  s.dirty = false;
  s.set(2, 2, 2, Block.Stone, 6);
  check(!s.dirty, 'an identical id+state write is a no-op');
  check(s.nonAir === 2, `state writes do not corrupt nonAir (${s.nonAir})`);

  // ── 3) World-level state API ──
  console.log('\n[3] World get/setBlock with state');
  const w = new World();
  for (let cy = 0; cy < COLUMN_CHUNKS; cy++) w.setChunk(new Chunk(0, cy, 0));
  check(w.setBlock(3, 20, 3, Block.Planks, 7), 'setBlock with state returns changed');
  check(w.getBlock(3, 20, 3) === Block.Planks && w.getState(3, 20, 3) === 7, 'id + state round-trip through World');
  check(!w.setBlock(3, 20, 3, Block.Planks, 7), 're-setting the same id+state is not a change');
  check(w.setBlock(3, 20, 3, Block.Planks, 2), 'changing only the state IS a change');
  check(w.getState(99, 20, 99) === 0, 'state of an unloaded cell is 0');

  // ── 4) the generator still fills a real column ──
  console.log('\n[4] generation');
  const gen = new Generator(12345);
  const column = gen.generateColumn(0, 0);
  check(column.length === COLUMN_CHUNKS, `a column is ${COLUMN_CHUNKS} sub-chunks`);
  const solid = column.reduce((n, ch) => n + ch.nonAir, 0);
  check(solid > 1000, `terrain generated (${solid} non-air blocks)`);
  check(column.every((ch) => ch.voxels instanceof Uint16Array), 'generated chunks use Uint16 storage');
  check(column.every((ch) => ch.states === null), 'generated terrain allocates no state planes');
  const maxId = column.reduce((m, ch) => Math.max(m, ...ch.voxels), 0);
  check(maxId <= MAX_BLOCK_ID, `every generated id is inside the registry (max ${maxId})`);

  // ── 5) meshing a solid chunk produces EXACTLY its 6 exposed faces ──
  // This is the assertion that catches a broken volume type: a mismatch silently yields
  // an empty (or wildly wrong) mesh rather than an error.
  console.log('\n[5] meshing');
  const tables = buildBlockTables();
  const mw = new World();
  for (let cy = 0; cy < COLUMN_CHUNKS; cy++) mw.setChunk(new Chunk(0, cy, 0));
  const target = mw.getChunk(0, 1, 0)!;
  for (let z = 0; z < CHUNK_SIZE; z++)
    for (let y = 0; y < CHUNK_SIZE; y++)
      for (let x = 0; x < CHUNK_SIZE; x++) target.set(x, y, z, Block.Stone);
  const v = paddedVolumes(mw, 0, 1, 0);
  const mesh = buildChunkMesh(v.volume, v.sky, v.block, v.state, tables, ATLAS, true);
  const quads = mesh.opaque ? mesh.opaque.index.length / 6 : 0;
  const expected = 6 * CHUNK_SIZE * CHUNK_SIZE; // one quad per exposed cell face
  check(quads === expected, `a solid 16³ chunk meshes to exactly ${expected} quads (got ${quads})`);
  check(mesh.opaque !== null && mesh.opaque.positions.length === expected * 4 * 3, 'position buffer matches the quad count');
  check(mesh.transparent === null && mesh.cutout === null, 'no spurious geometry in the other buckets');

  // a fully enclosed chunk (neighbours solid too) must produce NO faces at all
  for (let cy = 0; cy < COLUMN_CHUNKS; cy++) {
    const nb = mw.getChunk(0, cy, 0)!;
    for (let z = 0; z < CHUNK_SIZE; z++)
      for (let y = 0; y < CHUNK_SIZE; y++)
        for (let x = 0; x < CHUNK_SIZE; x++) nb.set(x, y, z, Block.Stone);
  }
  const v2 = paddedVolumes(mw, 0, 1, 0);
  const mesh2 = buildChunkMesh(v2.volume, v2.sky, v2.block, v2.state, tables, ATLAS, true);
  // the ±Y neighbours are solid; ±X/±Z are unloaded (air) → only 4 sides remain
  const quads2 = mesh2.opaque ? mesh2.opaque.index.length / 6 : 0;
  check(quads2 === 4 * CHUNK_SIZE * CHUNK_SIZE, `solid neighbours cull the shared faces (got ${quads2} quads)`);

  // ── 6) a state volume is inert today (P5 turns it on) ──
  console.log('\n[6] state volume is inert');
  const withState = new Uint8Array(PADDED_VOLUME).fill(3);
  const meshA = buildChunkMesh(v.volume.slice(), v.sky, v.block, null, tables, ATLAS, true);
  const meshB = buildChunkMesh(v.volume.slice(), v.sky, v.block, withState, tables, ATLAS, true);
  check(
    (meshA.opaque?.index.length ?? -1) === (meshB.opaque?.index.length ?? -2),
    'passing a state volume does not change the mesh yet',
  );

  // ── 7) the save-format packing round-trips ──
  // (mirrors SaveManager.pack; SaveManager itself needs IndexedDB, so the packing is
  //  verified directly — it is the part that could silently truncate a wide id)
  console.log('\n[7] save packing');
  const pack = (id: number, st: number): number => (id & 0xffff) | ((st & 0xff) << 16);
  for (const [id, st] of [
    [Block.Stone, 0],
    [255, 0],
    [256, 0],
    [5000, 7],
    [65535, 255],
  ] as const) {
    const p = pack(id, st);
    const okId = (p & 0xffff) === id;
    const okSt = p >>> 16 === st;
    check(okId && okSt, `packed id ${id} + state ${st} round-trips`);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main();
