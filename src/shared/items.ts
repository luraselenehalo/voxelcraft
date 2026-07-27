// What a player can hold, stack and drop. Pure — NO Three.js / DOM.
//
// An item is deliberately a SEPARATE concept from a block, even though every item in P2
// happens to be a placeable block: P4 adds tools and P7 adds crafting ingredients, and
// neither has a block form. Callers must go through itemForBlock/blockForItem rather than
// assuming the ids interchange, so that mapping can stop being the identity later without
// hunting down every call site.

import { Block, BLOCKS } from './registry';

export type ItemId = number;

/** Ids below this mirror a block 1:1; non-block items are allocated from here upward. */
export const NON_BLOCK_ITEM_BASE = 1024;

/** Minecraft's default stack limit. Tools/armour (P4) will override this per item. */
export const DEFAULT_MAX_STACK = 64;

export interface ItemStack {
  item: ItemId;
  count: number;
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
  return b !== null ? (BLOCKS[b]?.name ?? 'Unknown') : 'Unknown';
}

export function maxStack(_i: ItemId): number {
  return DEFAULT_MAX_STACK;
}

/** Two stacks that can merge? (Same item — P4 adds a durability/NBT comparison here.) */
export function sameItem(a: ItemStack | null, b: ItemStack | null): boolean {
  return !!a && !!b && a.item === b.item;
}

/** Always copy on hand-off: a ground entity and an inventory slot must never share one. */
export function copyStack(s: ItemStack): ItemStack {
  return { item: s.item, count: s.count };
}

/**
 * What a block yields when mined. Split out so P4 can make it tool-dependent (stone →
 * cobblestone only with a pickaxe) without touching the mining loop.
 */
export function dropsFor(block: Block): ItemStack[] {
  switch (block) {
    case Block.Air:
    case Block.Water:
    case Block.Bedrock:
      return [];
    // Minecraft: stone drops cobblestone, grass drops dirt, leaves usually drop nothing
    case Block.Stone:
      return [{ item: itemForBlock(Block.Cobblestone), count: 1 }];
    case Block.Grass:
      return [{ item: itemForBlock(Block.Dirt), count: 1 }];
    case Block.Leaves:
      return [];
    // Until crafting exists (P7), coal IS the torch supply — mining a seam is what makes
    // an area lightable, which is what makes it safe once hostiles spawn in the dark.
    case Block.CoalOre:
      return [{ item: itemForBlock(Block.Torch), count: 2 }];
    default:
      return [{ item: itemForBlock(block), count: 1 }];
  }
}

/** Item ids a player can be given by name (`/give`). Block names, lower-cased, no spaces. */
export function itemIdByName(name: string): ItemId | null {
  const want = name.toLowerCase().replace(/[\s_-]/g, '');
  for (const key of Object.keys(BLOCKS)) {
    const id = Number(key) as Block;
    if (id === Block.Air) continue;
    const def = BLOCKS[id];
    if (!def) continue;
    if (def.name.toLowerCase().replace(/[\s_-]/g, '') === want) return itemForBlock(id);
  }
  return null;
}
