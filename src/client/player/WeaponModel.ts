// Simple blocky first-person weapon models, one per shop weapon type. Held in the
// fist (heldPivot) like a block, so they use the same viewmodel material treatment as
// HeldItem (Lambert, depthTest/Write off, renderOrder 2 — can't z-fight the world).

import * as THREE from 'three';
import type { WeaponType } from '../../shared/protocol';

const STEEL = 0xc2cad6;
const IRON = 0x9aa3b0;
const WOOD = 0x7a5a36;
const DARK = 0x3a3f47;

function part(w: number, h: number, d: number, color: number, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshLambertMaterial({ color, depthTest: false, depthWrite: false }),
  );
  m.position.set(x, y, z);
  m.renderOrder = 2;
  return m;
}

/** A small blocky model for a held weapon (centred near the fist, ~1.4 tall). */
export function buildWeaponModel(type: WeaponType): THREE.Object3D {
  const g = new THREE.Group();
  if (type === 'axe') {
    g.add(part(0.16, 1.3, 0.16, WOOD, 0, 0.15, 0)); // haft
    g.add(part(0.5, 0.5, 0.18, IRON, 0.28, 0.7, 0)); // head
    g.add(part(0.16, 0.5, 0.22, DARK, 0.28, 0.7, 0)); // head inner band
  } else if (type === 'spear') {
    g.add(part(0.12, 1.7, 0.12, WOOD, 0, 0.1, 0)); // long shaft
    g.add(part(0.22, 0.4, 0.22, STEEL, 0, 1.05, 0)); // tip base
    g.add(part(0.1, 0.28, 0.1, STEEL, 0, 1.35, 0)); // point
  } else {
    // sword
    g.add(part(0.18, 0.95, 0.1, STEEL, 0, 0.65, 0)); // blade
    g.add(part(0.55, 0.16, 0.18, DARK, 0, 0.12, 0)); // crossguard
    g.add(part(0.16, 0.4, 0.16, WOOD, 0, -0.15, 0)); // grip
  }
  return g;
}
