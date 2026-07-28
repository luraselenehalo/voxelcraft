// The survival inventory screen: 27 main slots above the 9 hotbar slots, with Minecraft's
// click rules. The creative picker (ui/Inventory.ts) is a different screen and is left
// alone — creative has infinite blocks and no stacks, so the two share nothing but CSS.
//
// All stack arithmetic lives in shared/inventory.ts; this file is only the view and the
// pointer handling, so the rules that decide whether an item is created or destroyed stay
// testable without a browser.

import type { AtlasResult } from '../mesh/TextureAtlas';
import { drawItemIcon, updateDurabilityBar } from './icons';
import { itemName, type ItemStack } from '../../shared/items';
import {
  addStack,
  clickSlot,
  HOTBAR_SIZE,
  INVENTORY_SIZE,
  quickMove,
  rightClickSlot,
  type InventoryState,
} from '../../shared/inventory';
import { craftResult, returnCraftingGrid, takeResult, type CraftingState } from '../../shared/crafting';

interface CellView {
  cell: HTMLDivElement;
  icon: HTMLCanvasElement;
  count: HTMLSpanElement;
  bar: HTMLElement;
}

export interface SurvivalInventoryCallbacks {
  /** Persist + mirror onto the hotbar after any change. */
  onChange: () => void;
  /** Throw a stack into the world (closing while carrying, or dragging outside). */
  onDrop: (stack: ItemStack) => void;
}

export class SurvivalInventory {
  private readonly root: HTMLDivElement;
  private readonly win: HTMLDivElement;
  private readonly invCells: CellView[] = [];
  private readonly craftCells: CellView[] = [];
  private resultCell: CellView | null = null;
  private readonly cursorEl: HTMLDivElement;
  private readonly cursorCanvas: HTMLCanvasElement;
  private readonly cursorCount: HTMLSpanElement;
  private carry: ItemStack | null = null;
  /** the slot a drag started on, so releasing on a different one completes the move */
  private pressedSlot: HTMLElement | null = null;
  private open = false;

  constructor(
    parent: HTMLElement,
    private readonly atlas: AtlasResult,
    private readonly inv: InventoryState,
    private readonly craft: CraftingState,
    private readonly cb: SurvivalInventoryCallbacks,
  ) {
    this.root = document.createElement('div');
    this.root.id = 'survival-inventory';
    this.root.className = 'hidden';

    const win = document.createElement('div');
    this.win = win;
    win.className = 'inv-window';
    win.innerHTML = `<div class="inv-title">Inventory</div>`;

    // 2x2 crafting grid + result
    const craftRow = document.createElement('div');
    craftRow.className = 'craft-row';
    const craftGrid = document.createElement('div');
    craftGrid.className = 'craft-grid';
    for (let i = 0; i < 4; i++) craftGrid.appendChild(this.buildCell(i, 'craft'));
    const arrow = document.createElement('span');
    arrow.className = 'craft-arrow';
    arrow.textContent = '\u2192';
    const resultWrap = document.createElement('div');
    resultWrap.className = 'craft-result';
    resultWrap.appendChild(this.buildCell(0, 'result'));
    craftRow.append(craftGrid, arrow, resultWrap);
    win.appendChild(craftRow);

    const grid = document.createElement('div');
    grid.className = 'inv-grid';
    for (let i = HOTBAR_SIZE; i < INVENTORY_SIZE; i++) grid.appendChild(this.buildCell(i, 'inv'));
    win.appendChild(grid);

    const hint = document.createElement('div');
    hint.className = 'inv-hint';
    hint.textContent = 'Click to pick up · right-click for half · shift-click to move · click outside to drop';
    win.appendChild(hint);

    const hotbarRow = document.createElement('div');
    hotbarRow.className = 'inv-hotbar';
    for (let i = 0; i < HOTBAR_SIZE; i++) hotbarRow.appendChild(this.buildCell(i, 'inv'));
    win.appendChild(hotbarRow);

    this.root.appendChild(win);
    parent.appendChild(this.root);

    this.cursorEl = document.createElement('div');
    // distinct from the creative picker's cursor: two elements sharing one id is invalid
    // HTML and makes `document.querySelector('#inv-cursor')` silently pick the wrong one
    this.cursorEl.id = 'survival-inv-cursor';
    this.cursorEl.style.display = 'none';
    this.cursorCanvas = document.createElement('canvas');
    this.cursorCanvas.width = this.cursorCanvas.height = 36;
    this.cursorEl.appendChild(this.cursorCanvas);
    this.cursorCount = document.createElement('span');
    this.cursorCount.className = 'slot-count';
    this.cursorEl.appendChild(this.cursorCount);
    parent.appendChild(this.cursorEl);

    // one delegated handler for both buttons; contextmenu is suppressed so right-click
    // reaches us instead of opening the browser menu
    this.root.addEventListener('mousedown', (e) => this.onMouseDown(e));
    this.root.addEventListener('mouseup', (e) => this.onMouseUp(e));
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private buildCell(index: number, kind: 'inv' | 'craft' | 'result'): HTMLDivElement {
    const cell = document.createElement('div');
    cell.className = 'inv-slot';
    cell.dataset.slot = String(index);
    cell.dataset.kind = kind;
    const icon = document.createElement('canvas');
    icon.width = icon.height = 32;
    cell.appendChild(icon);
    const count = document.createElement('span');
    count.className = 'slot-count';
    cell.appendChild(count);
    const bar = document.createElement('i');
    bar.className = 'dur-bar';
    bar.appendChild(document.createElement('b'));
    bar.style.display = 'none';
    cell.appendChild(bar);
    const view: CellView = { cell, icon, count, bar };
    if (kind === 'inv') this.invCells[index] = view;
    else if (kind === 'craft') this.craftCells[index] = view;
    else this.resultCell = view;
    return cell;
  }

  private onMouseDown(e: MouseEvent): void {
    const cell = (e.target as HTMLElement).closest('.inv-slot') as HTMLElement | null;
    if (!cell) {
      /**
       * Only a click OUTSIDE the window throws the carried stack away, exactly as in
       * Minecraft. Anywhere inside it — the title, the hint, the 2px of padding between
       * two slots — does nothing.
       *
       * This used to throw on any click that was not a slot, so missing a slot by a few
       * pixels hurled the whole stack into the world behind you while you were looking at
       * a menu and could not see it happen. A 40-slab stack vanished to a mis-click.
       */
      if (this.carry && !this.win.contains(e.target as Node)) {
        this.cb.onDrop(this.carry);
        this.setCarry(null);
        this.cb.onChange();
      }
      return;
    }
    e.preventDefault();
    this.pressedSlot = cell;
    const i = Number(cell.dataset.slot);
    if (!Number.isInteger(i)) return;
    const kind = (cell.dataset.kind ?? 'inv') as 'inv' | 'craft' | 'result';

    if (kind === 'result') {
      this.takeCrafted(e.shiftKey);
    } else {
      const target = kind === 'craft' ? this.craft : this.inv;
      if (e.shiftKey && e.button === 0 && !this.carry && kind === 'inv') {
        quickMove(this.inv, i);
      } else if (e.button === 2) {
        this.setCarry(rightClickSlot(target, i, this.carry));
      } else if (e.button === 0) {
        this.setCarry(clickSlot(target, i, this.carry));
      } else {
        return;
      }
    }
    this.refresh();
    this.cb.onChange();
  }

  /**
   * Finish a drag: press on one slot, release on another, and the stack lands there.
   *
   * The click-then-click flow is the authentic one and still works — this only adds the
   * gesture every Minecraft player tries first. Releasing on the SAME slot is ignored, or
   * picking a stack up would instantly put it back.
   */
  private onMouseUp(e: MouseEvent): void {
    const from = this.pressedSlot;
    this.pressedSlot = null;
    if (!from || !this.carry || e.button !== 0) return;
    const cell = (e.target as HTMLElement).closest('.inv-slot') as HTMLElement | null;
    if (!cell || cell === from) return;
    const kind = (cell.dataset.kind ?? 'inv') as 'inv' | 'craft' | 'result';
    if (kind === 'result') return; // the output slot never accepts anything
    const i = Number(cell.dataset.slot);
    if (!Number.isInteger(i)) return;
    this.setCarry(clickSlot(kind === 'craft' ? this.craft : this.inv, i, this.carry));
    this.refresh();
    this.cb.onChange();
  }

  private setCarry(stack: ItemStack | null): void {
    this.carry = stack && stack.count > 0 ? stack : null;
    if (!this.carry) {
      this.cursorEl.style.display = 'none';
      this.cursorCount.textContent = ''; // don't leave a stale count on the hidden cursor
      return;
    }
    drawItemIcon(this.cursorCanvas, this.atlas, this.carry.item);
    this.cursorCount.textContent = this.carry.count > 1 ? String(this.carry.count) : '';
    this.cursorEl.style.display = 'block';
  }

  private readonly onMouseMove = (e: MouseEvent): void => {
    this.cursorEl.style.left = `${e.clientX}px`;
    this.cursorEl.style.top = `${e.clientY}px`;
  };

  /** Craft once, or (shift) as many times as the ingredients and space allow. */
  private takeCrafted(all: boolean): void {
    let made = 0;
    for (;;) {
      if (!craftResult(this.craft)) break;
      const out = takeResult(this.craft);
      if (!out) break;
      const leftover = addStack(this.inv, out);
      if (leftover && leftover.count > 0) this.cb.onDrop(leftover);
      made++;
      if (!all) break;
    }
    if (made > 0) {
      this.refresh();
      this.cb.onChange();
    }
  }

  private paint(view: CellView | null, s: ItemStack | null, active = false): void {
    if (!view) return;
    drawItemIcon(view.icon, this.atlas, s?.item ?? null);
    view.count.textContent = s && s.count > 1 ? String(s.count) : '';
    view.cell.title = s ? `${itemName(s.item)} × ${s.count}` : '';
    view.cell.classList.toggle('active', active);
    updateDurabilityBar(view.bar, s);
  }

  /** Redraw every slot. Called on open and after any mutation — never per frame. */
  refresh(): void {
    for (let i = 0; i < INVENTORY_SIZE; i++) {
      this.paint(this.invCells[i] ?? null, this.inv.slots[i] ?? null, i === this.inv.selected);
    }
    for (let i = 0; i < this.craft.slots.length; i++) {
      this.paint(this.craftCells[i] ?? null, this.craft.slots[i] ?? null);
    }
    this.paint(this.resultCell, craftResult(this.craft));
  }

  get isOpen(): boolean {
    return this.open;
  }

  setOpen(open: boolean): void {
    this.open = open;
    this.root.classList.toggle('hidden', !open);
    if (open) {
      this.refresh();
      window.addEventListener('mousemove', this.onMouseMove);
    } else {
      // Hand the crafting grid back BEFORE anything else. Leaving items in the grid and
      // closing the screen is the classic way a crafting UI silently eats ingredients.
      returnCraftingGrid(
        this.craft,
        (st) => addStack(this.inv, st),
        (st) => this.cb.onDrop(st),
      );
      this.cb.onChange();
      /**
       * A carried stack goes back into the inventory, and only what genuinely does not fit
       * is thrown — the same rule the crafting grid above already uses.
       *
       * Minecraft throws it instead, but Minecraft closes the GUI onto a 3D view where you
       * watch the item arc out of your character. Here you are holding a stack, you press E
       * to leave, and it is silently gone: the throw happens behind a menu, at eye height,
       * with forward velocity. Closing a screen is not a "discard" gesture — clicking
       * outside the window is, and that one still throws.
       */
      if (this.carry) {
        const leftover = addStack(this.inv, this.carry);
        if (leftover && leftover.count > 0) this.cb.onDrop(leftover);
        this.setCarry(null);
        this.cb.onChange();
      }
      window.removeEventListener('mousemove', this.onMouseMove);
    }
  }

  toggle(): boolean {
    this.setOpen(!this.open);
    return this.open;
  }
}
