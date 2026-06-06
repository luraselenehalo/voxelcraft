// Survival item strip for co-op (M4 + Pass 2). Shows coins, the equipped weapon,
// consumables (with the key that uses each), armor tier and owned power-ups. Server
// is authoritative; this just reflects the latest `inventory` message.

import type { PlayerInventory } from '../../../shared/protocol';
import { WEAPONS, weaponMaxLevel, ARMOR_TIERS, POWERUPS } from '../../../shared/gameRules';

interface Pill {
  el: HTMLDivElement;
  icon: HTMLSpanElement;
  count: HTMLSpanElement;
}

export class InventoryHUD {
  private readonly root: HTMLDivElement;
  private readonly coin: Pill;
  private readonly weapon: Pill;
  private readonly potion: Pill;
  private readonly repair: Pill;
  private readonly barricade: Pill;
  private readonly armor: Pill;
  private readonly powerups: Pill;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'mp-invhud hidden';
    this.coin = this.makePill('🪙', '');
    this.weapon = this.makePill('🗡️', 'X'); // X switches weapon slots
    this.potion = this.makePill('🧪', 'Q');
    this.repair = this.makePill('🧰', 'R');
    this.barricade = this.makePill('🧱', 'RMB');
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

    const w = inv.weapons[inv.activeWeapon] ?? inv.weapons[0];
    if (w) {
      const def = WEAPONS[w.type];
      this.weapon.icon.textContent = def.icon;
      this.weapon.count.textContent = `Lv${w.level}`;
      this.weapon.el.classList.toggle('maxed', w.level >= weaponMaxLevel(w.type));
      this.weapon.el.classList.remove('empty');
      // show that a 2nd weapon is owned (the X-switch hint is always present)
      this.weapon.el.title = inv.weapons.map((x) => `${WEAPONS[x.type].name} Lv${x.level}`).join('  •  ');
    } else {
      this.weapon.icon.textContent = '✊';
      this.weapon.count.textContent = '';
      this.weapon.el.classList.add('empty');
    }

    this.setCount(this.potion, inv.potions);
    this.setCount(this.repair, inv.repairKits);
    this.setCount(this.barricade, inv.barricades);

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
