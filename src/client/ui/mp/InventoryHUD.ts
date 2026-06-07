// Survival item strip for co-op (M4 + Pass 2). Shows coins, the equipped weapon,
// consumables (with the key that uses each), armor tier and owned power-ups. Server
// is authoritative; this just reflects the latest `inventory` message.

import type { PlayerInventory } from '../../../shared/protocol';
import { ARMOR_TIERS, POWERUPS } from '../../../shared/gameRules';

interface Pill {
  el: HTMLDivElement;
  icon: HTMLSpanElement;
  count: HTMLSpanElement;
}

// Quick-use / status strip for survival (coins + consumables + armor + power-ups).
// Weapons and barricade blocks live in the 3-slot hotbar (SurvivalHotbar), not here.
export class InventoryHUD {
  private readonly root: HTMLDivElement;
  private readonly coin: Pill;
  private readonly potion: Pill;
  private readonly repair: Pill;
  private readonly armor: Pill;
  private readonly powerups: Pill;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'mp-invhud hidden';
    this.coin = this.makePill('🪙', '');
    this.potion = this.makePill('🧪', 'Q');
    this.repair = this.makePill('🧰', 'R');
    this.armor = this.makePill('🛡️', '');
    this.powerups = this.makePill('✨', '');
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
    el.append(ic, count);
    if (key) {
      const k = document.createElement('span');
      k.className = 'mp-pill-key';
      k.textContent = key;
      el.appendChild(k);
    }
    this.root.appendChild(el);
    return { el, icon: ic, count };
  }

  setInventory(inv: PlayerInventory, coins: number): void {
    this.coin.count.textContent = `${coins}`;

    this.setCount(this.potion, inv.potions);
    this.setCount(this.repair, inv.repairKits);

    // armor pill only shows once you own some
    this.armor.el.classList.toggle('hidden', inv.armorTier <= 0);
    this.armor.count.textContent = ARMOR_TIERS[inv.armorTier]?.name ?? '';

    // power-up summary: one row of owned-icon badges
    const owned: string[] = [];
    if (inv.speedTier > 0) owned.push(POWERUPS.speed.icon + (inv.speedTier > 1 ? inv.speedTier : ''));
    if (inv.maxHpTier > 0) owned.push(POWERUPS.maxhp.icon + (inv.maxHpTier > 1 ? inv.maxHpTier : ''));
    if (inv.magnet) owned.push(POWERUPS.magnet.icon);
    this.powerups.el.classList.toggle('hidden', owned.length === 0);
    this.powerups.icon.textContent = owned.join(' ') || '✨';
    this.powerups.count.textContent = '';
  }

  private setCount(p: Pill, n: number): void {
    p.count.textContent = `×${n}`;
    p.el.classList.toggle('empty', n <= 0);
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }
}
