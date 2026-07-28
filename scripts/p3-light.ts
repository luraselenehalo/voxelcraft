// P3 light-rules test: what "dark enough for monsters" means, and the registry
// invariants that adding a block can silently break.
//
// The spawn rule is the contract between the baked lighting engine, the day/night cycle
// and (next pass) the hostile spawner. Getting the channel wrong is not a crash — it is a
// game where zombies spawn in a sunlit meadow at noon, or never spawn at all.
//
// Run: npx tsx scripts/p3-light.ts   (no server, no browser)

import { Block, BLOCKS, buildBlockTables, hardnessOf, HARDNESS, MAX_BLOCK_ID } from '../src/shared/registry';
import { dropsFor, Item, itemIdByName } from '../src/shared/items';
import { toolItemId } from '../src/shared/tools';
import {
  daylightFactor,
  effectiveLight,
  isDarkEnoughToSpawn,
  isNight,
  needsSupport,
  SAFE_LIGHT,
  type LightSource,
} from '../src/shared/lightRules';
import { Generator } from '../src/shared/Generator';
import { COLUMN_CHUNKS } from '../src/shared/coords';

let pass = 0;
let fail = 0;
function check(cond: boolean, label: string): void {
  if (cond) (pass++, console.log(`  ✓ ${label}`));
  else (fail++, console.log(`  ✗ ${label}`));
}

/** A world where every cell has the given light levels. */
const flatLight = (block: number, sky: number): LightSource => ({
  getBlockLight: () => block,
  getSkyLight: () => sky,
});

const NOON = 0.5;
const MIDNIGHT = 0.0;

function main(): void {
  console.log('P3 light-rules test…\n');

  // ── 1) the registry survived gaining a block ──
  console.log('[1] registry');
  check(BLOCKS[Block.Torch]?.name === 'Torch', 'the candle is now a torch');
  check(Block.Torch === 27, 'and kept block id 27, so saved worlds still load their light sources');
  check(BLOCKS[Block.Torch]?.light === 14, 'torch light is 14 (Minecraft)');
  check(hardnessOf(Block.Torch) === 0, 'torches break instantly');
  check(BLOCKS[Block.CoalOre]?.name === 'Coal Ore' && hardnessOf(Block.CoalOre) === 3, 'coal ore exists and is hard');
  // MAX_BLOCK_ID is computed — a hand-written value silently under-sizes the worker tables.
  // Derive the expectation the same way rather than naming today's last block, or this
  // assertion fails on every phase that adds one and stops meaning anything.
  const highest = Math.max(...Object.keys(BLOCKS).map(Number).filter(Number.isFinite));
  check(MAX_BLOCK_ID === highest, `MAX_BLOCK_ID tracks the highest block (${MAX_BLOCK_ID})`);
  const tables = buildBlockTables();
  check(tables.emission.length === MAX_BLOCK_ID + 1, 'the worker tables are sized for every block');
  check(tables.emission[Block.Torch] === 14, 'the torch emission reaches the mesher table');
  check(tables.opaque[Block.CoalOre] === 1, 'coal ore is opaque in the mesher table');
  check(
    Object.keys(HARDNESS).length === Object.keys(BLOCKS).length,
    'every block has a hardness entry (the Record type enforces it at compile time)',
  );

  // ── 2) torches are obtainable ──
  console.log('\n[2] obtaining torches');
  // P4 routes the torch supply through crafting: coal ore -> coal, coal + stick -> 4 torches
  const pick = toolItemId('pickaxe', 'wood');
  const coalDrop = dropsFor(Block.CoalOre, pick);
  check(coalDrop.length === 1 && coalDrop[0]!.item === Item.Coal, 'coal ore drops coal (with a pickaxe)');
  check(dropsFor(Block.CoalOre).length === 0, 'and nothing bare-handed — the harvest gate');
  check(dropsFor(Block.Torch)[0]?.item === Block.Torch, 'a mined torch drops itself');
  check(itemIdByName('torch') === Block.Torch, 'torches can be given by name');
  check(itemIdByName('coal ore') === Block.CoalOre, 'so can coal ore');

  // coal actually generates underground
  const gen = new Generator(4242);
  const column = gen.generateColumn(3, -7);
  check(column.length === COLUMN_CHUNKS, 'generated a column');
  let coal = 0;
  let stone = 0;
  for (const c of column) {
    for (const v of c.voxels) {
      if (v === Block.CoalOre) coal++;
      else if (v === Block.Stone) stone++;
    }
  }
  check(coal > 0, `coal ore generates in stone (${coal} cells in one column)`);
  // Rarity matters: a flat per-cell probability produced ~260 ore per column, i.e. over a
  // thousand torches from one 16x16 patch of world. Coal must be a rounding error in stone.
  const pct = (coal / (stone + coal)) * 100;
  check(pct < 1.2, `and is genuinely rare relative to stone (${pct.toFixed(2)}%)`);

  // VEINS, not speckles: most ore cells should touch another ore cell
  let touching = 0;
  const at = (x: number, y: number, z: number): number => {
    if (y < 0 || y >= COLUMN_CHUNKS * 16) return 0;
    return column[y >> 4]!.get(x, y & 15, z);
  };
  let sampled = 0;
  for (let y = 1; y < COLUMN_CHUNKS * 16 - 1; y++) {
    for (let z = 1; z < 15; z++) {
      for (let x = 1; x < 15; x++) {
        if (at(x, y, z) !== Block.CoalOre) continue;
        sampled++;
        const n =
          (at(x + 1, y, z) === Block.CoalOre ? 1 : 0) +
          (at(x - 1, y, z) === Block.CoalOre ? 1 : 0) +
          (at(x, y + 1, z) === Block.CoalOre ? 1 : 0) +
          (at(x, y - 1, z) === Block.CoalOre ? 1 : 0) +
          (at(x, y, z + 1) === Block.CoalOre ? 1 : 0) +
          (at(x, y, z - 1) === Block.CoalOre ? 1 : 0);
        if (n > 0) touching++;
      }
    }
  }
  const clustered = sampled > 0 ? touching / sampled : 0;
  check(clustered > 0.8, `ore forms veins, not speckles (${(clustered * 100).toFixed(0)}% of cells touch another)`);
  // determinism: the same seed and column must produce the same ore
  const again = new Generator(4242).generateColumn(3, -7);
  let same = true;
  for (let i = 0; i < column.length; i++) {
    const a = column[i]!.voxels;
    const b = again[i]!.voxels;
    for (let j = 0; j < a.length; j++) if (a[j] !== b[j]) same = false;
  }
  check(same, 'ore placement is deterministic for a seed');

  // ── 3) daylight factor ──
  console.log('\n[3] day/night');
  check(Math.abs(daylightFactor(NOON) - 1) < 1e-9, 'noon is full daylight');
  check(daylightFactor(MIDNIGHT) < 1e-9, 'midnight is none');
  check(daylightFactor(0.25) > 0.4 && daylightFactor(0.25) < 0.6, 'dawn is halfway');
  check(daylightFactor(2.5) === daylightFactor(0.5), 'the clock wraps');
  check(isNight(MIDNIGHT) && !isNight(NOON), 'isNight agrees');

  // ── 4) the spawn rule reads BOTH channels ──
  console.log('\n[4] spawn darkness rule');
  const openSky = flatLight(0, 15);
  check(!isDarkEnoughToSpawn(openSky, 0, 0, 0, NOON), 'a sunlit meadow at NOON is safe');
  check(isDarkEnoughToSpawn(openSky, 0, 0, 0, MIDNIGHT), 'the SAME meadow at MIDNIGHT is spawnable');
  check(effectiveLight(openSky, 0, 0, 0, NOON) === 15, 'noon sky light counts in full');
  check(effectiveLight(openSky, 0, 0, 0, MIDNIGHT) === 0, 'midnight sky light counts for nothing');

  const cave = flatLight(0, 0);
  check(isDarkEnoughToSpawn(cave, 0, 0, 0, NOON), 'a dark cave is spawnable even at noon');

  const torchlit = flatLight(14, 0);
  check(!isDarkEnoughToSpawn(torchlit, 0, 0, 0, MIDNIGHT), 'a torch-lit cave is safe at midnight');
  check(effectiveLight(torchlit, 0, 0, 0, NOON) === 14, 'block light is used when it beats the sky');

  // the exact threshold
  check(!isDarkEnoughToSpawn(flatLight(SAFE_LIGHT, 0), 0, 0, 0, MIDNIGHT), `light ${SAFE_LIGHT} is safe`);
  check(isDarkEnoughToSpawn(flatLight(SAFE_LIGHT - 1, 0), 0, 0, 0, MIDNIGHT), `light ${SAFE_LIGHT - 1} is not`);

  // the torch radius that makes this a real mechanic: 14 - distance >= 8 → 6 cells
  const torchAt0 = (d: number): LightSource => flatLight(Math.max(0, 14 - d), 0);
  check(!isDarkEnoughToSpawn(torchAt0(6), 0, 0, 0, MIDNIGHT), 'a torch protects 6 cells away');
  check(isDarkEnoughToSpawn(torchAt0(7), 0, 0, 0, MIDNIGHT), 'but not 7 — the safe radius is exactly 6');

  // ── 5) support ──
  console.log('\n[5] support rule');
  check(needsSupport(Block.Torch), 'torches need something underneath');
  check(needsSupport(Block.Poppy) && needsSupport(Block.TallGrass), 'so do plants');
  check(!needsSupport(Block.Stone) && !needsSupport(Block.Glowstone), 'solid blocks and glowstone do not');

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main();
