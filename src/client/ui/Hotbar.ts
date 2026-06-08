import type { AtlasResult } from '../mesh/TextureAtlas';
import { BLOCKS, Block } from '../blocks/registry';
import { drawBlockIcon } from './icons';

const SLOTS = 9;
const ICON_PX = 32;

/**
 * Bottom hotbar with 9 editable slots. Number keys / wheel select the active
 * slot; the creative inventory edits slot contents via setSlot().
 */
export class Hotbar {
  private readonly root: HTMLDivElement;
  private readonly slotEls: HTMLDivElement[] = [];
  private readonly icons: HTMLCanvasElement[] = [];
  private readonly slots: Block[];
  private index = 0;

  constructor(
    parent: HTMLElement,
    initial: Block[],
    private readonly atlas: AtlasResult,
    private readonly onSelect: (block: Block) => void,
    private readonly onChange?: (slots: Block[]) => void,
  ) {
    this.slots = initial.slice(0, SLOTS);
    while (this.slots.length < SLOTS) this.slots.push(Block.Air);

    this.root = document.createElement('div');
    this.root.id = 'hotbar';

    for (let i = 0; i < SLOTS; i++) {
      const slot = document.createElement('div');
      slot.className = 'slot';

      const icon = document.createElement('canvas');
      icon.width = ICON_PX;
      icon.height = ICON_PX;
      drawBlockIcon(icon, this.atlas, this.slots[i]!);
      slot.appendChild(icon);

      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = String(i + 1);
      slot.appendChild(num);

      // tap / click a slot to select it (mobile parity with the number keys + wheel)
      slot.addEventListener('click', () => this.setIndex(i));
      slot.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation(); // don't let the touch fall through to a look-drag
        this.setIndex(i);
      });

      this.root.appendChild(slot);
      this.slotEls.push(slot);
      this.icons.push(icon);
    }

    parent.appendChild(this.root);
    this.setIndex(0);
  }

  get activeIndex(): number {
    return this.index;
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? '' : 'none';
  }

  setIndex(i: number): void {
    if (i < 0 || i >= SLOTS) return;
    this.slotEls[this.index]?.classList.remove('active');
    this.index = i;
    this.slotEls[this.index]?.classList.add('active');
    this.onSelect(this.selected);
  }

  cycle(dir: number): void {
    this.setIndex((this.index + (dir > 0 ? 1 : -1) + SLOTS) % SLOTS);
  }

  /** Set a slot's block (used by the creative inventory). */
  setSlot(i: number, block: Block): void {
    if (i < 0 || i >= SLOTS) return;
    this.slots[i] = block;
    drawBlockIcon(this.icons[i]!, this.atlas, block);
    if (i === this.index) this.onSelect(block);
    this.onChange?.(this.getSlots());
  }

  getSlots(): Block[] {
    return this.slots.slice();
  }

  get selected(): Block {
    return this.slots[this.index]!;
  }

  get selectedName(): string {
    return BLOCKS[this.selected]?.name ?? '—';
  }
}
