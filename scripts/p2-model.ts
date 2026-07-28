// P2 model test: the mining formula and the inventory rules.
//
// These are the two places P2 can silently create or destroy items — an `addItem` whose
// leftover nobody reads, a `clickSlot` that drops the carried stack, a merge that exceeds
// the stack limit. All of it is pure, so it is checked here rather than by clicking around.
//
// Run: npx tsx scripts/p2-model.ts   (no server, no browser)

import { Block, BLOCKS, hardnessOf, HARDNESS } from '../src/shared/registry';
import { BLOCK_CRACK_STAGES } from '../src/shared/gameRules';
import { breakTimeSeconds, crackStageFor, isUnbreakable } from '../src/shared/mining';
import { Mining } from '../src/client/player/Mining';
import { blockForItem, dropsFor, itemForBlock, itemIdByName, maxStack, type ItemStack } from '../src/shared/items';
import { toolItemId } from '../src/shared/tools';
import {
  addItem,
  clickSlot,
  consumeSelected,
  countOf,
  createInventory,
  deserializeInventory,
  HOTBAR_SIZE,
  INVENTORY_SIZE,
  quickMove,
  rightClickSlot,
  roomFor,
  serializeInventory,
  takeFromSlot,
} from '../src/shared/inventory';

let pass = 0;
let fail = 0;
function check(cond: boolean, label: string): void {
  if (cond) (pass++, console.log(`  ✓ ${label}`));
  else (fail++, console.log(`  ✗ ${label}`));
}
const close = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

/** Total items held anywhere — the invariant every inventory operation must preserve. */
function total(inv: ReturnType<typeof createInventory>): number {
  return inv.slots.reduce((n, s) => n + (s ? s.count : 0), 0);
}

function main(): void {
  console.log('P2 model test…\n');

  // ── 1) break times match Minecraft's formula ──
  console.log('[1] mining formula');
  check(breakTimeSeconds(Block.Stone) === 2.25, `stone by hand = 2.25s (got ${breakTimeSeconds(Block.Stone)})`);
  check(breakTimeSeconds(Block.Dirt) === 0.75, `dirt = 0.75s (got ${breakTimeSeconds(Block.Dirt)})`);
  check(breakTimeSeconds(Block.Log) === 3, `log = 3.00s (got ${breakTimeSeconds(Block.Log)})`);
  check(breakTimeSeconds(Block.Leaves) === 0.3, `leaves = 0.30s (got ${breakTimeSeconds(Block.Leaves)})`);
  check(breakTimeSeconds(Block.Glass) === 0.45, `glass = 0.45s (got ${breakTimeSeconds(Block.Glass)})`);
  check(breakTimeSeconds(Block.TallGrass) === 0, 'hardness-0 plants break instantly');
  check(breakTimeSeconds(Block.Bedrock) === Infinity && isUnbreakable(Block.Bedrock), 'bedrock is unbreakable');
  // the wrong-tool branch exists for P4 even though P2 never uses it
  check(
    close(breakTimeSeconds(Block.Stone, 1, false), 7.5),
    `wrong-tool stone = 7.5s, the ÷100 branch (got ${breakTimeSeconds(Block.Stone, 1, false)})`,
  );
  check(breakTimeSeconds(Block.Stone, 8) < breakTimeSeconds(Block.Stone), 'a faster tool mines faster');
  // every block must have a considered hardness (the Record type enforces presence)
  const blocks = Object.keys(HARDNESS).map(Number);
  // tied to the registry, not a magic number: adding a block must not fail this test,
  // it must fail to COMPILE if the new block has no considered hardness
  check(blocks.length === Object.keys(BLOCKS).length, `all ${blocks.length} blocks have a hardness value`);
  check(blocks.every((b) => hardnessOf(b) >= 0 || b === Block.Bedrock), 'only bedrock is negative');

  // ── 2) crack stages ──
  console.log('\n[2] crack stages');
  check(crackStageFor(0) === 0, 'no progress → no decal');
  check(crackStageFor(-1) === 0 && crackStageFor(NaN) === 0, 'negative / NaN progress → no decal');
  check(crackStageFor(0.01) === 1, 'the first sliver of progress → stage 1');
  check(crackStageFor(1) === BLOCK_CRACK_STAGES, `full progress → stage ${BLOCK_CRACK_STAGES}`);
  check(crackStageFor(2) === BLOCK_CRACK_STAGES, 'over-full progress is clamped');
  let monotonic = true;
  let prev = 0;
  for (let p = 0; p <= 1.0001; p += 0.01) {
    const s = crackStageFor(p);
    if (s < prev) monotonic = false;
    prev = s;
  }
  check(monotonic, 'stages never go backwards as progress grows');

  // ── 3) items ──
  console.log('\n[3] items');
  check(blockForItem(itemForBlock(Block.Planks)) === Block.Planks, 'block → item → block round-trips');
  check(blockForItem(0) === null && blockForItem(99999) === null, 'air and unknown ids are not placeable');
  // P4 gated drops on the held tool: stone needs a pickaxe or it yields nothing at all
  const pick = toolItemId('pickaxe', 'wood');
  check(dropsFor(Block.Stone, pick)[0]!.item === Block.Cobblestone, 'stone drops cobblestone WITH a pickaxe');
  check(dropsFor(Block.Stone).length === 0, 'and nothing at all without one');
  check(dropsFor(Block.Grass)[0]!.item === Block.Dirt, 'grass drops dirt bare-handed');
  check(dropsFor(Block.Leaves).length === 0, 'leaves drop nothing');
  check(dropsFor(Block.Bedrock, pick).length === 0, 'bedrock drops nothing even with a tool');
  check(itemIdByName('Stone Bricks') === Block.StoneBricks, 'lookup by display name');
  check(itemIdByName('stonebricks') === Block.StoneBricks, 'lookup ignores case and spacing');
  check(itemIdByName('nonsense') === null, 'unknown name → null');

  // ── 4) addItem never creates or destroys ──
  console.log('\n[4] addItem');
  const inv = createInventory();
  check(addItem(inv, Block.Dirt, 10) === 0, 'a small add fits entirely');
  check(countOf(inv, Block.Dirt) === 10, 'and is counted');
  addItem(inv, Block.Dirt, 60);
  check(countOf(inv, Block.Dirt) === 70, 'a second add fills the partial stack first');
  check(inv.slots[0]!.count === 64 && inv.slots[1]!.count === 6, 'stacks cap at 64 and spill to the next slot');

  const full = createInventory();
  const capacity = INVENTORY_SIZE * maxStack(Block.Stone);
  check(roomFor(full, Block.Stone) === capacity, `an empty inventory has room for ${capacity}`);
  const leftover = addItem(full, Block.Stone, capacity + 100);
  check(leftover === 100, `overflow is REPORTED, not silently dropped (leftover ${leftover})`);
  check(total(full) === capacity, 'and exactly the capacity was stored');
  check(roomFor(full, Block.Stone) === 0, 'a full inventory reports no room');
  check(addItem(full, Block.Dirt, 5) === 5, 'a different item cannot squeeze into a full inventory');

  // ── 5) slot interactions conserve items ──
  console.log('\n[5] slot interactions');
  const w = createInventory();
  addItem(w, Block.Stone, 30);
  addItem(w, Block.Dirt, 20);
  const before = total(w);

  let carry: ItemStack | null = clickSlot(w, 0, null);
  check(carry?.count === 30 && w.slots[0] === null, 'left-click with an empty hand takes the whole stack');
  check(total(w) + (carry?.count ?? 0) === before, 'nothing was created or lost');

  carry = clickSlot(w, 5, carry);
  check(carry === null && w.slots[5]?.count === 30, 'left-click deposits into an empty slot');

  carry = rightClickSlot(w, 5, null);
  check(carry?.count === 15 && w.slots[5]?.count === 15, 'right-click with an empty hand takes half');

  carry = rightClickSlot(w, 5, carry);
  check(carry?.count === 14 && w.slots[5]?.count === 16, 'right-click while carrying deposits exactly one');

  // swapping two different items must not merge or drop either
  const dirtSlot = w.slots.findIndex((s) => s?.item === Block.Dirt);
  const swapped = clickSlot(w, dirtSlot, carry);
  check(swapped?.item === Block.Dirt && w.slots[dirtSlot]?.item === Block.Stone, 'different items swap');
  check(total(w) + (swapped?.count ?? 0) === before, 'a swap conserves the total');

  // depositing onto a full stack leaves the remainder in hand
  const cap = createInventory();
  cap.slots[0] = { item: Block.Stone, count: 64 };
  const rest = clickSlot(cap, 0, { item: Block.Stone, count: 10 });
  check(cap.slots[0]!.count === 64 && rest?.count === 10, 'a full stack accepts nothing and the hand keeps it all');

  // ── 6) quickMove (shift-click) ──
  console.log('\n[6] quick-move');
  const q = createInventory();
  q.slots[0] = { item: Block.Sand, count: 40 };
  const qBefore = total(q);
  check(quickMove(q, 0), 'shift-click from the hotbar moves something');
  check(q.slots[0] === null, 'the source slot is emptied');
  check(total(q) === qBefore, 'quick-move conserves the total');
  const landed = q.slots.findIndex((s, i) => i >= HOTBAR_SIZE && s?.item === Block.Sand);
  check(landed >= HOTBAR_SIZE, `it landed in the main grid (slot ${landed})`);
  check(quickMove(q, landed), 'shift-click back moves it to the hotbar');
  check(q.slots.slice(0, HOTBAR_SIZE).some((s) => s?.item === Block.Sand), 'and it is in the hotbar again');
  check(!quickMove(createInventory(), 3), 'shift-clicking an empty slot does nothing');

  // ── 7) placing consumes exactly one ──
  console.log('\n[7] consume on place');
  const p = createInventory();
  addItem(p, Block.Planks, 2);
  p.selected = 0;
  check(consumeSelected(p) && countOf(p, Block.Planks) === 1, 'placing consumes one');
  check(consumeSelected(p) && countOf(p, Block.Planks) === 0, 'the last one is consumed');
  check(p.slots[0] === null, 'an emptied slot becomes null, not a zero-count ghost');
  check(!consumeSelected(p), 'placing from an empty slot fails instead of going negative');
  check(takeFromSlot(p, 0, 5) === null, 'taking from an empty slot yields nothing');

  // ── 8) persistence round-trip + corrupt-save tolerance ──
  console.log('\n[8] persistence');
  const s1 = createInventory();
  addItem(s1, Block.Stone, 100);
  addItem(s1, Block.Glass, 7);
  s1.selected = 4;
  const restored = deserializeInventory(JSON.parse(JSON.stringify(serializeInventory(s1))));
  check(total(restored) === total(s1), 'a save round-trip preserves every item');
  check(restored.selected === 4, 'and the selected slot');
  check(
    restored.slots.every((s, i) => (s?.item ?? 0) === (s1.slots[i]?.item ?? 0) && (s?.count ?? 0) === (s1.slots[i]?.count ?? 0)),
    'slot for slot',
  );
  check(total(deserializeInventory(undefined)) === 0, 'a missing save yields an empty inventory');
  check(total(deserializeInventory({ slots: 'garbage', selected: 99 })) === 0, 'a corrupt save does not throw');
  const nasty = deserializeInventory({
    ver: 1,
    selected: 999,
    slots: [[Block.Stone, 9999], [Block.Dirt, -5], 0, ['x', 'y'], null],
  });
  check(nasty.slots[0]!.count === 64, 'an over-large stored count is clamped to the stack limit');
  check(nasty.slots[1] === null, 'a negative count is discarded');
  check(nasty.selected === 0, 'an out-of-range selected index falls back to 0');

  // ── 9) the hold-to-break state machine ──
  console.log('\n[9] mining state machine');
  interface Ev {
    kind: 'stage' | 'feedback' | 'break';
    x: number;
    y: number;
    z: number;
    n: number;
  }
  const evs: Ev[] = [];
  const mk = (): Mining =>
    new Mining({
      onStage: (x, y, z, n) => evs.push({ kind: 'stage', x, y, z, n }),
      onFeedback: (x, y, z, id) => evs.push({ kind: 'feedback', x, y, z, n: id }),
      onBreak: (c) => evs.push({ kind: 'break', x: c.x, y: c.y, z: c.z, n: c.id }),
    });
  // P4: timings now depend on the held tool. Stone is 1.15 s with a wooden pickaxe and
  // 7.5 s bare-handed (the wrong-tool penalty), so the tool is part of every case here.
  const PICK = toolItemId('pickaxe', 'wood');
  const cellAt = (x: number, id: Block) => ({ x, y: 0, z: 0, id });
  const run = (
    m: Mining,
    seconds: number,
    held: boolean,
    cell: ReturnType<typeof cellAt> | null,
    instant = false,
    tool: number | null = PICK,
  ): void => {
    const step = 1 / 60;
    for (let t = 0; t < seconds; t += step) m.update(step, held, cell, instant, tool);
  };
  const breaks = (): Ev[] => evs.filter((e) => e.kind === 'break');

  // survival: stone takes 1.15 s with a wooden pickaxe and breaks exactly once
  evs.length = 0;
  let m = mk();
  const stone = cellAt(0, Block.Stone);
  run(m, 0.5, true, stone);
  check(breaks().length === 0 && m.progress > 0.3 && m.progress < 0.6, `0.5s into a 1.15s block: no break, progress ${m.progress.toFixed(2)}`);
  check(evs.some((e) => e.kind === 'stage' && e.n > 0), 'crack stages are emitted while mining');
  run(m, 0.8, true, stone);
  // NB: this fake world never removes the block, so the machine legitimately starts
  // digging the same cell again — what matters is that it broke ONCE and restarted from
  // zero rather than staying at progress >= 1 and breaking every frame after.
  check(breaks().length === 1, `it breaks exactly once (got ${breaks().length})`);
  check(m.progress < 0.8, `progress restarted from zero after the break (now ${m.progress.toFixed(2)})`);
  const brk = breaks()[0]!;
  check(brk.x === 0 && brk.n === Block.Stone, 'the break reports the right cell and block id');

  // the same block bare-handed is the 7.5 s penalty, and yields nothing (see section 3)
  evs.length = 0;
  m = mk();
  run(m, 2.0, true, stone, false, null);
  check(breaks().length === 0, 'two seconds of PUNCHING stone does not break it');
  check(m.progress > 0.2 && m.progress < 0.35, `bare hands are ~6.5x slower (progress ${m.progress.toFixed(2)})`);

  // swapping tools mid-dig restarts progress: the remaining time just changed
  evs.length = 0;
  m = mk();
  run(m, 0.5, true, stone, false, PICK);
  const beforeSwap = m.progress;
  run(m, 1 / 60, true, stone, false, toolItemId('pickaxe', 'stone'));
  check(beforeSwap > 0.3 && m.progress < 0.1, 'changing the held tool restarts the dig');

  // releasing the button resets progress
  evs.length = 0;
  m = mk();
  run(m, 0.5, true, stone);
  const held1 = m.progress;
  m.update(1 / 60, false, stone); // released
  check(held1 > 0 && m.progress === 0, 'releasing the button resets progress to zero');
  check(evs.some((e) => e.kind === 'stage' && e.n === 0), 'and clears the crack decal');
  run(m, 0.5, true, stone);
  check(breaks().length === 0, 'progress genuinely restarts — 0.5s + 0.5s does not break a 1.15s block');

  // moving the crosshair to another block resets too
  evs.length = 0;
  m = mk();
  run(m, 0.8, true, stone);
  run(m, 0.3, true, cellAt(5, Block.Stone)); // different cell
  check(breaks().length === 0, 'switching target restarts from zero');
  check(evs.some((e) => e.kind === 'stage' && e.n === 0 && e.x === 0), 'the abandoned cell has its decal cleared');

  // bedrock is inert
  evs.length = 0;
  m = mk();
  run(m, 5, true, cellAt(0, Block.Bedrock));
  check(evs.length === 0, 'bedrock accumulates nothing and shows no cracks');

  // hardness 0 breaks on contact
  evs.length = 0;
  m = mk();
  m.update(1 / 60, true, cellAt(0, Block.TallGrass));
  check(breaks().length === 1, 'a hardness-0 plant breaks on the first frame');

  // creative: instant, repeating, no cracks
  evs.length = 0;
  m = mk();
  m.update(1 / 60, true, stone, true);
  check(breaks().length === 1, 'creative breaks immediately on press');
  check(!evs.some((e) => e.kind === 'stage' && e.n > 0), 'creative never draws cracks');
  run(m, 0.2, true, stone, true);
  check(breaks().length === 1, 'and does not repeat faster than the 0.25s delay');
  run(m, 0.15, true, stone, true);
  check(breaks().length === 2, 'then repeats while held');

  // no target / not held = nothing happens
  evs.length = 0;
  m = mk();
  run(m, 2, true, null);
  run(m, 2, false, stone);
  check(evs.length === 0, 'no target or no button = no mining');

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main();
