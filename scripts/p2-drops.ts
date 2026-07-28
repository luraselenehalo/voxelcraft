// P2 ground-item test. The drop simulation is pure (no Three.js), so the parts that can
// silently duplicate or destroy items — the partial-pickup path, merging, the eviction at
// the cap — are checked here rather than by watching cubes bounce.
//
// Run: npx tsx scripts/p2-drops.ts   (no server, no browser)

import { Block } from '../src/shared/registry';
import { ItemDropManager, MAX_DROPS, type DropWorld } from '../src/client/entities/ItemDrops';
import { addItem, createInventory, roomFor } from '../src/shared/inventory';
import type { ItemStack } from '../src/shared/items';

let pass = 0;
let fail = 0;
function check(cond: boolean, label: string): void {
  if (cond) (pass++, console.log(`  ✓ ${label}`));
  else (fail++, console.log(`  ✗ ${label}`));
}

/** A flat stone floor at y=0, everything above is air. */
function flatWorld(loadedColumns = true): DropWorld {
  return {
    getBlock: (_x, y) => (y <= 0 ? Block.Stone : Block.Air),
    getState: () => 0, // shared physics is shape-aware since P5; this world has no shaped blocks
    hasChunkColumn: () => loadedColumns,
  };
}

const NEVER = (): number => 0;
const step = (m: ItemDropManager, seconds: number, collect = NEVER, px = 1000, py = 1000, pz = 1000): void => {
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) m.update(dt, px, py, pz, collect);
};

function main(): void {
  console.log('P2 ground-item test…\n');

  // ── 1) a dropped item falls and settles on the ground ──
  console.log('[1] physics');
  let m = new ItemDropManager(flatWorld());
  m.spawn(0.5, 5, 0.5, { item: Block.Cobblestone, count: 1 });
  check(m.count === 1, 'spawning creates one drop');
  step(m, 3);
  let y = -1;
  m.forEach((d) => (y = d.position.y));
  check(y > 0.9 && y < 1.2, `it lands on top of the floor block (y=${y.toFixed(3)})`);
  let resting = false;
  m.forEach((d) => (resting = d.resting));
  check(resting, 'and goes to sleep once it stops moving');

  // an unloaded column must FREEZE the drop, not let it fall through the world
  m = new ItemDropManager(flatWorld(false));
  m.spawn(0.5, 5, 0.5, { item: Block.Dirt, count: 1 });
  step(m, 3);
  let frozenY = 0;
  m.forEach((d) => (frozenY = d.position.y));
  check(frozenY === 5, `a drop in an unloaded column does not move (y=${frozenY})`);

  // ── 2) merging ──
  console.log('\n[2] merging');
  m = new ItemDropManager(flatWorld());
  for (let i = 0; i < 8; i++) m.spawn(0.5, 2, 0.5, { item: Block.Dirt, count: 1 });
  check(m.count === 1, `8 identical drops at one spot merge into ${m.count}`);
  let merged = 0;
  m.forEach((d) => (merged = d.count));
  check(merged === 8, `and the survivor carries all 8 (count=${merged})`);

  m = new ItemDropManager(flatWorld());
  m.spawn(0.5, 2, 0.5, { item: Block.Dirt, count: 1 });
  m.spawn(0.5, 2, 0.5, { item: Block.Sand, count: 1 });
  check(m.count === 2, 'different items do NOT merge');

  // merging must respect the stack limit
  m = new ItemDropManager(flatWorld());
  for (let i = 0; i < 100; i++) m.spawn(0.5, 2, 0.5, { item: Block.Stone, count: 1 });
  let totalStone = 0;
  let overLimit = false;
  m.forEach((d) => {
    totalStone += d.count;
    if (d.count > 64) overLimit = true;
  });
  check(totalStone === 100, `100 items spawned = ${totalStone} items held (nothing lost or created)`);
  check(!overLimit, 'no merged drop exceeds the 64 stack limit');

  // drops far apart stay apart
  m = new ItemDropManager(flatWorld());
  m.spawn(0.5, 2, 0.5, { item: Block.Dirt, count: 1 });
  m.spawn(9.5, 2, 9.5, { item: Block.Dirt, count: 1 });
  check(m.count === 2, 'distant drops of the same item do not merge');

  // ── 3) pickup accounting ──
  console.log('\n[3] pickup');
  m = new ItemDropManager(flatWorld());
  m.spawn(0.5, 1.2, 0.5, { item: Block.Planks, count: 5 });
  const inv = createInventory();
  const collect = (s: ItemStack): number => {
    const room = roomFor(inv, s.item);
    if (room <= 0) return 0;
    const want = Math.min(room, s.count);
    return want - addItem(inv, s.item, want);
  };
  step(m, 3, collect, 0.5, 1, 0.5); // stand on it
  check(inv.slots.some((s) => s?.item === Block.Planks && s.count === 5), 'walking over a drop collects it');
  check(m.count === 0, 'and the entity is gone');

  // pickup delay: a freshly dropped item is not instantly re-collected
  m = new ItemDropManager(flatWorld());
  m.spawn(0.5, 1.2, 0.5, { item: Block.Planks, count: 1 });
  let taken = 0;
  m.update(1 / 60, 0.5, 1, 0.5, () => {
    taken++;
    return 1;
  });
  check(taken === 0, 'a drop cannot be collected on the frame it appears (pickup delay)');

  // THE duplication/loss case: the inventory only has room for part of the stack
  m = new ItemDropManager(flatWorld());
  m.spawn(0.5, 1.2, 0.5, { item: Block.Stone, count: 40 });
  let accepted = 0;
  step(
    m,
    1.5,
    (s) => {
      const take = Math.min(10, s.count); // pretend only 10 fit
      accepted += take;
      return take;
    },
    0.5,
    1,
    0.5,
  );
  let onGround = 0;
  m.forEach((d) => (onGround = d.count));
  check(accepted + onGround === 40, `partial pickup conserves the stack (${accepted} taken + ${onGround} left = 40)`);
  check(onGround > 0 && m.count === 1, 'the remainder stays on the ground as one drop');

  // a refusing inventory leaves everything
  m = new ItemDropManager(flatWorld());
  m.spawn(0.5, 1.2, 0.5, { item: Block.Stone, count: 7 });
  step(m, 2, NEVER, 0.5, 1, 0.5);
  let refused = 0;
  m.forEach((d) => (refused = d.count));
  check(m.count === 1 && refused === 7, 'a full inventory leaves the drop untouched');

  // ── 4) despawn + the hard cap ──
  console.log('\n[4] limits');
  m = new ItemDropManager(flatWorld());
  m.spawn(0.5, 1.2, 0.5, { item: Block.Glass, count: 1 });
  step(m, 60); // well short of the 5-minute despawn
  check(m.count === 1, 'a drop survives a minute on the ground');

  m = new ItemDropManager(flatWorld());
  // spread them out so nothing merges, and push past the cap
  for (let i = 0; i < MAX_DROPS + 40; i++) m.spawn(i * 4 + 0.5, 2, (i % 7) * 4 + 0.5, { item: Block.Glass, count: 1 });
  check(m.count <= MAX_DROPS, `the live drop count is capped at ${MAX_DROPS} (got ${m.count})`);

  // ── 5) clear ──
  console.log('\n[5] clear');
  m = new ItemDropManager(flatWorld());
  for (let i = 0; i < 5; i++) m.spawn(i * 4 + 0.5, 2, 0.5, { item: Block.Dirt, count: 1 });
  m.clear();
  check(m.count === 0, 'clear() removes every drop (entering a co-op session)');

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main();
