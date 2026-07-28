// Draws the night monsters. Blocky Minecraft-ish models, one THREE.Group per live mob,
// recycled from a pool so a horde does not churn geometry every time one despawns.
//
// The population is capped at 16 (6 on mobile), so per-mob objects are affordable here in
// a way they are not for item drops — and a zombie needs swinging arms and legs, which an
// InstancedMesh cannot give without a custom shader.

import * as THREE from 'three';
import { HOSTILE_STATS, type HostileKind } from '../../shared/mobs';
import type { Hostile } from './HostileMobs';

const ZOMBIE_SKIN = 0x4f7a4a;
const ZOMBIE_SHIRT = 0x3a6ea8;
const ZOMBIE_LEGS = 0x2f3f6b;
const SPIDER_BODY = 0x2b2320;
const SPIDER_EYE = 0xd8463c;

interface MobView {
  group: THREE.Group;
  limbs: THREE.Object3D[];
  kind: HostileKind;
  inUse: boolean;
}

function box(w: number, h: number, d: number, color: number): THREE.Mesh {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
}

/** A limb whose pivot sits at the top, so rotating it swings the far end. */
function limb(w: number, h: number, d: number, color: number, x: number, y: number, z: number): THREE.Group {
  const pivot = new THREE.Group();
  pivot.position.set(x, y, z);
  const mesh = box(w, h, d, color);
  mesh.position.y = -h / 2;
  pivot.add(mesh);
  return pivot;
}

function buildZombie(): MobView {
  const group = new THREE.Group();
  const legH = 0.75;
  const bodyH = 0.6;

  const body = box(0.5, bodyH, 0.26, ZOMBIE_SHIRT);
  body.position.y = legH + bodyH / 2;
  const head = box(0.45, 0.45, 0.45, ZOMBIE_SKIN);
  head.position.y = legH + bodyH + 0.22;

  // arms out in front — the zombie silhouette
  const armL = limb(0.18, 0.6, 0.18, ZOMBIE_SKIN, -0.34, legH + bodyH, 0);
  const armR = limb(0.18, 0.6, 0.18, ZOMBIE_SKIN, 0.34, legH + bodyH, 0);
  armL.rotation.x = -Math.PI / 2;
  armR.rotation.x = -Math.PI / 2;
  const legL = limb(0.2, legH, 0.2, ZOMBIE_LEGS, -0.13, legH, 0);
  const legR = limb(0.2, legH, 0.2, ZOMBIE_LEGS, 0.13, legH, 0);

  group.add(body, head, armL, armR, legL, legR);
  return { group, limbs: [legL, legR], kind: 'zombie', inUse: false };
}

function buildSpider(): MobView {
  const group = new THREE.Group();
  const body = box(0.7, 0.4, 0.5, SPIDER_BODY);
  body.position.y = 0.42;
  const head = box(0.4, 0.34, 0.36, SPIDER_BODY);
  head.position.set(0, 0.44, -0.42);
  const eyeL = box(0.09, 0.09, 0.05, SPIDER_EYE);
  eyeL.position.set(-0.1, 0.5, -0.6);
  const eyeR = box(0.09, 0.09, 0.05, SPIDER_EYE);
  eyeR.position.set(0.1, 0.5, -0.6);

  const legs: THREE.Object3D[] = [];
  for (let i = 0; i < 4; i++) {
    const z = -0.2 + i * 0.14;
    const l = limb(0.08, 0.42, 0.08, SPIDER_BODY, -0.36, 0.44, z);
    const r = limb(0.08, 0.42, 0.08, SPIDER_BODY, 0.36, 0.44, z);
    l.rotation.z = 0.6;
    r.rotation.z = -0.6;
    legs.push(l, r);
    group.add(l, r);
  }
  group.add(body, head, eyeL, eyeR);
  return { group, limbs: legs, kind: 'spider', inUse: false };
}

export class HostileRenderer {
  private readonly views = new Map<number, MobView>();
  private readonly free: MobView[] = [];

  constructor(private readonly scene: THREE.Scene) {}

  /** Position/animate every live mob; recycle the views of those that died. */
  sync(mobs: { forEach: (fn: (h: Hostile) => void) => void }): void {
    for (const v of this.views.values()) v.inUse = false;

    mobs.forEach((h) => {
      let view = this.views.get(h.id);
      if (!view || view.kind !== h.kind) {
        if (view) this.release(h.id, view);
        view = this.acquire(h.kind);
        this.views.set(h.id, view);
      }
      view.inUse = true;
      view.group.position.set(h.position.x, h.position.y, h.position.z);
      view.group.rotation.y = h.yaw;

      // walk cycle scaled by actual speed, plus a red flash while hurt
      const speed = Math.hypot(h.velocity.x, h.velocity.z);
      const swing = Math.sin(performance.now() * 0.008) * Math.min(0.9, speed * 0.25);
      for (let i = 0; i < view.limbs.length; i++) {
        const l = view.limbs[i]!;
        if (h.kind === 'zombie') l.rotation.x = i % 2 === 0 ? swing : -swing;
        else l.rotation.x = (i % 2 === 0 ? swing : -swing) * 0.5;
      }
      const hurt = h.hurtCooldown > 0 || h.burning > 0;
      view.group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          const m = o.material as THREE.MeshLambertMaterial;
          if (m.emissive) m.emissive.setHex(hurt ? 0x661111 : 0x000000);
        }
      });
    });

    for (const [id, v] of [...this.views]) if (!v.inUse) this.release(id, v);
  }

  clear(): void {
    for (const [id, v] of [...this.views]) this.release(id, v);
  }

  private acquire(kind: HostileKind): MobView {
    const idx = this.free.findIndex((v) => v.kind === kind);
    if (idx >= 0) {
      const v = this.free.splice(idx, 1)[0]!;
      v.group.visible = true;
      this.scene.add(v.group);
      return v;
    }
    const v = kind === 'spider' ? buildSpider() : buildZombie();
    v.group.name = `hostile:${HOSTILE_STATS[kind].name}`;
    this.scene.add(v.group);
    return v;
  }

  private release(id: number, v: MobView): void {
    this.scene.remove(v.group);
    v.inUse = false;
    this.views.delete(id);
    this.free.push(v); // keep the geometry; a fresh horde reuses it
  }
}
