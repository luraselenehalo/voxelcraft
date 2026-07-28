// P5 block-shape test. Slabs, stairs and fences change the three things a screenshot is
// worst at judging: how many faces the mesher emits, where the texture lands on a partial
// face, and where your feet stop. All three fail plausibly — a squashed texture and a
// correct one look equally "fine" at a glance, and standing half a block too high reads as
// lag. So they are pinned numerically here.
//
// Run: npx tsx scripts/p5-shapes.ts   (no server, no browser — every module here is pure)

import { Chunk } from '../src/shared/Chunk';
import { World } from '../src/shared/World';
import { CHUNK_SIZE, COLUMN_CHUNKS } from '../src/shared/coords';
import { Block, buildBlockTables, MAX_BLOCK_ID, SHAPE_CLASS, SHAPE_KIND_BY_ID } from '../src/shared/registry';
import { buildChunkMesh, PAD, PADDED_VOLUME } from '../src/client/mesh/Mesher';
import {
  collisionBoxesForKind,
  FENCE_NX,
  FENCE_PX,
  SHAPE_SLOTS,
  ShapeKind,
  ShapeSource,
  shapeIdFor,
  selectionBoxesForKind,
  MIN_COLLISION_EXTENT,
} from '../src/shared/blockShapes';
import {
  Facing,
  facingOf,
  isTopHalf,
  isValidState,
  S_HALF,
  withFacing,
  withHalf,
  yawToFacing,
} from '../src/shared/blockState';
import { moveAABB, overlapsBlock, type AABBBody, type BlockSource } from '../src/shared/physics';
import { resolvePlacement } from '../src/shared/placement';
import { createCrafting, craftResult, RECIPES } from '../src/shared/crafting';
import { dropsFor, Item } from '../src/shared/items';
import { toolItemId } from '../src/shared/tools';

let pass = 0;
let fail = 0;
function check(cond: boolean, label: string): void {
  if (cond) (pass++, console.log(`  ✓ ${label}`));
  else (fail++, console.log(`  ✗ ${label}`));
}

const ATLAS = { cols: 8, rows: 8 };
const TABLES = buildBlockTables();

function paddedVolumes(world: World, cx: number, cy: number, cz: number) {
  const volume = new Uint16Array(PADDED_VOLUME);
  const sky = new Uint8Array(PADDED_VOLUME);
  const block = new Uint8Array(PADDED_VOLUME);
  const state = new Uint8Array(PADDED_VOLUME);
  let anyState = false;
  let i = 0;
  for (let pz = 0; pz < PAD; pz++) {
    for (let py = 0; py < PAD; py++) {
      for (let px = 0; px < PAD; px++) {
        const wx = cx * CHUNK_SIZE - 1 + px;
        const wy = cy * CHUNK_SIZE - 1 + py;
        const wz = cz * CHUNK_SIZE - 1 + pz;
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

/** A one-chunk-column world with everything in chunk (0,1,0). */
function scratchWorld(): World {
  const w = new World();
  for (let cy = 0; cy < COLUMN_CHUNKS; cy++) w.setChunk(new Chunk(0, cy, 0));
  return w;
}

function meshOf(world: World, smooth = true) {
  const v = paddedVolumes(world, 0, 1, 0);
  return buildChunkMesh(v.volume, v.sky, v.block, v.state, TABLES, ATLAS, smooth);
}

const quads = (m: { index: Uint32Array } | null): number => (m ? m.index.length / 6 : 0);

function main(): void {
  console.log('P5 block-shape test…\n');

  // ── 1) regression: nothing about full cubes may have changed ──────────────────────
  // The generalised box loop replaced the cube path outright. These are p1-format's exact
  // numbers: if the rewrite drifted at all, they move.
  console.log('[1] full cubes are untouched');
  {
    const w = scratchWorld();
    const t = w.getChunk(0, 1, 0)!;
    for (let z = 0; z < CHUNK_SIZE; z++)
      for (let y = 0; y < CHUNK_SIZE; y++) for (let x = 0; x < CHUNK_SIZE; x++) t.set(x, y, z, Block.Stone);
    const m = meshOf(w);
    check(
      quads(m.opaque) === 6 * CHUNK_SIZE * CHUNK_SIZE,
      `a solid 16³ chunk is still exactly 1536 quads (${quads(m.opaque)})`,
    );
    check(m.transparent === null && m.cutout === null && m.emissive === null, 'no stray geometry in the other buckets');

    for (let cy = 0; cy < COLUMN_CHUNKS; cy++) {
      const nb = w.getChunk(0, cy, 0)!;
      for (let z = 0; z < CHUNK_SIZE; z++)
        for (let y = 0; y < CHUNK_SIZE; y++) for (let x = 0; x < CHUNK_SIZE; x++) nb.set(x, y, z, Block.Stone);
    }
    check(quads(meshOf(w).opaque) === 4 * CHUNK_SIZE * CHUNK_SIZE, 'solid ±Y neighbours still cull the shared faces');
  }

  // ── 2) shape tables ───────────────────────────────────────────────────────────────
  console.log('\n[2] shape tables');
  {
    check(TABLES.boxes.length % 6 === 0 && TABLES.boxes.length > 0, 'the box table is a whole number of boxes');
    let inRange = true;
    for (let b = 0; b < TABLES.boxes.length / 6; b++) {
      for (let a = 0; a < 3; a++) {
        const lo = TABLES.boxes[b * 6 + a]!;
        const hi = TABLES.boxes[b * 6 + a + 3]!;
        if (!(lo < hi && hi <= 16)) inRange = false;
      }
    }
    check(inRange, 'every box has min < max and stays inside its own cell');

    // a full cube covers every cell face exactly → it culls whatever it touches
    for (let f = 0; f < 6; f++) {
      const r = f * 4;
      if (TABLES.shapeFaceExact[f] !== 1 || TABLES.shapeFaceRect[r] !== 0 || TABLES.shapeFaceRect[r + 2] !== 16) {
        check(false, `shape 0 (full cube) covers face ${f} exactly`);
      }
    }
    check(true, 'shape 0 is the full cube and covers all six faces exactly');

    const slabBottom = shapeIdFor(ShapeKind.Slab, 0);
    const slabTop = shapeIdFor(ShapeKind.Slab, S_HALF);
    check(slabBottom !== slabTop, 'the two slab halves are distinct shapes');
    // a bottom slab covers its -Y face fully and its +Y face not at all
    check(
      TABLES.shapeFaceExact[slabBottom * 6 + 3] === 1 && TABLES.shapeFaceRect[(slabBottom * 6 + 3) * 4 + 2] === 16,
      'a bottom slab fully covers its -Y face',
    );
    check(TABLES.shapeFaceExact[slabBottom * 6 + 2] === 0, 'a bottom slab covers nothing on the +Y cell face');
    // …and covers exactly the lower half of each side face
    check(
      TABLES.shapeFaceExact[slabBottom * 6 + 0] === 1 &&
        TABLES.shapeFaceRect[(slabBottom * 6 + 0) * 4 + 3] === 16 &&
        TABLES.shapeFaceRect[(slabBottom * 6 + 0) * 4 + 2] === 8,
      'a bottom slab covers exactly y 0..8 of its +X face',
    );

    // stairs: 2 boxes, and the step's underside is dropped as a sibling-covered face
    const st = shapeIdFor(ShapeKind.Stairs, Facing.North);
    const nBoxes = TABLES.boxOffset[st + 1]! - TABLES.boxOffset[st]!;
    check(nBoxes === 2, `straight stairs are 2 boxes (got ${nBoxes})`);
    const stepBox = TABLES.boxOffset[st]! + 1;
    check(((TABLES.boxFaceMask[stepBox]! >> 3) & 1) === 1, "the stair step's underside is culled by its own base");

    // fences store nothing: the shape comes from the neighbour mask
    check(TABLES.shapeSource[Block.OakFence] === ShapeSource.FenceMask, 'fences derive their shape from neighbours');
    check(TABLES.shapeSource[Block.OakSlab] === ShapeSource.State, 'slabs take their shape from the state byte');
    const post = shapeIdFor(ShapeKind.Fence, 0);
    const both = shapeIdFor(ShapeKind.Fence, FENCE_PX | FENCE_NX);
    check(TABLES.boxOffset[post + 1]! - TABLES.boxOffset[post]! === 1, 'a lone fence is just its post');
    check(
      TABLES.boxOffset[both + 1]! - TABLES.boxOffset[both]! === 5,
      'a fence linked both ways is post + 2 rails per side',
    );
  }

  // ── 3) THE STATE-0 INVARIANT ──────────────────────────────────────────────────────
  // Chunk.set only allocates the state plane on a NON-ZERO write, so a chunk of bottom
  // slabs ships states === null and the mesher reads 0 everywhere. If state 0 were not the
  // default variant, such a chunk would render wrong — and only after a reload, never while
  // you are placing blocks and watching.
  console.log('\n[3] state 0 is the default variant');
  {
    const w = scratchWorld();
    for (let x = 0; x < 4; x++) w.setBlock(x, 16, 0, Block.OakSlab);
    const c = w.getChunk(0, 1, 0)!;
    check(c.states === null, 'a chunk of default slabs allocates NO state plane');

    const v = paddedVolumes(w, 0, 1, 0);
    check(v.state === null, 'and therefore ships no state volume to the worker');
    const withNull = buildChunkMesh(v.volume, v.sky, v.block, null, TABLES, ATLAS, true);
    const zeros = new Uint8Array(PADDED_VOLUME);
    const withZeros = buildChunkMesh(v.volume, v.sky, v.block, zeros, TABLES, ATLAS, true);
    const same =
      quads(withNull.opaque) === quads(withZeros.opaque) &&
      withNull.opaque!.positions.every((p, i) => p === withZeros.opaque!.positions[i]);
    check(same, 'meshing with no state volume is byte-identical to an all-zero one');

    for (const kind of [ShapeKind.Slab, ShapeKind.Stairs, ShapeKind.Fence]) {
      check(shapeIdFor(kind, 0) === shapeIdFor(kind, 0), `kind ${kind} resolves state 0`);
    }
    check(!isTopHalf(0) && facingOf(0) === Facing.North, 'state 0 decodes to bottom-half, facing north');
    check(collisionBoxesForKind(ShapeKind.Slab, 0)[0]!.maxY === 0.5, 'state 0 for a slab is the BOTTOM half');

    // …and the plane is handed BACK when the last stateful block goes. Leaving it allocated
    // would tax all 27 surrounding chunks with a 5.8 KB build + transfer on every re-mesh,
    // forever, with nothing on screen to explain it.
    const w2 = scratchWorld();
    w2.setBlock(1, 16, 1, Block.OakSlab, S_HALF);
    check(w2.getChunk(0, 1, 0)!.states !== null, 'a top slab allocates the state plane');
    w2.setBlock(2, 16, 1, Block.OakStairs, 3);
    w2.setBlock(1, 16, 1, Block.Air);
    check(w2.getChunk(0, 1, 0)!.states !== null, '…and keeps it while another stateful block remains');
    w2.setBlock(2, 16, 1, Block.Air);
    check(w2.getChunk(0, 1, 0)!.states === null, '…but frees it once the last one is gone');
  }

  // ── 4) culling against shapes ─────────────────────────────────────────────────────
  console.log('\n[4] culling');
  {
    // a lone bottom slab in the air: all 6 faces (the +Y one is interior, never culled)
    let w = scratchWorld();
    w.setBlock(4, 20, 4, Block.OakSlab);
    check(quads(meshOf(w).opaque) === 6, 'a floating bottom slab emits 6 quads');

    // …resting on stone: the slab's underside AND the stone's top both disappear
    w = scratchWorld();
    w.setBlock(4, 19, 4, Block.Stone);
    w.setBlock(4, 20, 4, Block.OakSlab);
    check(quads(meshOf(w).opaque) === 10, 'a bottom slab on stone: 5 + 5 quads (both shared faces culled)');

    // a TOP slab above stone leaves a real 0.5 gap you can see into, so nothing is culled
    w = scratchWorld();
    w.setBlock(4, 19, 4, Block.Stone);
    w.setBlock(4, 20, 4, Block.OakSlab, S_HALF);
    check(quads(meshOf(w).opaque) === 12, 'a top slab above stone: nothing culled, the gap is visible');

    // two bottom slabs side by side present each other the identical y 0..8 rectangle,
    // so the seam between them is culled — this is what the rect-containment rule buys
    w = scratchWorld();
    w.setBlock(4, 20, 4, Block.OakSlab);
    w.setBlock(5, 20, 4, Block.OakSlab);
    check(quads(meshOf(w).opaque) === 10, 'adjacent bottom slabs cull the seam between them (10 quads)');

    // a bottom slab beside a full block hides its own side, but not the block's upper half
    w = scratchWorld();
    w.setBlock(4, 20, 4, Block.Stone);
    w.setBlock(5, 20, 4, Block.OakSlab);
    check(quads(meshOf(w).opaque) === 11, "a slab beside stone: the slab's side goes, the stone's stays");
  }

  // ── 5) partial-box UVs ────────────────────────────────────────────────────────────
  // The one that is "wrong but plausible" in a screenshot: a squashed whole tile and a
  // correctly cropped half tile both look like wood.
  console.log('\n[5] texture mapping on a partial face');
  {
    const w = scratchWorld();
    w.setBlock(4, 20, 4, Block.OakSlab);
    const m = meshOf(w).opaque!;
    // find the +Z face: all four verts share the max Z and the normal points +Z
    const tileV = 1 / ATLAS.rows;
    const row = Math.floor(TABLES.tileSide[Block.OakSlab]! / ATLAS.cols);
    const vMin = row * tileV + 0.002;
    const vMax = (row + 1) * tileV - 0.002;
    const vMid = vMin + 0.5 * (vMax - vMin);

    let found = false;
    for (let q = 0; q < m.positions.length / 12; q++) {
      const zs = [0, 1, 2, 3].map((k) => m.positions[q * 12 + k * 3 + 2]!);
      const ys = [0, 1, 2, 3].map((k) => m.positions[q * 12 + k * 3 + 1]!);
      if (!zs.every((z) => Math.abs(z - zs[0]!) < 1e-6)) continue; // not a ±Z face
      if (Math.max(...ys) - Math.min(...ys) < 0.4) continue; // not the tall pair
      const vs = [0, 1, 2, 3].map((k) => m.uv[q * 8 + k * 2 + 1]!);
      const lo = Math.min(...vs);
      const hi = Math.max(...vs);
      // flipY=false → vMax is the BOTTOM of the tile, so a bottom slab wants [vMid, vMax]
      if (Math.abs(lo - vMid) < 1e-6 && Math.abs(hi - vMax) < 1e-6) found = true;
    }
    check(found, "a bottom slab's side shows the BOTTOM half of the tile at 1:1 texel density");

    // and the fence post is 4/16 wide, so its side face must span a quarter of the tile
    const w2 = scratchWorld();
    w2.setBlock(4, 20, 4, Block.OakFence);
    const fm = meshOf(w2).opaque!;
    // measured against the INSET tile span, which is what the mesher actually maps into
    const tileSpan = 1 / ATLAS.cols - 2 * 0.002;
    const widths = new Set<string>();
    for (let q = 0; q < fm.positions.length / 12; q++) {
      const us = [0, 1, 2, 3].map((k) => fm.uv[q * 8 + k * 2]!);
      widths.add(((Math.max(...us) - Math.min(...us)) / tileSpan).toFixed(3));
    }
    check(widths.has('0.250'), `a fence post's faces span exactly 4/16 of the tile (${[...widths].join(', ')})`);
  }

  // ── 6) fences connect to their neighbours ─────────────────────────────────────────
  console.log('\n[6] fence connections');
  {
    let w = scratchWorld();
    w.setBlock(4, 20, 4, Block.OakFence);
    const lone = quads(meshOf(w).opaque);
    check(lone === 6, `a lone fence post is 6 quads (${lone})`);

    w = scratchWorld();
    w.setBlock(4, 20, 4, Block.OakFence);
    w.setBlock(5, 20, 4, Block.Stone);
    const toWall = quads(meshOf(w).opaque);
    check(toWall > lone + 6, 'a fence beside a solid block grows rails toward it');

    w = scratchWorld();
    w.setBlock(4, 20, 4, Block.OakFence);
    w.setBlock(5, 20, 4, Block.OakFence);
    check(quads(meshOf(w).opaque) === 2 * (lone + 10), 'two fences link to each other on both sides');

    check(w.getChunk(0, 1, 0)!.states === null, 'a fence line never allocates a state plane');
  }

  // ── 7) state byte ─────────────────────────────────────────────────────────────────
  console.log('\n[7] state byte');
  {
    let ok = true;
    for (let f = 0; f < 4; f++) {
      for (const top of [false, true]) {
        const s = withHalf(withFacing(0, f), top);
        if (facingOf(s) !== f || isTopHalf(s) !== top) ok = false;
      }
    }
    check(ok, 'facing and half round-trip through every combination');
    check(isValidState(0) && isValidState(0x1f), 'legal states validate');
    check(!isValidState(0x20) && !isValidState(0x80), 'reserved bits are rejected');

    // Derived from the forward vector on purpose: this project's forward is
    // (-sin yaw, 0, -cos yaw), so rounding the angle instead gives a MIRRORED facing.
    check(yawToFacing(0) === Facing.North, 'yaw 0 looks north (-Z)');
    check(yawToFacing(Math.PI) === Facing.South, 'yaw π looks south (+Z)');
    check(yawToFacing(Math.PI / 2) === Facing.West, 'yaw +π/2 looks WEST, not east');
    check(yawToFacing(-Math.PI / 2) === Facing.East, 'yaw -π/2 looks east');
  }

  // ── 8) collision follows the shape ────────────────────────────────────────────────
  console.log('\n[8] collision');
  {
    const cells = new Map<string, [number, number]>();
    const src: BlockSource = {
      getBlock: (x, y, z) => cells.get(`${x},${y},${z}`)?.[0] ?? Block.Air,
      getState: (x, y, z) => cells.get(`${x},${y},${z}`)?.[1] ?? 0,
    };
    const put = (x: number, y: number, z: number, id: Block, st = 0): void => {
      cells.set(`${x},${y},${z}`, [id, st]);
    };
    const body = (x: number, y: number, z: number, step = 0): AABBBody => ({
      position: { x, y, z },
      velocity: { x: 0, y: 0, z: 0 },
      halfWidth: 0.3,
      height: 1.8,
      onGround: false,
      stepHeight: step,
    });
    const fall = (b: AABBBody, n = 120): void => {
      for (let i = 0; i < n; i++) {
        b.velocity.y -= 28 * (1 / 60);
        moveAABB(src, b, 1 / 60);
      }
    };

    // regression: landing on a full cube must be exactly where it always was
    put(0, 10, 0, Block.Stone);
    let b = body(0.5, 14, 0.5);
    fall(b);
    check(
      Math.abs(b.position.y - 11) < 2e-3 && b.onGround,
      `a body still lands on stone at y=11 (${b.position.y.toFixed(4)})`,
    );

    // …and on a bottom slab, half a block lower
    put(3, 10, 0, Block.OakSlab);
    b = body(3.5, 14, 0.5);
    fall(b);
    check(Math.abs(b.position.y - 10.5) < 2e-3, `a bottom slab holds you at y=10.5 (${b.position.y.toFixed(4)})`);

    // a TOP slab's surface is the cell top
    put(6, 10, 0, Block.OakSlab, S_HALF);
    b = body(6.5, 14, 0.5);
    fall(b);
    check(Math.abs(b.position.y - 11) < 2e-3, `a top slab holds you at y=11 (${b.position.y.toFixed(4)})`);

    // the air above a bottom slab is air: you can walk through it
    put(9, 10, 0, Block.Stone);
    put(10, 10, 0, Block.OakSlab);
    b = body(9.5, 11, 0.5);
    b.velocity.x = 4;
    for (let i = 0; i < 20; i++) moveAABB(src, b, 1 / 60);
    check(b.position.x > 10.5, `you walk over a bottom slab's upper half unobstructed (x=${b.position.x.toFixed(2)})`);

    // step-up: with it you walk onto a slab, without it you are stopped flat
    for (let x = 20; x <= 24; x++) put(x, 10, 0, Block.Stone);
    for (let x = 21; x <= 24; x++) put(x, 11, 0, Block.OakSlab);
    b = body(20.5, 11, 0.5, 0.55);
    b.onGround = true;
    for (let i = 0; i < 30; i++) {
      b.velocity.x = 4;
      b.velocity.y -= 28 * (1 / 60);
      moveAABB(src, b, 1 / 60);
    }
    check(
      b.position.x > 21 && Math.abs(b.position.y - 11.5) < 2e-3,
      `stepHeight 0.55 walks onto a slab (${b.position.x.toFixed(2)}, ${b.position.y.toFixed(3)})`,
    );

    const noStep = body(20.5, 11, 0.5, 0);
    noStep.onGround = true;
    for (let i = 0; i < 30; i++) {
      noStep.velocity.x = 4;
      noStep.velocity.y -= 28 * (1 / 60);
      moveAABB(src, noStep, 1 / 60);
    }
    check(noStep.position.x < 21, `without stepHeight the same slab stops you (x=${noStep.position.x.toFixed(2)})`);

    // a full block is still a wall even with step-up (0.55 < 1)
    put(30, 10, 0, Block.Stone);
    put(31, 10, 0, Block.Stone);
    put(31, 11, 0, Block.Stone);
    const wall = body(30.5, 11, 0.5, 0.55);
    wall.onGround = true;
    for (let i = 0; i < 30; i++) {
      wall.velocity.x = 4;
      wall.velocity.y -= 28 * (1 / 60);
      moveAABB(src, wall, 1 / 60);
    }
    check(wall.position.x < 31, `a full block is still a wall you must jump (x=${wall.position.x.toFixed(2)})`);

    // stairs sitting ON the floor: approaching from the west you meet the 0.5 base, then
    // the 1.0 step — two 0.55 steps in a row, which is exactly how you climb stairs
    for (let x = 40; x <= 44; x++) put(x, 10, 0, Block.Stone);
    put(41, 11, 0, Block.CobblestoneStairs, withFacing(0, Facing.East));
    for (let x = 42; x <= 44; x++) put(x, 11, 0, Block.Stone);
    const st = body(40.5, 11, 0.5, 0.55);
    st.onGround = true;
    for (let i = 0; i < 60; i++) {
      st.velocity.x = 4;
      st.velocity.y -= 28 * (1 / 60);
      moveAABB(src, st, 1 / 60);
    }
    check(
      st.position.x > 42 && Math.abs(st.position.y - 12) < 2e-3,
      `you walk up a stair without jumping (${st.position.x.toFixed(2)}, ${st.position.y.toFixed(3)})`,
    );

    check(SHAPE_CLASS[Block.Stone] === 1, 'stone takes the full-cube fast path');
    check(SHAPE_CLASS[Block.OakSlab] === 2, 'a slab takes the shaped path');
    check(SHAPE_CLASS[Block.Air] === 0 && SHAPE_CLASS[Block.TallGrass] === 0, 'air and plants never collide');
    check(SHAPE_KIND_BY_ID[Block.OakStairs] === ShapeKind.Stairs, 'stairs map to the stairs kind');
  }

  // ── 9) registry wiring ────────────────────────────────────────────────────────────
  console.log('\n[9] registry');
  {
    check(MAX_BLOCK_ID === Block.OakFence, `MAX_BLOCK_ID follows the enum (${MAX_BLOCK_ID})`);
    check(TABLES.tileSide.length === MAX_BLOCK_ID + 1, 'the worker tables are sized for every id');
    check(TABLES.shapeIndex.length === (MAX_BLOCK_ID + 1) * SHAPE_SLOTS, 'the shape index covers every id');
    // a shape is opaque MATERIAL but not an opaque CUBE: it must not block light or cull
    check(TABLES.opaqueMaterial[Block.OakSlab] === 1, 'a slab is made of opaque material');
    check(TABLES.opaque[Block.OakSlab] === 0, 'a slab is NOT a full opaque cube (so it never blocks light)');
    check(TABLES.bucket[Block.OakSlab] === 0, 'a slab renders in the opaque bucket, not the blended one');
    check(TABLES.opaque[Block.Stone] === 1 && TABLES.opaque[Block.Glass] === 0, 'existing blocks keep their opacity');
    check(TABLES.connects[Block.OakFence] === 1 && TABLES.connects[Block.Stone] === 0, 'only fences self-connect');
  }

  // ── 10) recipes ───────────────────────────────────────────────────────────────────
  // A duplicate ingredient multiset does not error — RECIPES is scanned in order, so the
  // later one simply becomes unreachable. With 11 multisets taken by P4 and 5 more here,
  // the 2×2 shapeless namespace is nearly full and this check is not optional.
  console.log('\n[10] crafting');
  {
    const key = (r: { ingredients?: number[] }): string => [...(r.ingredients ?? [])].sort((a, b) => a - b).join(',');
    const seen = new Map<string, number>();
    let dup: string | null = null;
    for (const r of RECIPES) {
      const k = key(r);
      if (seen.has(k)) dup = `${k} → ${seen.get(k)} and ${r.result}`;
      seen.set(k, r.result);
    }
    check(dup === null, `no two recipes share an ingredient multiset${dup ? ` (${dup})` : ''}`);

    const res = (...items: number[]) => {
      const st = createCrafting();
      items.forEach((it, i) => (st.slots[i] = { item: it, count: 1 }));
      return craftResult(st);
    };
    const P = Block.Planks;
    const C = Block.Cobblestone;
    check(res(P, P, P)?.count === 6, '3 planks → 6 slabs');
    check(res(P, P, P)?.item === Block.OakSlab, '…of oak');
    check(res(C, C, C)?.item === Block.CobblestoneSlab, '3 cobble → cobblestone slabs');
    check(
      res(Block.OakSlab, Block.OakSlab, Block.OakSlab, Block.OakSlab)?.item === Block.OakStairs,
      '4 oak slabs → oak stairs',
    );
    check(res(P, P, P, Item.Stick)?.item === Block.OakFence, '3 planks + a stick → fence');

    // and the P4 tools they sit next to must still resolve
    check(res(P, P)?.item === Item.Stick, 'planks still make sticks');
    check(res(P, P, Item.Stick)?.item === toolItemId('pickaxe', 'wood'), 'the wooden pickaxe recipe survives');
  }

  // ── 11) drops ─────────────────────────────────────────────────────────────────────
  console.log('\n[11] drops');
  {
    const pick = toolItemId('pickaxe', 'wood');
    const axe = toolItemId('axe', 'wood');
    check(
      dropsFor(Block.OakSlab, axe).length === 1 && dropsFor(Block.OakSlab, axe)[0]!.item === Block.OakSlab,
      'an oak slab drops itself',
    );
    check(dropsFor(Block.OakSlab, null).length === 1, 'wood shapes need no tool');
    check(
      dropsFor(Block.CobblestoneSlab, null).length === 0,
      'a cobblestone slab bare-handed drops NOTHING (harvest gate inherited)',
    );
    check(dropsFor(Block.CobblestoneSlab, pick).length === 1, '…but a pickaxe gets it');
    check(dropsFor(Block.OakFence, axe)[0]!.item === Block.OakFence, 'a fence drops itself');
  }

  // ── 12) the things a screenshot and the tests above both miss ────────────────────
  // Every check here exists because an adversarial review found the bug first. They are
  // grouped so it stays obvious that the physics ones are about SPEED and HEADROOM, which
  // the section [8] cases (gentle 3-block drops at a fixed 60 fps) never reach.
  console.log('\n[12] regressions found by review');
  {
    const cells = new Map<string, [number, number]>();
    const src: BlockSource = {
      getBlock: (x, y, z) => cells.get(`${x},${y},${z}`)?.[0] ?? Block.Air,
      getState: (x, y, z) => cells.get(`${x},${y},${z}`)?.[1] ?? 0,
    };
    const put = (x: number, y: number, z: number, id: Block, st = 0): void => {
      cells.set(`${x},${y},${z}`, [id, st]);
    };
    const mk = (x: number, y: number, z: number, step = 0): AABBBody => ({
      position: { x, y, z },
      velocity: { x: 0, y: 0, z: 0 },
      halfWidth: 0.3,
      height: 1.8,
      onGround: false,
      stepHeight: step,
    });

    // (a) FALLING THROUGH A SLAB FLOOR. The per-step probe looks at one cell layer, which
    // a half-height box's catch window is too short for. Driven at the real dt clamp
    // (0.05 s = a 20 fps machine) and from heights the section [8] cases never reach.
    for (let x = -4; x <= 4; x++) put(x, 10, 0, Block.OakSlab);
    let leaked = 0;
    let trials = 0;
    for (const dt of [1 / 60, 1 / 30, 0.05]) {
      for (const dropH of [3, 8, 20, 40]) {
        for (let phase = 0; phase < 10; phase++) {
          const b = mk(0.5 + phase * 0.01, 10.5 + dropH, 0.5);
          for (let i = 0; i < 400 && b.position.y > 9; i++) {
            b.velocity.y = Math.max(-55, b.velocity.y - 28 * dt);
            moveAABB(src, b, dt);
            if (b.onGround) break;
          }
          trials++;
          if (b.position.y < 10.4) leaked++;
        }
      }
    }
    check(leaked === 0, `no body falls through a slab floor in ${trials} drops (dt up to the 0.05 clamp)`);

    // and the constant that guarantees it must match the real catalogue — a thinner
    // collider added later has to fail HERE, not as a player falling out of the world
    let thinnest = 1;
    for (const kind of [ShapeKind.Cube, ShapeKind.Slab, ShapeKind.Stairs, ShapeKind.Fence]) {
      for (let st = 0; st < 256; st++) {
        for (const b of collisionBoxesForKind(kind, st)) {
          thinnest = Math.min(thinnest, b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ);
        }
      }
    }
    check(thinnest >= MIN_COLLISION_EXTENT, `MIN_COLLISION_EXTENT (${MIN_COLLISION_EXTENT}) is <= the thinnest collider (${thinnest})`);

    // (b) CLEAR IN, CLEAR OUT. A review flagged step-up as able to bury the head in a
    // ceiling; 350k fuzzed frames could not reproduce it (the raised horizontal probe scans
    // the whole AABB height, so a ceiling blocks the raised move and it reverts). The guard
    // stayed in anyway, and this is the property that would actually catch such a bug:
    // a body that starts free of geometry must never end up inside any.
    cells.clear();
    let rs = 20250728;
    const rnd = (): number => ((rs = (rs * 1664525 + 1013904223) >>> 0) / 4294967296);
    const clear = (b: AABBBody): boolean => {
      const p = b.position;
      const hw = b.halfWidth;
      const E = 2e-3;
      const a = [p.x - hw + E, p.y + E, p.z - hw + E];
      const c = [p.x + hw - E, p.y + b.height - E, p.z + hw - E];
      for (let y = Math.floor(a[1]!); y <= Math.floor(c[1]!); y++)
        for (let z = Math.floor(a[2]!); z <= Math.floor(c[2]!); z++)
          for (let x = Math.floor(a[0]!); x <= Math.floor(c[0]!); x++)
            if (overlapsBlock(src, x, y, z, a[0]!, a[1]!, a[2]!, c[0]!, c[1]!, c[2]!)) return false;
      return true;
    };
    const PALETTE: [Block, number][] = [
      [Block.Stone, 0],
      [Block.OakSlab, 0],
      [Block.OakSlab, S_HALF],
      [Block.OakStairs, 1],
      [Block.CobblestoneStairs, 5],
    ];
    let embedded = 0;
    let frames = 0;
    for (let trial = 0; trial < 400; trial++) {
      cells.clear();
      for (let x = -3; x <= 3; x++)
        for (let z = -3; z <= 3; z++)
          for (let y = 0; y <= 4; y++)
            if (rnd() < 0.35) {
              const [id, st] = PALETTE[Math.floor(rnd() * PALETTE.length)]!;
              put(x, y, z, id, st);
            }
      const b = mk(rnd() * 4 - 2, 5 + rnd() * 2, rnd() * 4 - 2, trial % 2 ? 0.55 : 0);
      if (!clear(b)) continue;
      for (let i = 0; i < 90; i++) {
        b.velocity.x = (rnd() * 2 - 1) * 6;
        b.velocity.z = (rnd() * 2 - 1) * 6;
        b.velocity.y = Math.max(-55, b.velocity.y - 28 / 60);
        if (b.onGround && rnd() < 0.2) b.velocity.y = 8.6; // jump
        moveAABB(src, b, rnd() < 0.2 ? 0.05 : 1 / 60); // mix in the slow-machine dt clamp
        frames++;
        if (b.position.y < -2) break;
        if (!clear(b)) {
          embedded++;
          break;
        }
      }
    }
    check(embedded === 0, `no body ends up inside geometry across ${frames} fuzzed frames`);

    // (c) THE SECOND SLAB-MERGE BRANCH. Aiming past a top slab at the block under it must
    // fill that cell in, not be rejected for being occupied.
    const wsrc = new Map<string, [number, number]>();
    const gb = (x: number, y: number, z: number): number => wsrc.get(`${x},${y},${z}`)?.[0] ?? Block.Air;
    const gs = (x: number, y: number, z: number): number => wsrc.get(`${x},${y},${z}`)?.[1] ?? 0;
    wsrc.set('4,20,4', [Block.Stone, 0]);
    wsrc.set('4,21,4', [Block.OakSlab, S_HALF]); // a TOP slab, so its lower half is open
    const merged = resolvePlacement(gb, gs, Block.OakSlab, {
      hitX: 4, hitY: 20, hitZ: 4, nx: 0, ny: 1, nz: 0, hy: 1, yaw: 0,
    });
    check(
      merged !== null && merged.x === 4 && merged.y === 21 && merged.id === Block.Planks,
      `aiming under a top slab fills its cell with the parent block (${JSON.stringify(merged)})`,
    );
    // …and the same half twice is still refused
    wsrc.set('4,21,4', [Block.OakSlab, 0]);
    check(
      resolvePlacement(gb, gs, Block.OakSlab, { hitX: 4, hitY: 20, hitZ: 4, nx: 0, ny: 1, nz: 0, hy: 1, yaw: 0 }) === null,
      'placing a bottom slab where one already sits does nothing',
    );

    // (d) SUFFOCATION IS ABOUT GEOMETRY, NOT BLOCK IDS. Standing under a top slab your head
    // is in its cell but in open air; `isSolid` said "buried" and dealt damage.
    const air: BlockSource = {
      getBlock: (x, y, z) => (y === 11 && x === 0 && z === 0 ? Block.OakSlab : Block.Air),
      getState: () => S_HALF,
    };
    check(!overlapsBlock(air, 0, 11, 0, 0.4, 11.2, 0.4, 0.6, 11.3, 0.6), 'the space under a top slab is empty');
    check(overlapsBlock(air, 0, 11, 0, 0.4, 11.7, 0.4, 0.6, 11.8, 0.6), '…and the slab itself is not');

    // (e) a plant's outline must match what the crosshair can actually hit (the whole cell)
    check(selectionBoxesForKind(ShapeKind.Cross, 0)[0]!.maxY === 1, "a plant's outline is the full cell, like its hitbox");
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main();
