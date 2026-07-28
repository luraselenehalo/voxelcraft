// P4 model test: tool tiers, the harvest gate, durability, and 2x2 crafting.
//
// Durability is the part that silently breaks: every function that copies or rebuilds an
// ItemStack can drop the `dmg` field, which reads as a free repair. Those paths are
// enumerated here on purpose.
//
// Run: npx tsx scripts/p4-tools.ts   (no server, no browser)

import { Block } from '../src/shared/registry';
import { breakTimeSeconds } from '../src/shared/mining';
import {
  attackDamage,
  BLOCK_TOOL_RULES,
  canHarvest,
  durabilityForBreak,
  durabilityForHit,
  isTool,
  toolFromItem,
  toolItemId,
  toolName,
  toolSpeedFor,
  TOOL_MATERIALS,
} from '../src/shared/tools';
import {
  damageStack,
  isDamageable,
  Item,
  itemIdByName,
  itemName,
  makeStack,
  maxDamage,
  maxStack,
  sameItem,
  copyStack,
  type ItemStack,
} from '../src/shared/items';
import {
  addItem,
  addStack,
  createInventory,
  deserializeInventory,
  quickMove,
  rightClickSlot,
  serializeInventory,
  takeFromSlot,
} from '../src/shared/inventory';
import { craftableCount, craftResult, createCrafting, returnCraftingGrid, takeResult } from '../src/shared/crafting';

let pass = 0;
let fail = 0;
function check(cond: boolean, label: string): void {
  if (cond) (pass++, console.log(`  ✓ ${label}`));
  else (fail++, console.log(`  ✗ ${label}`));
}

const woodPick = toolItemId('pickaxe', 'wood');
const stonePick = toolItemId('pickaxe', 'stone');
const diamondPick = toolItemId('pickaxe', 'diamond');
const woodSword = toolItemId('sword', 'wood');
const woodShovel = toolItemId('shovel', 'wood');
const woodAxe = toolItemId('axe', 'wood');

function main(): void {
  console.log('P4 tools test…\n');

  // ── 1) the id space ──
  console.log('[1] tool items');
  check(isTool(woodPick) && !isTool(Block.Stone) && !isTool(Item.Stick), 'tool ids are distinguishable from blocks and materials');
  const round = toolFromItem(stonePick)!;
  check(round.cls === 'pickaxe' && round.material === 'stone', 'an id round-trips back to class + material');
  check(toolName(woodPick) === 'Wooden Pickaxe', `Minecraft naming (${toolName(woodPick)})`);
  check(itemName(diamondPick) === 'Diamond Pickaxe' && itemName(Item.Coal) === 'Coal', 'itemName covers tools and materials');
  check(itemIdByName('wooden pickaxe') === woodPick, 'tools resolve by name for /give');
  check(itemIdByName('stick') === Item.Stick, 'so do materials');
  check(itemIdByName('stone') === Block.Stone, 'and blocks still do');
  const ids = new Set<number>();
  for (const cls of ['pickaxe', 'axe', 'shovel', 'sword'] as const)
    for (const m of ['wood', 'stone', 'iron', 'diamond'] as const) ids.add(toolItemId(cls, m));
  check(ids.size === 16, 'all 16 tools have distinct ids');

  // ── 2) speed and harvest are INDEPENDENT ──
  console.log('[2] speed vs harvest');
  check(toolSpeedFor(woodPick, Block.Stone) === TOOL_MATERIALS.wood.speed, 'the right class is faster');
  check(toolSpeedFor(woodSword, Block.Stone) === 1, 'a sword mines stone at hand speed');
  check(toolSpeedFor(woodShovel, Block.Dirt) === 2 && toolSpeedFor(woodAxe, Block.Log) === 2, 'shovels dig, axes chop');
  check(toolSpeedFor(woodPick, Block.Dirt) === 1, 'a pickaxe is no help on dirt');

  check(!canHarvest(null, Block.Stone), 'punching stone yields NOTHING — this is the mechanic');
  check(canHarvest(woodPick, Block.Stone), 'a wooden pickaxe keeps the stone');
  check(canHarvest(null, Block.Dirt) && canHarvest(null, Block.Log), 'dirt and wood need no tool');
  check(!canHarvest(woodSword, Block.Stone), 'a sword is not a pickaxe, however sharp');
  check(canHarvest(woodPick, Block.CoalOre), 'coal ore needs a pickaxe of any tier');
  check(!canHarvest(null, Block.Snow), 'snow needs a shovel');
  check(canHarvest(woodShovel, Block.Snow), 'and a wooden one will do');

  // the two tests really are independent: fast but unable to keep the drop
  const rule = BLOCK_TOOL_RULES[Block.Stone];
  check(rule.tool === 'pickaxe' && rule.requiresTool, 'stone declares its tool and that it requires one');

  // ── 3) break times with tools ──
  console.log('[3] break times');
  const hand = breakTimeSeconds(Block.Stone, 1, false);
  const withWood = breakTimeSeconds(Block.Stone, TOOL_MATERIALS.wood.speed, true);
  const withDiamond = breakTimeSeconds(Block.Stone, TOOL_MATERIALS.diamond.speed, true);
  check(hand === 7.5, `bare-handed stone is the ÷100 penalty: ${hand}s`);
  check(withWood === 1.15, `a wooden pickaxe: ${withWood}s`);
  check(withDiamond === 0.3, `a diamond pickaxe: ${withDiamond}s`);
  check(hand > withWood && withWood > withDiamond, 'better tools are strictly faster');

  // ── 4) combat ──
  console.log('[4] combat');
  const FIST = 3;
  check(attackDamage(null, FIST) === FIST, 'bare fists');
  check(attackDamage(woodSword, FIST) === 4, 'a wooden sword beats fists');
  check(attackDamage(toolItemId('diamond' as never, 'wood') as number, FIST) === FIST, 'a bogus id falls back to fists');
  check(attackDamage(woodAxe, FIST) > attackDamage(woodSword, FIST), 'axes hit harder than swords per swing');
  check(attackDamage(woodPick, FIST) === FIST, 'a pickaxe is not a weapon');
  check(attackDamage(toolItemId('sword', 'diamond'), FIST) === 7, 'a diamond sword is 7');

  // ── 5) durability ──
  console.log('[5] durability');
  check(isDamageable(woodPick) && !isDamageable(Block.Stone), 'only tools wear out');
  check(maxStack(woodPick) === 1 && maxStack(Block.Stone) === 64, 'tools never stack');
  check(maxDamage(woodPick) === 59, 'a wooden tool has 59 uses (Minecraft)');
  check(durabilityForBreak(woodPick, false) === 1, 'mining costs one use');
  check(durabilityForBreak(woodPick, true) === 0, 'an instant break is free');
  check(durabilityForBreak(woodSword, false) === 2, 'a sword used as a pick wears double');
  check(durabilityForHit(woodSword) === 1 && durabilityForHit(woodPick) === 2, 'hitting with the wrong tool wears double');

  const tool = makeStack(woodPick);
  check(tool.dmg === 0 && tool.count === 1, 'a fresh tool starts undamaged');
  check(!damageStack(tool, 58) && tool.dmg === 58, '58 uses does not break it');
  check(damageStack(tool, 1), 'the 59th does');

  // ── 6) THE durability-drop sites ──
  console.log('[6] durability survives every stack operation');
  const worn = (): ItemStack => makeStack(woodPick, 1);
  const w0 = worn();
  w0.dmg = 30;

  check(copyStack(w0).dmg === 30, 'copyStack carries the damage');
  check(!sameItem(w0, worn()), 'two tools NEVER merge — one durability would have to win');
  check(sameItem({ item: Block.Stone, count: 1 }, { item: Block.Stone, count: 1 }), 'ordinary items still merge');

  // addStack (the pickup path)
  let inv = createInventory();
  check(addStack(inv, copyStack(w0)) === null, 'addStack accepts a damaged tool');
  check(inv.slots[0]?.dmg === 30, 'and keeps its wear');
  // addItem cannot carry damage, so a tool added that way must at least be well-formed
  inv = createInventory();
  addItem(inv, woodPick, 1);
  check(inv.slots[0]?.dmg === 0 && inv.slots[0]?.count === 1, 'addItem yields a FRESH tool, never a malformed one');

  // takeFromSlot — the Q-throw path
  inv = createInventory();
  inv.slots[0] = copyStack(w0);
  check(takeFromSlot(inv, 0, 1)?.dmg === 30, 'throwing a damaged tool keeps its wear');

  // rightClickSlot into an empty slot — the worst offender
  inv = createInventory();
  const carried = copyStack(w0);
  rightClickSlot(inv, 5, carried);
  check(inv.slots[5]?.dmg === 30, 'right-clicking a tool into an empty slot does not repair it');

  // quickMove between hotbar and grid
  inv = createInventory();
  inv.slots[0] = copyStack(w0);
  quickMove(inv, 0);
  const moved = inv.slots.find((s) => s?.item === woodPick);
  check(moved?.dmg === 30, 'shift-clicking a tool does not repair it');

  // save round-trip
  inv = createInventory();
  inv.slots[3] = copyStack(w0);
  addItem(inv, Block.Stone, 40);
  const restored = deserializeInventory(JSON.parse(JSON.stringify(serializeInventory(inv))));
  check(restored.slots[3]?.dmg === 30, 'durability survives a save round-trip');
  check(restored.slots.some((s) => s?.item === Block.Stone && s.count === 40), 'and so does everything else');
  // an old v1 save (2-tuple) still loads
  const v1 = deserializeInventory({ ver: 1, selected: 0, slots: [[Block.Dirt, 5], 0] });
  check(v1.slots[0]?.count === 5 && v1.slots[0]?.dmg === undefined, 'a v1 save loads with no durability field');
  // a corrupt damage value is clamped rather than trusted
  const bad = deserializeInventory({ ver: 2, selected: 0, slots: [[woodPick, 99, 99999]] });
  check(bad.slots[0]?.count === 1 && bad.slots[0]?.dmg === 59, 'a corrupt tool entry is clamped to one, fully-worn item');

  // ── 7) crafting ──
  console.log('[7] crafting');
  const g = createCrafting(2, 2);
  check(craftResult(g) === null, 'an empty grid makes nothing');

  g.slots[0] = makeStack(Block.Log, 1);
  const planks = craftResult(g);
  check(planks?.item === Block.Planks && planks.count === 4, 'a log makes 4 planks');
  const took = takeResult(g);
  check(took?.count === 4 && g.slots[0] === null, 'taking the result consumes the log');

  g.slots[0] = makeStack(Block.Planks, 1);
  g.slots[1] = makeStack(Block.Planks, 1);
  check(craftResult(g)?.item === Item.Stick, 'two planks make sticks');

  // order must not matter (shapeless)
  const g2 = createCrafting(2, 2);
  g2.slots[3] = makeStack(Block.Planks, 1);
  g2.slots[0] = makeStack(Block.Planks, 1);
  check(craftResult(g2)?.item === Item.Stick, 'ingredient placement does not matter');

  // the tool that unlocks the whole progression
  const g3 = createCrafting(2, 2);
  g3.slots[0] = makeStack(Block.Planks, 1);
  g3.slots[1] = makeStack(Block.Planks, 1);
  g3.slots[2] = makeStack(Item.Stick, 1);
  const pick = craftResult(g3);
  check(pick?.item === woodPick, 'planks + stick make a wooden pickaxe');
  check(pick?.dmg === 0, 'and it comes out undamaged');

  // torches: the P3 light supply, restored through crafting
  const g4 = createCrafting(2, 2);
  g4.slots[0] = makeStack(Item.Coal, 1);
  g4.slots[1] = makeStack(Item.Stick, 1);
  const torch = craftResult(g4);
  check(torch?.item === Block.Torch && torch.count === 4, 'coal + stick makes 4 torches');

  // a tool in the grid is never an ingredient
  const g5 = createCrafting(2, 2);
  g5.slots[0] = makeStack(woodPick, 1);
  g5.slots[1] = makeStack(Block.Planks, 1);
  check(craftResult(g5) === null, 'a damageable item in the grid blocks every recipe');

  // repeat crafting
  const g6 = createCrafting(2, 2);
  g6.slots[0] = makeStack(Block.Planks, 3);
  g6.slots[1] = makeStack(Block.Planks, 3);
  check(craftableCount(g6) === 3, 'craftableCount reports how many are possible');
  takeResult(g6);
  check(g6.slots[0]?.count === 2 && g6.slots[1]?.count === 2, 'one craft consumes exactly one of each');

  // closing the screen must give the ingredients back
  const g7 = createCrafting(2, 2);
  g7.slots[0] = makeStack(Block.Planks, 7);
  g7.slots[3] = makeStack(woodPick, 1);
  g7.slots[3]!.dmg = 12;
  const back = createInventory();
  const dropped: ItemStack[] = [];
  returnCraftingGrid(g7, (s) => addStack(back, s), (s) => dropped.push(s));
  check(g7.slots.every((s) => s === null), 'the grid is emptied on close');
  check(back.slots.some((s) => s?.item === Block.Planks && s.count === 7), 'the planks came back');
  const returnedTool = back.slots.find((s) => s?.item === woodPick);
  check(returnedTool?.dmg === 12, 'and the tool came back with its wear intact');
  check(dropped.length === 0, 'nothing had to be thrown away');

  // …and when there is no room, it is dropped rather than deleted
  const g8 = createCrafting(2, 2);
  g8.slots[0] = makeStack(Block.Sand, 5);
  const fullInv = createInventory();
  for (let i = 0; i < 36; i++) fullInv.slots[i] = makeStack(Block.Stone, 64);
  const spilled: ItemStack[] = [];
  returnCraftingGrid(g8, (s) => addStack(fullInv, s), (s) => spilled.push(s));
  check(spilled.length === 1 && spilled[0]!.count === 5, 'a full inventory means the grid contents are DROPPED, not deleted');

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main();
