// The survival inventory: 36 slots (9 hotbar + 27 main) of stacked items, and every
// operation that mutates them. Pure — NO Three.js / DOM — so the rules that decide
// whether an item is created or destroyed are unit-testable without a browser.
//
// NOT to be confused with `PlayerInventory` in shared/protocol.ts, which is the co-op
// server's fixed counter struct (weapons/potions/barricades). They are different games.

import { maxStack, sameItem, type ItemId, type ItemStack } from './items';

export const HOTBAR_SIZE = 9;
export const MAIN_SIZE = 27;
export const INVENTORY_SIZE = HOTBAR_SIZE + MAIN_SIZE;

/** Slots 0..8 are the hotbar, 9..35 the main grid. null = empty. */
export interface InventoryState {
  slots: (ItemStack | null)[];
  /** selected hotbar index (0..8) */
  selected: number;
}

export function createInventory(): InventoryState {
  return { slots: new Array<ItemStack | null>(INVENTORY_SIZE).fill(null), selected: 0 };
}

export function isHotbar(i: number): boolean {
  return i >= 0 && i < HOTBAR_SIZE;
}

export function heldStack(inv: InventoryState): ItemStack | null {
  return inv.slots[inv.selected] ?? null;
}

/**
 * Add items, filling partial stacks of the same item first (hotbar before main, exactly
 * like Minecraft), then empty slots. Returns the LEFTOVER count that did not fit.
 *
 * Callers MUST read the return value — dropping it on the floor is how an inventory-full
 * pickup silently destroys a stack.
 */
export function addItem(inv: InventoryState, item: ItemId, count: number): number {
  let left = Math.max(0, Math.floor(count));
  if (left === 0) return 0;
  const limit = maxStack(item);

  for (let i = 0; i < INVENTORY_SIZE && left > 0; i++) {
    const s = inv.slots[i];
    if (!s || s.item !== item || s.count >= limit) continue;
    const room = limit - s.count;
    const take = Math.min(room, left);
    s.count += take;
    left -= take;
  }
  for (let i = 0; i < INVENTORY_SIZE && left > 0; i++) {
    if (inv.slots[i]) continue;
    const take = Math.min(limit, left);
    inv.slots[i] = { item, count: take };
    left -= take;
  }
  return left;
}

/** How many of `item` could be accepted right now, without mutating anything. */
export function roomFor(inv: InventoryState, item: ItemId): number {
  const limit = maxStack(item);
  let room = 0;
  for (let i = 0; i < INVENTORY_SIZE; i++) {
    const s = inv.slots[i];
    if (!s) room += limit;
    else if (s.item === item && s.count < limit) room += limit - s.count;
  }
  return room;
}

export function countOf(inv: InventoryState, item: ItemId): number {
  let n = 0;
  for (const s of inv.slots) if (s && s.item === item) n += s.count;
  return n;
}

/** Remove up to `n` from a slot and return what came out (null if the slot was empty). */
export function takeFromSlot(inv: InventoryState, i: number, n: number): ItemStack | null {
  const s = inv.slots[i];
  if (!s || n <= 0) return null;
  const take = Math.min(s.count, Math.floor(n));
  if (take <= 0) return null;
  s.count -= take;
  const out: ItemStack = { item: s.item, count: take };
  if (s.count <= 0) inv.slots[i] = null;
  return out;
}

/** Consume one of the SELECTED hotbar item (placing a block). True if one was consumed. */
export function consumeSelected(inv: InventoryState): boolean {
  return takeFromSlot(inv, inv.selected, 1) !== null;
}

/**
 * Left-click a slot while carrying `carry` (Minecraft rules):
 *  - carrying nothing → pick the whole slot up
 *  - carrying, slot empty or same item → deposit as much as fits
 *  - carrying, different item → swap
 * Returns the new carry.
 */
export function clickSlot(inv: InventoryState, i: number, carry: ItemStack | null): ItemStack | null {
  const slot = inv.slots[i] ?? null;
  if (!carry) {
    inv.slots[i] = null;
    return slot;
  }
  if (!slot) {
    inv.slots[i] = carry;
    return null;
  }
  if (sameItem(slot, carry)) {
    const limit = maxStack(slot.item);
    const move = Math.min(limit - slot.count, carry.count);
    slot.count += move;
    carry.count -= move;
    return carry.count > 0 ? carry : null;
  }
  inv.slots[i] = carry; // different items → swap
  return slot;
}

/**
 * Right-click a slot: with an empty hand take half (rounded up); while carrying, drop a
 * single item into the slot.
 */
export function rightClickSlot(inv: InventoryState, i: number, carry: ItemStack | null): ItemStack | null {
  const slot = inv.slots[i] ?? null;
  if (!carry) {
    if (!slot) return null;
    const half = Math.ceil(slot.count / 2);
    return takeFromSlot(inv, i, half);
  }
  if (!slot) {
    inv.slots[i] = { item: carry.item, count: 1 };
    carry.count -= 1;
    return carry.count > 0 ? carry : null;
  }
  if (sameItem(slot, carry) && slot.count < maxStack(slot.item)) {
    slot.count += 1;
    carry.count -= 1;
    return carry.count > 0 ? carry : null;
  }
  return carry; // occupied by something else — do nothing
}

/**
 * Shift-click: move a stack between the hotbar and the main grid. Returns true if
 * anything moved. Items are never destroyed — a partial move leaves the remainder.
 */
export function quickMove(inv: InventoryState, i: number): boolean {
  const s = inv.slots[i];
  if (!s) return false;
  const from = isHotbar(i) ? { lo: HOTBAR_SIZE, hi: INVENTORY_SIZE } : { lo: 0, hi: HOTBAR_SIZE };
  const limit = maxStack(s.item);
  let moved = false;

  for (let j = from.lo; j < from.hi && s.count > 0; j++) {
    const t = inv.slots[j];
    if (!t || t.item !== s.item || t.count >= limit) continue;
    const take = Math.min(limit - t.count, s.count);
    t.count += take;
    s.count -= take;
    moved = true;
  }
  for (let j = from.lo; j < from.hi && s.count > 0; j++) {
    if (inv.slots[j]) continue;
    inv.slots[j] = { item: s.item, count: s.count };
    s.count = 0;
    moved = true;
  }
  if (s.count <= 0) inv.slots[i] = null;
  return moved;
}

// ── persistence ────────────────────────────────────────────────────────────────────
/** Compact save shape: 0 for an empty slot, [item, count] otherwise. */
export type SavedSlot = 0 | [ItemId, number];
export interface SavedInventory {
  ver: number;
  selected: number;
  slots: SavedSlot[];
}
export const INVENTORY_SAVE_VERSION = 1;

export function serializeInventory(inv: InventoryState): SavedInventory {
  return {
    ver: INVENTORY_SAVE_VERSION,
    selected: inv.selected,
    slots: inv.slots.map((s) => (s ? ([s.item, s.count] as SavedSlot) : 0)),
  };
}

/** Tolerant of anything IndexedDB hands back — a corrupt save must not brick the game. */
export function deserializeInventory(raw: unknown): InventoryState {
  const inv = createInventory();
  const src = raw as Partial<SavedInventory> | undefined;
  if (!src || !Array.isArray(src.slots)) return inv;
  for (let i = 0; i < INVENTORY_SIZE && i < src.slots.length; i++) {
    const s = src.slots[i];
    if (!Array.isArray(s) || s.length < 2) continue;
    const item = Number(s[0]);
    const count = Math.floor(Number(s[1]));
    if (!Number.isInteger(item) || item <= 0 || !Number.isFinite(count) || count <= 0) continue;
    inv.slots[i] = { item, count: Math.min(count, maxStack(item)) };
  }
  const sel = Math.floor(Number(src.selected));
  inv.selected = Number.isInteger(sel) && sel >= 0 && sel < HOTBAR_SIZE ? sel : 0;
  return inv;
}
