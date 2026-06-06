// Co-op shop (Pass 2). Opened with B during the prep phase. Lets a survival player
// spend coins on weapons (buy/upgrade/sell/drop, max 2 slots), armor, magic power-ups
// and consumables. The server is authoritative — every button just sends a ShopAction
// intent and the panel re-renders from the next `inventory` message it receives.

import type { PlayerInventory, ShopAction, WeaponType } from '../../../shared/protocol';
import {
  WEAPONS,
  weaponBuyCost,
  weaponUpgradeCost,
  weaponSellRefund,
  MAX_WEAPON_SLOTS,
  ARMOR_TIERS,
  armorUpgradeCost,
  POWERUPS,
  powerupCost,
  powerupTier,
  SHOP_CONSUMABLES,
  BARRICADE_BUNDLE,
} from '../../../shared/gameRules';

export interface ShopCallbacks {
  onAction: (a: ShopAction) => void;
  onClose: () => void;
}

export class ShopScreen {
  private readonly root: HTMLDivElement;
  private readonly coinsEl: HTMLSpanElement;
  private readonly body: HTMLDivElement;
  private inv: PlayerInventory | null = null;
  private coins = 0;
  open = false;

  constructor(parent: HTMLElement, private readonly cb: ShopCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'mp-shop hidden';

    const card = document.createElement('div');
    card.className = 'mp-shop-card';

    const head = document.createElement('div');
    head.className = 'mp-shop-head';
    const title = document.createElement('div');
    title.className = 'mp-shop-title';
    title.textContent = '🛒 Shop';
    const coins = document.createElement('div');
    coins.className = 'mp-shop-coins';
    coins.append(document.createTextNode('🪙 '));
    this.coinsEl = document.createElement('span');
    coins.appendChild(this.coinsEl);
    const close = document.createElement('button');
    close.className = 'menu-btn small';
    close.textContent = 'Close (B)';
    close.addEventListener('click', () => this.cb.onClose());
    head.append(title, coins, close);
    card.appendChild(head);

    this.body = document.createElement('div');
    this.body.className = 'mp-shop-body';
    card.appendChild(this.body);

    this.root.appendChild(card);
    parent.appendChild(this.root);
  }

  setVisible(v: boolean): void {
    this.open = v;
    this.root.classList.toggle('hidden', !v);
    if (v) this.render();
  }

  /** New authoritative inventory/coins → refresh affordability + owned state. */
  update(inv: PlayerInventory, coins: number): void {
    this.inv = inv;
    this.coins = coins;
    this.coinsEl.textContent = `${coins}`;
    if (this.open) this.render();
  }

  private act(a: ShopAction): void {
    this.cb.onAction(a);
  }

  private render(): void {
    const inv = this.inv;
    this.body.replaceChildren();
    if (!inv) return;

    // ── weapons ──
    const wSec = this.section(`Weapons (${inv.weapons.length}/${MAX_WEAPON_SLOTS} slots)`);
    inv.weapons.forEach((w, slot) => {
      const def = WEAPONS[w.type];
      const active = slot === inv.activeWeapon;
      const upCost = weaponUpgradeCost(w);
      const row = this.row(`${def.icon} ${def.name} Lv${w.level}${active ? ' ⭐' : ''}`);
      if (!active) row.appendChild(this.smallBtn('Equip', true, () => this.act({ kind: 'setActiveWeapon', slot })));
      if (upCost >= 0)
        row.appendChild(this.smallBtn(`Upgrade ${upCost}🪙`, this.coins >= upCost, () => this.act({ kind: 'upgradeWeapon', slot })));
      else row.appendChild(this.tag('MAX'));
      row.appendChild(this.smallBtn(`Sell +${weaponSellRefund(w)}🪙`, true, () => this.act({ kind: 'sellWeapon', slot })));
      row.appendChild(this.smallBtn('Drop', true, () => this.act({ kind: 'dropWeapon', slot })));
      wSec.appendChild(row);
    });
    if (inv.weapons.length < MAX_WEAPON_SLOTS) {
      for (const type of Object.keys(WEAPONS) as WeaponType[]) {
        const owned = inv.weapons.some((x) => x.type === type);
        if (owned) continue; // keep the buy list to weapons you don't already hold
        const def = WEAPONS[type];
        const cost = weaponBuyCost(type);
        const row = this.row(`${def.icon} ${def.name}`);
        row.appendChild(this.smallBtn(`Buy ${cost}🪙`, this.coins >= cost, () => this.act({ kind: 'buyWeapon', weapon: type })));
        wSec.appendChild(row);
      }
    } else {
      wSec.appendChild(this.note('Slots full — sell or drop a weapon to buy another.'));
    }

    // ── armor ──
    const aSec = this.section('Armor');
    const aCost = armorUpgradeCost(inv.armorTier);
    const aRow = this.row(`🛡️ ${ARMOR_TIERS[inv.armorTier]!.name} (−${Math.round(ARMOR_TIERS[inv.armorTier]!.reduction * 100)}% dmg)`);
    if (aCost >= 0) {
      const next = ARMOR_TIERS[inv.armorTier + 1]!;
      aRow.appendChild(this.smallBtn(`→ ${next.name}  ${aCost}🪙`, this.coins >= aCost, () => this.act({ kind: 'buyArmor' })));
    } else aRow.appendChild(this.tag('MAX'));
    aSec.appendChild(aRow);

    // ── power-ups ──
    const pSec = this.section('Power-ups');
    (['speed', 'maxhp', 'magnet'] as const).forEach((k) => {
      const def = POWERUPS[k];
      const tier = powerupTier(inv, k);
      const cost = powerupCost(inv, k);
      const row = this.row(`${def.icon} ${def.name} ${def.max > 1 ? `(${tier}/${def.max})` : tier ? '✓' : ''}`);
      if (cost >= 0) row.appendChild(this.smallBtn(`Buy ${cost}🪙`, this.coins >= cost, () => this.act({ kind: 'buyPowerup', powerup: k })));
      else row.appendChild(this.tag('MAX'));
      pSec.appendChild(row);
    });

    // ── consumables ──
    const cSec = this.section('Consumables');
    const cons: { item: 'potion' | 'repairKit' | 'barricade'; label: string }[] = [
      { item: 'potion', label: `${SHOP_CONSUMABLES.potion.icon} Potion ×1` },
      { item: 'repairKit', label: `${SHOP_CONSUMABLES.repairKit.icon} Repair Kit ×1` },
      { item: 'barricade', label: `${SHOP_CONSUMABLES.barricade.icon} Barricades ×${BARRICADE_BUNDLE}` },
    ];
    for (const { item, label } of cons) {
      const cost = SHOP_CONSUMABLES[item].price;
      const row = this.row(label);
      row.appendChild(this.smallBtn(`Buy ${cost}🪙`, this.coins >= cost, () => this.act({ kind: 'buyConsumable', item })));
      cSec.appendChild(row);
    }
  }

  // ── small DOM helpers ──
  private section(title: string): HTMLDivElement {
    const s = document.createElement('div');
    s.className = 'mp-shop-section';
    const h = document.createElement('div');
    h.className = 'mp-shop-sectitle';
    h.textContent = title;
    s.appendChild(h);
    this.body.appendChild(s);
    return s;
  }
  private row(label: string): HTMLDivElement {
    const r = document.createElement('div');
    r.className = 'mp-shop-row';
    const l = document.createElement('span');
    l.className = 'mp-shop-rowlabel';
    l.textContent = label;
    r.appendChild(l);
    return r;
  }
  private smallBtn(label: string, enabled: boolean, onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.className = 'menu-btn tiny';
    b.textContent = label;
    b.disabled = !enabled;
    b.addEventListener('click', onClick);
    return b;
  }
  private tag(text: string): HTMLSpanElement {
    const t = document.createElement('span');
    t.className = 'mp-shop-tag';
    t.textContent = text;
    return t;
  }
  private note(text: string): HTMLDivElement {
    const n = document.createElement('div');
    n.className = 'mp-shop-note';
    n.textContent = text;
    return n;
  }
}
