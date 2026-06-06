// Airdrop crates (M4). Spawned near the base when a question is answered; each
// holds a predetermined item kind (shown by crate colour client-side). A player
// who walks onto a crate collects it. Pure Node — NO Three.js / DOM.

import { ARENA, ARENA_HALF } from '../shared/arena';
import { DROP_WEIGHTS, PICKUP_RADIUS } from '../shared/gameRules';
import type { DropSnapshot, ItemKind } from '../shared/protocol';

interface Drop {
  id: number;
  x: number;
  y: number;
  z: number;
  kind: ItemKind;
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

  /** A player at (px,py,pz) tries to grab crate `id`. Returns its kind, or null. */
  collect(id: number, px: number, py: number, pz: number): ItemKind | null {
    const d = this.drops.get(id);
    if (!d) return null;
    const dx = d.x - px;
    const dz = d.z - pz;
    if (dx * dx + dz * dz > PICKUP_RADIUS * PICKUP_RADIUS) return null;
    if (Math.abs(d.y - py) > 2.5) return null;
    this.drops.delete(id);
    return d.kind;
  }

  clear(): void {
    this.drops.clear();
  }

  snapshot(): DropSnapshot[] {
    const out: DropSnapshot[] = [];
    for (const d of this.drops.values()) out.push({ id: d.id, pos: [d.x, d.y, d.z], kind: d.kind });
    return out;
  }
}
