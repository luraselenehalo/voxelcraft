// Survival item strip for co-op (M4). Shows the player's loadout — sword level,
// potions, repair kits and barricade blocks — with the key that uses each. Server
// is authoritative; this just reflects the latest `inventory` message.

import type { PlayerInventory } from '../../../shared/protocol';
import { SWORD_MAX_LEVEL } from '../../../shared/gameRules';

interface Pill {
  el: HTMLDivElement;
  count: HTMLSpanElement;
}

export class InventoryHUD {
  private readonly root: HTMLDivElement;
  private readonly sword: Pill;
  private readonly potion: Pill;
  private readonly repair: Pill;
  private readonly barricade: Pill;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'mp-invhud hidden';
    this.sword = this.makePill('🗡️', 'LMB');
    this.potion = this.makePill('🧪', 'Q');
    this.repair = this.makePill('🧰', 'R');
    this.barricade = this.makePill('🧱', 'RMB');
    parent.appendChild(this.root);
  }

  private makePill(icon: string, key: string): Pill {
    const el = document.createElement('div');
    el.className = 'mp-pill';
    const ic = document.createElement('span');
    ic.className = 'mp-pill-icon';
    ic.textContent = icon;
    const count = document.createElement('span');
    count.className = 'mp-pill-count';
    const k = document.createElement('span');
    k.className = 'mp-pill-key';
    k.textContent = key;
    el.append(ic, count, k);
    this.root.appendChild(el);
    return { el, count };
  }

  setInventory(inv: PlayerInventory): void {
    this.sword.count.textContent = `Lv${inv.swordLevel}`;
    this.sword.el.classList.toggle('maxed', inv.swordLevel >= SWORD_MAX_LEVEL);
    this.setCount(this.potion, inv.potions);
    this.setCount(this.repair, inv.repairKits);
    this.setCount(this.barricade, inv.barricades);
  }

  private setCount(p: Pill, n: number): void {
    p.count.textContent = `×${n}`;
    p.el.classList.toggle('empty', n <= 0);
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }
}
