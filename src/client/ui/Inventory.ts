import type { AtlasResult } from '../mesh/TextureAtlas';
import { BLOCKS, Block } from '../blocks/registry';
import { drawBlockIcon } from './icons';
import type { Hotbar } from './Hotbar';

/**
 * Creative inventory with a "carry on cursor" interaction:
 *  - click a grid item → it attaches to the cursor (follows the mouse)
 *  - click a bottom hotbar slot → drops it into that slot
 *  - click anything else (grid item again / background) → cancels the carry
 */
export class Inventory {
  private readonly root: HTMLDivElement;
  private readonly slotEls: HTMLDivElement[] = [];
  private readonly slotIcons: HTMLCanvasElement[] = [];
  private readonly cursorEl: HTMLDivElement;
  private readonly cursorCanvas: HTMLCanvasElement;
  private carry: Block | null = null;
  private open = false;

  constructor(
    parent: HTMLElement,
    private readonly atlas: AtlasResult,
    private readonly hotbar: Hotbar,
    items: Block[],
  ) {
    this.root = document.createElement('div');
    this.root.id = 'inventory';
    this.root.className = 'hidden';

    const win = document.createElement('div');
    win.className = 'inv-window';
    win.innerHTML = `<div class="inv-title">Creative Inventory</div>`;

    const grid = document.createElement('div');
    grid.className = 'inv-grid';
    for (const block of items) grid.appendChild(this.buildItem(block));
    win.appendChild(grid);

    const hint = document.createElement('div');
    hint.className = 'inv-hint';
    hint.textContent = 'Click an item → it follows the cursor · click a bottom slot to place · click elsewhere to cancel';
    win.appendChild(hint);

    const hotbarRow = document.createElement('div');
    hotbarRow.className = 'inv-hotbar';
    for (let i = 0; i < 9; i++) hotbarRow.appendChild(this.buildSlot(i));
    win.appendChild(hotbarRow);

    this.root.appendChild(win);
    parent.appendChild(this.root);

    // floating carried-item icon
    this.cursorEl = document.createElement('div');
    this.cursorEl.id = 'inv-cursor';
    this.cursorEl.style.display = 'none';
    this.cursorCanvas = document.createElement('canvas');
    this.cursorCanvas.width = this.cursorCanvas.height = 36;
    this.cursorEl.appendChild(this.cursorCanvas);
    parent.appendChild(this.cursorEl);

    // single delegated click handler implements the carry/place/cancel rules
    this.root.addEventListener('click', (e) => this.onClick(e));
  }

  private buildItem(block: Block): HTMLDivElement {
    const el = document.createElement('div');
    el.className = 'inv-item';
    el.title = BLOCKS[block]?.name ?? '';
    el.dataset.block = String(block);
    const icon = document.createElement('canvas');
    icon.width = icon.height = 32;
    drawBlockIcon(icon, this.atlas, block);
    el.appendChild(icon);
    return el;
  }

  private buildSlot(i: number): HTMLDivElement {
    const slot = document.createElement('div');
    slot.className = 'inv-slot';
    slot.dataset.index = String(i);
    const icon = document.createElement('canvas');
    icon.width = icon.height = 32;
    slot.appendChild(icon);
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = String(i + 1);
    slot.appendChild(num);
    this.slotEls.push(slot);
    this.slotIcons.push(icon);
    return slot;
  }

  private onClick(e: MouseEvent): void {
    const target = e.target as HTMLElement;
    const item = target.closest('.inv-item') as HTMLElement | null;
    const slot = target.closest('.inv-slot') as HTMLElement | null;

    if (slot) {
      const i = Number(slot.dataset.index);
      if (this.carry !== null) {
        this.hotbar.setSlot(i, this.carry);
        this.setCarry(null);
      } else {
        this.hotbar.setIndex(i);
      }
      this.refresh();
      return;
    }

    if (item) {
      if (this.carry === null) {
        this.setCarry(Number(item.dataset.block) as Block);
        this.moveCursor(e.clientX, e.clientY); // seed position so the icon doesn't flash at 0,0 on touch
      } else {
        // clicking the item area while carrying = cancel (Minecraft-creative style)
        this.setCarry(null);
      }
      return;
    }

    // clicked anywhere else (background / title / hint) → cancel
    if (this.carry !== null) this.setCarry(null);
  }

  private setCarry(block: Block | null): void {
    this.carry = block;
    if (block === null || block === Block.Air) {
      this.cursorEl.style.display = 'none';
      return;
    }
    drawBlockIcon(this.cursorCanvas, this.atlas, block);
    this.cursorEl.style.display = 'block';
  }

  private readonly onMouseMove = (e: MouseEvent): void => {
    this.moveCursor(e.clientX, e.clientY);
  };

  // touch has no mousemove, so the carried block would freeze mid-screen — track the finger
  private readonly onTouchMove = (e: TouchEvent): void => {
    const t = e.touches[0];
    if (t) this.moveCursor(t.clientX, t.clientY);
  };

  private moveCursor(x: number, y: number): void {
    this.cursorEl.style.left = `${x}px`;
    this.cursorEl.style.top = `${y}px`;
  }

  private refresh(): void {
    const slots = this.hotbar.getSlots();
    for (let i = 0; i < 9; i++) {
      drawBlockIcon(this.slotIcons[i]!, this.atlas, slots[i]!);
      this.slotEls[i]!.classList.toggle('active', i === this.hotbar.activeIndex);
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
      window.addEventListener('touchmove', this.onTouchMove, { passive: true });
    } else {
      this.setCarry(null);
      window.removeEventListener('mousemove', this.onMouseMove);
      window.removeEventListener('touchmove', this.onTouchMove);
    }
  }

  toggle(): boolean {
    this.setOpen(!this.open);
    return this.open;
  }
}
