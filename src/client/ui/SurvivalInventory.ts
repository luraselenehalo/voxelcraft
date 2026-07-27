// The survival inventory screen: 27 main slots above the 9 hotbar slots, with Minecraft's
// click rules. The creative picker (ui/Inventory.ts) is a different screen and is left
// alone — creative has infinite blocks and no stacks, so the two share nothing but CSS.
//
// All stack arithmetic lives in shared/inventory.ts; this file is only the view and the
// pointer handling, so the rules that decide whether an item is created or destroyed stay
// testable without a browser.

import type { AtlasResult } from '../mesh/TextureAtlas';
import { Block } from '../blocks/registry';
import { drawBlockIcon } from './icons';
import { blockForItem, itemName, type ItemStack } from '../../shared/items';
import {
  clickSlot,
  HOTBAR_SIZE,
  INVENTORY_SIZE,
  quickMove,
  rightClickSlot,
  type InventoryState,
} from '../../shared/inventory';

export interface SurvivalInventoryCallbacks {
  /** Persist + mirror onto the hotbar after any change. */
  onChange: () => void;
  /** Throw a stack into the world (closing while carrying, or dragging outside). */
  onDrop: (stack: ItemStack) => void;
}

export class SurvivalInventory {
  private readonly root: HTMLDivElement;
  private readonly cells: HTMLDivElement[] = [];
  private readonly icons: HTMLCanvasElement[] = [];
  private readonly counts: HTMLSpanElement[] = [];
  private readonly cursorEl: HTMLDivElement;
  private readonly cursorCanvas: HTMLCanvasElement;
  private readonly cursorCount: HTMLSpanElement;
  private carry: ItemStack | null = null;
  private open = false;

  constructor(
    parent: HTMLElement,
    private readonly atlas: AtlasResult,
    private readonly inv: InventoryState,
    private readonly cb: SurvivalInventoryCallbacks,
  ) {
    this.root = document.createElement('div');
    this.root.id = 'survival-inventory';
    this.root.className = 'hidden';

    const win = document.createElement('div');
    win.className = 'inv-window';
    win.innerHTML = `<div class="inv-title">Inventory</div>`;

    const grid = document.createElement('div');
    grid.className = 'inv-grid';
    for (let i = HOTBAR_SIZE; i < INVENTORY_SIZE; i++) grid.appendChild(this.buildCell(i));
    win.appendChild(grid);

    const hint = document.createElement('div');
    hint.className = 'inv-hint';
    hint.textContent = 'Click to pick up · right-click for half · shift-click to move · click outside to drop';
    win.appendChild(hint);

    const hotbarRow = document.createElement('div');
    hotbarRow.className = 'inv-hotbar';
    for (let i = 0; i < HOTBAR_SIZE; i++) hotbarRow.appendChild(this.buildCell(i));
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
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private buildCell(index: number): HTMLDivElement {
    const cell = document.createElement('div');
    cell.className = 'inv-slot';
    cell.dataset.slot = String(index);
    const icon = document.createElement('canvas');
    icon.width = icon.height = 32;
    cell.appendChild(icon);
    const count = document.createElement('span');
    count.className = 'slot-count';
    cell.appendChild(count);
    this.cells[index] = cell;
    this.icons[index] = icon;
    this.counts[index] = count;
    return cell;
  }

  private onMouseDown(e: MouseEvent): void {
    const cell = (e.target as HTMLElement).closest('.inv-slot') as HTMLElement | null;
    if (!cell) {
      // clicked the window background while carrying → throw it into the world
      if (this.carry) {
        this.cb.onDrop(this.carry);
        this.setCarry(null);
        this.cb.onChange();
      }
      return;
    }
    e.preventDefault();
    const i = Number(cell.dataset.slot);
    if (!Number.isInteger(i)) return;

    if (e.shiftKey && e.button === 0 && !this.carry) {
      quickMove(this.inv, i);
    } else if (e.button === 2) {
      this.setCarry(rightClickSlot(this.inv, i, this.carry));
    } else if (e.button === 0) {
      this.setCarry(clickSlot(this.inv, i, this.carry));
    } else {
      return;
    }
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
    const block = blockForItem(this.carry.item);
    drawBlockIcon(this.cursorCanvas, this.atlas, block ?? Block.Air);
    this.cursorCount.textContent = this.carry.count > 1 ? String(this.carry.count) : '';
    this.cursorEl.style.display = 'block';
  }

  private readonly onMouseMove = (e: MouseEvent): void => {
    this.cursorEl.style.left = `${e.clientX}px`;
    this.cursorEl.style.top = `${e.clientY}px`;
  };

  /** Redraw every slot. Called on open and after any mutation — never per frame. */
  refresh(): void {
    for (let i = 0; i < INVENTORY_SIZE; i++) {
      const s = this.inv.slots[i] ?? null;
      const block = s ? blockForItem(s.item) : null;
      drawBlockIcon(this.icons[i]!, this.atlas, block ?? Block.Air);
      this.counts[i]!.textContent = s && s.count > 1 ? String(s.count) : '';
      this.cells[i]!.title = s ? `${itemName(s.item)} × ${s.count}` : '';
      this.cells[i]!.classList.toggle('active', i === this.inv.selected);
    }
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
      // closing while carrying must not vaporise the stack — Minecraft throws it
      if (this.carry) {
        this.cb.onDrop(this.carry);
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
