// Renders + interpolates server zombies (M3). A simple blocky greenish humanoid
// lit by the scene lights (like mobs). Also answers "which zombie am I aiming at?"
// for melee targeting. Positions come from snapshots ~100ms behind real time.

import * as THREE from 'three';
import type { ZombieSnapshot } from '../../shared/protocol';
import { INTERP_DELAY_MS } from '../../shared/gameRules';

interface Sample {
  t: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

interface Z {
  group: THREE.Group;
  legs: THREE.Object3D[];
  buf: Sample[];
  lastX: number;
  lastZ: number;
  mats: (THREE.Material & { color: THREE.Color })[]; // body materials (for the hurt flash)
  baseCols: THREE.Color[]; // their normal colours, to ease back to
  flash: number; // remaining hurt-flash time (s)
}

const FLASH_SEC = 0.25;
const HURT_RED = new THREE.Color(1, 0.18, 0.18);

function box(w: number, h: number, d: number, color: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
  m.castShadow = false;
  return m;
}

/** Build a small zombie: green body, darker head, arms reaching forward, 2 legs. */
function buildZombie(): { group: THREE.Group; legs: THREE.Object3D[] } {
  const g = new THREE.Group();
  const body = box(0.6, 0.7, 0.32, 0x4a7a3a);
  body.position.y = 1.05;
  const head = box(0.45, 0.45, 0.45, 0x6a8f4a);
  head.position.y = 1.57; // head top (1.795) stays within the 1.8 collision height (was 1.62 → poked above)
  g.add(body, head);

  // Arms reach forward, but tucked in/up so they stay inside the 0.8-wide collision box —
  // a fully-horizontal reach (the old -1.4 at z=-0.18) poked straight through the barricade
  // the zombie attacks. Pulled inward (sx, z) and raised (rotation) to minimize wall clipping.
  const armMat = 0x3f6a32;
  for (const sx of [-0.36, 0.36]) {
    const arm = box(0.22, 0.6, 0.22, armMat);
    arm.position.set(sx, 1.0, -0.08);
    arm.rotation.x = -0.9;
    g.add(arm);
  }

  const legs: THREE.Object3D[] = [];
  for (const sx of [-0.16, 0.16]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx, 0.7, 0);
    const leg = box(0.24, 0.7, 0.26, 0x39513a);
    leg.position.y = -0.35;
    pivot.add(leg);
    g.add(pivot);
    legs.push(pivot);
  }
  return { group: g, legs };
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export class RemoteZombies {
  private readonly map = new Map<number, Z>();

  constructor(private readonly scene: THREE.Scene) {}

  onSnapshot(zombies: ZombieSnapshot[], nowMs: number): void {
    const seen = new Set<number>();
    for (const zs of zombies) {
      seen.add(zs.id);
      let z = this.map.get(zs.id);
      if (!z) {
        const { group, legs } = buildZombie();
        this.scene.add(group);
        const mats: (THREE.Material & { color: THREE.Color })[] = [];
        const baseCols: THREE.Color[] = [];
        group.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            const m = o.material as THREE.Material & { color?: THREE.Color };
            if (m.color instanceof THREE.Color) {
              mats.push(m as THREE.Material & { color: THREE.Color });
              baseCols.push(m.color.clone());
            }
          }
        });
        z = { group, legs, buf: [], lastX: zs.pos[0], lastZ: zs.pos[2], mats, baseCols, flash: 0 };
        this.map.set(zs.id, z);
      }
      z.buf.push({ t: nowMs, x: zs.pos[0], y: zs.pos[1], z: zs.pos[2], yaw: zs.yaw });
      if (z.buf.length > 24) z.buf.shift();
    }
    for (const id of [...this.map.keys()]) if (!seen.has(id)) this.remove(id);
  }

  update(dt: number, nowMs: number): void {
    const renderT = nowMs - INTERP_DELAY_MS;
    for (const z of this.map.values()) {
      const s = sample(z.buf, renderT);
      if (!s) continue;
      z.group.position.set(s.x, s.y, s.z);
      z.group.rotation.y = s.yaw;
      const speed = Math.hypot(s.x - z.lastX, s.z - z.lastZ) / Math.max(dt, 1e-3);
      z.lastX = s.x;
      z.lastZ = s.z;
      const a = Math.sin(performance.now() * 0.012) * Math.min(0.7, speed * 0.18);
      if (z.legs[0]) z.legs[0].rotation.x = a;
      if (z.legs[1]) z.legs[1].rotation.x = -a;
      if (z.flash > 0) {
        z.flash = Math.max(0, z.flash - dt);
        const k = z.flash / FLASH_SEC;
        for (let i = 0; i < z.mats.length; i++) z.mats[i]!.color.copy(z.baseCols[i]!).lerp(HURT_RED, k);
      }
    }
  }

  /** Flash a zombie red (it took a hit) and return its head-height world position
   *  (for a floating damage number), or null if that zombie isn't rendered. */
  flashHit(id: number): { x: number; y: number; z: number } | null {
    const z = this.map.get(id);
    if (!z) return null;
    z.flash = FLASH_SEC;
    return { x: z.group.position.x, y: z.group.position.y + 1.9, z: z.group.position.z };
  }

  /** The zombie the player is aiming at within `reach` (nearest, in front). */
  pickTarget(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, reach: number): number | null {
    let bestId: number | null = null;
    let bestD = reach * reach;
    for (const [id, z] of this.map) {
      const cx = z.group.position.x;
      const cy = z.group.position.y + 1.0;
      const cz = z.group.position.z;
      const vx = cx - ox;
      const vy = cy - oy;
      const vz = cz - oz;
      const d2 = vx * vx + vy * vy + vz * vz;
      if (d2 > bestD) continue;
      const len = Math.sqrt(d2) || 1;
      if ((vx * dx + vy * dy + vz * dz) / len < 0.45) continue; // must be roughly in front
      bestD = d2;
      bestId = id;
    }
    return bestId;
  }

  private remove(id: number): void {
    const z = this.map.get(id);
    if (!z) return;
    this.scene.remove(z.group);
    z.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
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

function sample(buf: Sample[], rt: number): Sample | null {
  if (buf.length === 0) return null;
  if (rt <= buf[0]!.t) return buf[0]!;
  const last = buf.length - 1;
  if (rt >= buf[last]!.t) return buf[last]!;
  for (let i = 0; i < last; i++) {
    const a = buf[i]!;
    const b = buf[i + 1]!;
    if (rt >= a.t && rt <= b.t) {
      const f = (rt - a.t) / Math.max(1e-3, b.t - a.t);
      return {
        t: rt,
        x: a.x + (b.x - a.x) * f,
        y: a.y + (b.y - a.y) * f,
        z: a.z + (b.z - a.z) * f,
        yaw: lerpAngle(a.yaw, b.yaw, f),
      };
    }
  }
  return buf[last]!;
}
