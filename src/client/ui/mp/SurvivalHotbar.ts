// Survival players' fixed 3-slot hotbar (bottom-centre): slot 1 & 2 = weapons,
// slot 3 = barricade blocks (with count). Wheel / number keys / tap select a slot;
// the selected slot is highlighted and drives the first-person hand + place vs attack.
// Server-authoritative inventory; this only reflects + reports selection.

import type { PlayerInventory } from '../../../shared/protocol';
import { WEAPONS, weaponMaxLevel } from '../../../shared/gameRules';

export class SurvivalHotbar {
  private readonly root: HTMLDivElement;
  private readonly cells: { el: HTMLDivElement; icon: HTMLSpanElement; sub: HTMLSpanElement }[] = [];
  private selected = 0;
  /** fired when the selection changes (slot 0/1 = weapon, 2 = blocks). */
  onSelect: (slot: number) => void = () => {};

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'mp-hotbar hidden';
    for (let i = 0; i < 3; i++) {
      const el = document.createElement('div');
      el.className = 'mp-hb-slot';
      const num = document.createElement('span');
      num.className = 'mp-hb-num';
      num.textContent = `${i + 1}`;
      const icon = document.createElement('span');
      icon.className = 'mp-hb-icon';
      const sub = document.createElement('span');
      sub.className = 'mp-hb-sub';
      el.append(num, icon, sub);
      el.addEventListener('click', () => this.select(i));
      // touch: select without firing a phantom world tap
      el.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.select(i);
      });
      this.root.appendChild(el);
      this.cells.push({ el, icon, sub });
    }
    parent.appendChild(this.root);
    this.highlight();
  }

  setInventory(inv: PlayerInventory): void {
    for (let i = 0; i < 2; i++) {
      const w = inv.weapons[i];
      if (w) {
        this.cells[i]!.icon.textContent = WEAPONS[w.type].icon;
        this.cells[i]!.sub.textContent = `L${w.level}`;
        this.cells[i]!.el.classList.toggle('maxed', w.level >= weaponMaxLevel(w.type));
        this.cells[i]!.el.classList.remove('empty');
      } else {
        this.cells[i]!.icon.textContent = '✊';
        this.cells[i]!.sub.textContent = '';
        this.cells[i]!.el.classList.add('empty');
        this.cells[i]!.el.classList.remove('maxed');
      }
    }
    this.cells[2]!.icon.textContent = '🧱';
    this.cells[2]!.sub.textContent = `${inv.barricades}`;
    this.cells[2]!.el.classList.toggle('empty', inv.barricades <= 0);
  }

  /** Select a slot (clamped 0..2). Fires onSelect. */
  select(slot: number): void {
    const s = Math.max(0, Math.min(2, slot | 0));
    this.selected = s;
    this.highlight();
    this.onSelect(s);
  }

  /** Cycle by a wheel delta (+1 / −1), wrapping across the 3 slots. */
  cycle(dir: number): void {
    this.select((this.selected + (dir > 0 ? 1 : 2)) % 3);
  }

  get selectedSlot(): number {
    return this.selected;
  }

  private highlight(): void {
    this.cells.forEach((c, i) => c.el.classList.toggle('active', i === this.selected));
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }
}
