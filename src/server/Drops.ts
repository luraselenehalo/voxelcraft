// Airdrop crates (M4). Spawned near the base when a question is answered; each
// holds a predetermined item kind (shown by crate colour client-side). A player
// who walks onto a crate collects it. Pure Node — NO Three.js / DOM.

import { ARENA, ARENA_HALF } from '../shared/arena';
import { DROP_WEIGHTS, isWeaponInst } from '../shared/gameRules';
import type { DropSnapshot, ItemKind, WeaponInst } from '../shared/protocol';

export interface DropContents {
  kind: ItemKind | 'weapon';
  weapon?: WeaponInst; // weapon crates only
}

interface Drop {
  id: number;
  x: number;
  y: number;
  z: number;
  kind: ItemKind | 'weapon';
  weapon?: WeaponInst;
}

const TOTAL_WEIGHT = DROP_WEIGHTS.reduce((s, w) => s + w.weight, 0);

function randomKind(): ItemKind {
  let r = Math.random() * TOTAL_WEIGHT;
  for (const w of DROP_WEIGHTS) {
    r -= w.weight;
    if (r <= 0) return w.kind;
  }
  return DROP_WEIGHTS[0]!.kind;
}

export class Drops {
  private readonly drops = new Map<number, Drop>();
  private nextId = 1;

  get count(): number {
    return this.drops.size;
  }

  /** Scatter `n` crates on the ground in a ring around the base. */
  spawnBatch(n: number): void {
    const groundTop = ARENA.groundY + 1;
    const maxR = Math.min(ARENA_HALF - 4, 14);
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2;
      const r = ARENA.baseRadius + 3 + Math.random() * Math.max(1, maxR - ARENA.baseRadius - 3);
      const id = this.nextId++;
      this.drops.set(id, {
        id,
        x: Math.round(Math.cos(ang) * r) + 0.5,
        y: groundTop,
        z: Math.round(Math.sin(ang) * r) + 0.5,
        kind: randomKind(),
      });
    }
  }

  /** Spawn a single crate carrying a specific weapon (a dropped/shared weapon).
   *  Rejects a malformed instance: a poisoned crate would crash whoever picks it up. */
  spawnWeapon(x: number, z: number, weapon: WeaponInst): void {
    if (!isWeaponInst(weapon)) return;
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const id = this.nextId++;
    this.drops.set(id, { id, x, y: ARENA.groundY + 1, z, kind: 'weapon', weapon: { ...weapon } });
  }

  /** A player at (px,py,pz) within `radius` tries to grab crate `id`. `accept` can veto
   *  the pickup (e.g. weapon slots full) — the crate then stays. Returns contents, or null. */
  collect(
    id: number,
    px: number,
    py: number,
    pz: number,
    radius: number,
    accept: (c: DropContents) => boolean = () => true,
  ): DropContents | null {
    const d = this.drops.get(id);
    if (!d) return null;
    const dx = d.x - px;
    const dz = d.z - pz;
    if (dx * dx + dz * dz > radius * radius) return null;
    if (Math.abs(d.y - py) > 2.5) return null;
    const contents: DropContents = { kind: d.kind, weapon: d.weapon };
    if (!accept(contents)) return null; // leave the crate for someone with room
    this.drops.delete(id);
    return contents;
  }

  clear(): void {
    this.drops.clear();
  }

  snapshot(): DropSnapshot[] {
    const out: DropSnapshot[] = [];
    for (const d of this.drops.values())
      out.push({ id: d.id, pos: [d.x, d.y, d.z], kind: d.kind, wType: d.weapon?.type, wLevel: d.weapon?.level });
    return out;
  }
}
