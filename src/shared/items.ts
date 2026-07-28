// What a player can hold, stack and drop. Pure — NO Three.js / DOM.
//
// An item is deliberately a SEPARATE concept from a block, even though every item in P2
// happens to be a placeable block: P4 adds tools and P7 adds crafting ingredients, and
// neither has a block form. Callers must go through itemForBlock/blockForItem rather than
// assuming the ids interchange, so that mapping can stop being the identity later without
// hunting down every call site.

import { Block, BLOCKS } from './registry';
import { canHarvest, isTool, toolDurability, toolItemId, toolName, TOOL_CLASSES, TOOL_MATERIALS_ORDER } from './tools';

export type ItemId = number;

/** Ids below this mirror a block 1:1; non-block items are allocated from here upward. */
export const NON_BLOCK_ITEM_BASE = 1024;

/** Minecraft's default stack limit. Tools/armour (P4) will override this per item. */
export const DEFAULT_MAX_STACK = 64;

export interface ItemStack {
  item: ItemId;
  count: number;
  /**
   * Uses already spent, for damageable items only. Absent on everything else.
   * EVERY function that copies or rebuilds a stack must carry this through — dropping it
   * is a silent free repair, and the places that can do it are listed in shared/inventory.ts.
   */
  dmg?: number;
}

/** Non-block materials. Tools live at 1040+ (see shared/tools.ts). */
export const Item = {
  Stick: 1024,
  Coal: 1025,
  IronIngot: 1026,
  Diamond: 1027,
} as const;

const MATERIAL_NAMES: Record<number, string> = {
  [Item.Stick]: 'Stick',
  [Item.Coal]: 'Coal',
  [Item.IronIngot]: 'Iron Ingot',
  [Item.Diamond]: 'Diamond',
};

/** Does this item wear out? (Only tools, in P4.) */
export function isDamageable(item: ItemId): boolean {
  return isTool(item);
}

export function maxDamage(item: ItemId): number {
  return toolDurability(item);
}

/** The item you get for holding/mining a block. */
export function itemForBlock(b: Block): ItemId {
  return b;
}

/** The block an item places, or null if it isn't placeable (tools, food, …). */
export function blockForItem(i: ItemId): Block | null {
  if (i <= Block.Air || i >= NON_BLOCK_ITEM_BASE) return null;
  return BLOCKS[i as Block] ? (i as Block) : null;
}

export function itemName(i: ItemId): string {
  const b = blockForItem(i);
  if (b !== null) return BLOCKS[b]?.name ?? 'Unknown';
  return toolName(i) ?? MATERIAL_NAMES[i] ?? 'Unknown';
}

export function maxStack(i: ItemId): number {
  return isDamageable(i) ? 1 : DEFAULT_MAX_STACK;
}

/**
 * Two stacks that can merge?
 *
 * Damageable items NEVER merge — not even two tools of identical wear. Merging them would
 * mean one durability value has to win, which either repairs a tool or destroys one.
 */
export function sameItem(a: ItemStack | null, b: ItemStack | null): boolean {
  if (!a || !b || a.item !== b.item) return false;
  return !isDamageable(a.item);
}

/** Always copy on hand-off: a ground entity and an inventory slot must never share one. */
export function copyStack(s: ItemStack): ItemStack {
  return s.dmg === undefined ? { item: s.item, count: s.count } : { item: s.item, count: s.count, dmg: s.dmg };
}

/**
 * Give a stack a valid shape: damageable items always carry a `dmg`, everything else never
 * does. One choke point, so no call site has to remember the rule.
 */
export function normalizeStack(s: ItemStack): ItemStack {
  if (!isDamageable(s.item)) {
    if (s.dmg !== undefined) delete s.dmg;
    s.count = Math.max(1, Math.floor(s.count));
    return s;
  }
  s.count = 1; // tools never stack
  const max = maxDamage(s.item);
  if (!Number.isFinite(s.dmg as number) || (s.dmg as number) < 0) s.dmg = 0;
  else s.dmg = Math.min(Math.floor(s.dmg as number), max);
  return s;
}

/** A fresh, undamaged stack of `item`. */
export function makeStack(item: ItemId, count = 1): ItemStack {
  return normalizeStack({ item, count });
}

/** Spend `n` uses. Returns true when the item BROKE and should be removed. */
export function damageStack(s: ItemStack, n: number): boolean {
  if (!isDamageable(s.item) || n <= 0) return false;
  s.dmg = (s.dmg ?? 0) + n;
  return s.dmg >= maxDamage(s.item);
}

/**
 * What a block yields when mined. Split out so P4 can make it tool-dependent (stone →
 * cobblestone only with a pickaxe) without touching the mining loop.
 */
export function dropsFor(block: Block, tool: ItemId | null = null): ItemStack[] {
  switch (block) {
    case Block.Air:
    case Block.Water:
    case Block.Bedrock:
      return [];
  }
  // THE tool mechanic: the wrong tool is not a slower dig, it is a total loss.
  if (!canHarvest(tool, block)) return [];
  switch (block) {
    // Minecraft: stone drops cobblestone, grass drops dirt, leaves usually drop nothing
    case Block.Stone:
      return [{ item: itemForBlock(Block.Cobblestone), count: 1 }];
    case Block.Grass:
      return [{ item: itemForBlock(Block.Dirt), count: 1 }];
    case Block.Leaves:
      return [];
    // Coal is the torch supply, via the crafting grid (coal + stick -> 4 torches).
    case Block.CoalOre:
      return [{ item: Item.Coal, count: 1 }];
    default:
      return [{ item: itemForBlock(block), count: 1 }];
  }
}

/** Item ids a player can be given by name (`/give`). Block names, lower-cased, no spaces. */
export function itemIdByName(name: string): ItemId | null {
  const want = name.toLowerCase().replace(/[\s_-]/g, '');
  // tools and materials first — they are not in the block registry
  for (const cls of TOOL_CLASSES) {
    for (const mat of TOOL_MATERIALS_ORDER) {
      const id = toolItemId(cls, mat);
      if ((toolName(id) ?? '').toLowerCase().replace(/[\s_-]/g, '') === want) return id;
    }
  }
  for (const key of Object.keys(MATERIAL_NAMES)) {
    const id = Number(key);
    if (MATERIAL_NAMES[id]!.toLowerCase().replace(/[\s_-]/g, '') === want) return id;
  }
  for (const key of Object.keys(BLOCKS)) {
    const id = Number(key) as Block;
    if (id === Block.Air) continue;
    const def = BLOCKS[id];
    if (!def) continue;
    if (def.name.toLowerCase().replace(/[\s_-]/g, '') === want) return itemForBlock(id);
  }
  return null;
}
