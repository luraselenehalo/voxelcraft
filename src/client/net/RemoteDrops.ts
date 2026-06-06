// Renders airdrop crates from snapshots (M4) and reports the nearest one a player
// can collect. Crates are static; we just bob + spin them and colour them by the
// item kind they hold (so players can see what's worth grabbing).

import * as THREE from 'three';
import type { DropSnapshot } from '../../shared/protocol';
import { PICKUP_RADIUS } from '../../shared/gameRules';

const KIND_COLOR: Record<string, number> = {
  sword: 0x8fa3b8, // steel
  potion: 0xe0556f, // red
  repairKit: 0x4fb060, // green
  barricade: 0xb08a4a, // tan
  weapon: 0xc9a227, // gold — a dropped weapon a teammate can grab
};

interface Crate {
  group: THREE.Group;
  kind: string;
  x: number;
  y: number;
  z: number;
}

function buildCrate(kind: string): THREE.Group {
  const g = new THREE.Group();
  const color = KIND_COLOR[kind] ?? 0xffffff;
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.7, 0.7, 0.7),
    new THREE.MeshLambertMaterial({ color, emissive: new THREE.Color(color).multiplyScalar(0.25) }),
  );
  body.position.y = 0.55;
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(0.72, 0.72, 0.72)),
    new THREE.LineBasicMaterial({ color: 0x1a1a1a }),
  );
  edges.position.y = 0.55;
  // a little beacon so it's easy to spot across the arena
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.06, 6, 6),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.28, depthWrite: false }),
  );
  beam.position.y = 3.2;
  g.add(body, edges, beam);
  return g;
}

export class RemoteDrops {
  private readonly map = new Map<number, Crate>();
  private spin = 0;

  constructor(private readonly scene: THREE.Scene) {}

  onSnapshot(drops: DropSnapshot[]): void {
    const seen = new Set<number>();
    for (const d of drops) {
      seen.add(d.id);
      if (!this.map.has(d.id)) {
        const group = buildCrate(d.kind);
        group.position.set(d.pos[0], d.pos[1], d.pos[2]);
        this.scene.add(group);
        this.map.set(d.id, { group, kind: d.kind, x: d.pos[0], y: d.pos[1], z: d.pos[2] });
      }
    }
    for (const id of [...this.map.keys()]) if (!seen.has(id)) this.remove(id);
  }

  update(dt: number): void {
    this.spin += dt;
    for (const c of this.map.values()) {
      c.group.rotation.y = this.spin * 1.4;
      c.group.position.y = c.y + Math.sin(this.spin * 2 + c.x) * 0.12;
    }
  }

  /** The id of the nearest crate the player can collect within `radius`, or null. */
  nearestPickup(px: number, py: number, pz: number, radius = PICKUP_RADIUS): number | null {
    let best: number | null = null;
    let bestD = radius * radius;
    for (const [id, c] of this.map) {
      if (Math.abs(c.y - py) > 2.5) continue;
      const dx = c.x - px;
      const dz = c.z - pz;
      const d = dx * dx + dz * dz;
      if (d <= bestD) {
        bestD = d;
        best = id;
      }
    }
    return best;
  }

  private remove(id: number): void {
    const c = this.map.get(id);
    if (!c) return;
    this.scene.remove(c.group);
    c.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.map.delete(id);
  }

  clear(): void {
    for (const id of [...this.map.keys()]) this.remove(id);
  }
}
