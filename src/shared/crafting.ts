// The crafting grid: matching a pattern of items to a result. Pure — NO Three.js / DOM.
//
// P4 ships the 2x2 inventory grid only. P7 adds the 3x3 table, smelting, the recipe book
// and repair; the matcher is already size-aware so that is a data change, not a rewrite.

import { Block } from './registry';
import { Item, isDamageable, makeStack, type ItemId, type ItemStack } from './items';
import { toolItemId } from './tools';

/** The grid is NOT part of InventoryState — it is transient and never persisted as a grid. */
export interface CraftingState {
  slots: (ItemStack | null)[];
  width: number;
  height: number;
}

export interface Recipe {
  /** shaped: a width x height pattern of item ids (0 = must be empty) */
  pattern?: ItemId[];
  width?: number;
  height?: number;
  /** shapeless: an unordered ingredient multiset */
  ingredients?: ItemId[];
  result: ItemId;
  count: number;
}

export function createCrafting(width = 2, height = 2): CraftingState {
  return { slots: new Array<ItemStack | null>(width * height).fill(null), width, height };
}

// ── the P4 recipe set ────────────────────────────────────────────────────────────────
// Minecraft's tool recipes need a 3x3 grid, which P4 does not have. The tool patterns
// below are COMPACTED into 2x2 on purpose and are marked as provisional: when P7 adds the
// crafting table they are replaced by the canonical shapes.
const WOOD = Block.Log;
const PLANK = Block.Planks;
const STICK = Item.Stick;
const COBBLE = Block.Cobblestone;

export const BASIC_RECIPES: Recipe[] = [
  { ingredients: [WOOD], result: PLANK, count: 4 },
  { ingredients: [PLANK, PLANK], result: STICK, count: 4 },
  { ingredients: [Item.Coal, STICK], result: Block.Torch, count: 4 },
];

/** Provisional 2x2 tool shapes — superseded by the 3x3 table in P7. */
export const COMPACT_TOOL_RECIPES: Recipe[] = [
  { ingredients: [PLANK, PLANK, STICK], result: toolItemId('pickaxe', 'wood'), count: 1 },
  { ingredients: [PLANK, STICK], result: toolItemId('shovel', 'wood'), count: 1 },
  { ingredients: [PLANK, PLANK, STICK, STICK], result: toolItemId('axe', 'wood'), count: 1 },
  { ingredients: [PLANK, STICK, STICK], result: toolItemId('sword', 'wood'), count: 1 },
  { ingredients: [COBBLE, COBBLE, STICK], result: toolItemId('pickaxe', 'stone'), count: 1 },
  { ingredients: [COBBLE, STICK], result: toolItemId('shovel', 'stone'), count: 1 },
  { ingredients: [COBBLE, COBBLE, STICK, STICK], result: toolItemId('axe', 'stone'), count: 1 },
  { ingredients: [COBBLE, STICK, STICK], result: toolItemId('sword', 'stone'), count: 1 },
];

/**
 * P5 shapes. Also provisional: Minecraft's real recipes are all 3-wide (3 blocks in a row
 * → 6 slabs, 6 → 4 stairs), which a 2×2 shapeless grid cannot express. These are the
 * closest available ratios and every one is cheaper-or-equal, never worse. P7's table
 * replaces them along with the tool shapes above.
 *
 * Routing stairs through slabs is deliberate: it makes the slab the first thing you
 * discover, and it keeps every multiset here distinct from the tool recipes — a duplicate
 * would not error, it would just make whichever recipe comes second unreachable.
 */
export const SHAPE_RECIPES: Recipe[] = [
  { ingredients: [PLANK, PLANK, PLANK], result: Block.OakSlab, count: 6 },
  { ingredients: [COBBLE, COBBLE, COBBLE], result: Block.CobblestoneSlab, count: 6 },
  { ingredients: [Block.OakSlab, Block.OakSlab, Block.OakSlab, Block.OakSlab], result: Block.OakStairs, count: 2 },
  {
    ingredients: [Block.CobblestoneSlab, Block.CobblestoneSlab, Block.CobblestoneSlab, Block.CobblestoneSlab],
    result: Block.CobblestoneStairs,
    count: 2,
  },
  { ingredients: [PLANK, PLANK, PLANK, STICK], result: Block.OakFence, count: 2 },
];

export const RECIPES: Recipe[] = [...BASIC_RECIPES, ...COMPACT_TOOL_RECIPES, ...SHAPE_RECIPES];

// ── matching ────────────────────────────────────────────────────────────────────────

function occupied(state: CraftingState): { items: ItemId[]; anyDamageable: boolean } {
  const items: ItemId[] = [];
  let anyDamageable = false;
  for (const s of state.slots) {
    if (!s || s.count <= 0) continue;
    items.push(s.item);
    if (isDamageable(s.item)) anyDamageable = true;
  }
  return { items, anyDamageable };
}

function multisetEquals(a: readonly ItemId[], b: readonly ItemId[]): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort((x, y) => x - y);
  const sb = [...b].sort((x, y) => x - y);
  for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) return false;
  return true;
}

/**
 * What the grid currently makes, or null. Recomputed on demand — there is no stored
 * result to fall out of sync with the grid.
 */
export function craftResult(state: CraftingState): ItemStack | null {
  const { items, anyDamageable } = occupied(state);
  if (items.length === 0) return null;
  // A tool in the grid can never be an ingredient in P4, and allowing it would quietly
  // consume its durability with no way to see that happening.
  if (anyDamageable) return null;

  for (const r of RECIPES) {
    if (r.ingredients && multisetEquals(items, r.ingredients)) {
      return makeStack(r.result, r.count);
    }
  }
  return null;
}

/**
 * Take the result once: consumes exactly one of every ingredient. Returns the crafted
 * stack, or null when nothing matches.
 */
export function takeResult(state: CraftingState): ItemStack | null {
  const out = craftResult(state);
  if (!out) return null;
  for (const s of state.slots) {
    if (!s || s.count <= 0) continue;
    s.count -= 1;
  }
  for (let i = 0; i < state.slots.length; i++) {
    const s = state.slots[i];
    if (s && s.count <= 0) state.slots[i] = null;
  }
  return out;
}

/** How many times the current grid could be crafted before running out. */
export function craftableCount(state: CraftingState): number {
  if (!craftResult(state)) return 0;
  let n = Infinity;
  for (const s of state.slots) {
    if (!s || s.count <= 0) continue;
    n = Math.min(n, s.count);
  }
  return Number.isFinite(n) ? n : 0;
}

/**
 * Empty the grid back into `inv`. Anything that does not fit is handed to `drop`.
 *
 * Called when the inventory screen closes. Skipping this is the classic crafting bug:
 * the player's ingredients silently cease to exist when they press E.
 */
export function returnCraftingGrid(
  state: CraftingState,
  putBack: (stack: ItemStack) => ItemStack | null,
  drop: (stack: ItemStack) => void,
): void {
  for (let i = 0; i < state.slots.length; i++) {
    const s = state.slots[i];
    if (!s || s.count <= 0) {
      state.slots[i] = null;
      continue;
    }
    const leftover = putBack(s);
    if (leftover && leftover.count > 0) drop(leftover);
    state.slots[i] = null;
  }
}
