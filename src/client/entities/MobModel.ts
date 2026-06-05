import * as THREE from 'three';

export type SpeciesId = 'pig' | 'cow' | 'sheep' | 'chicken';

export interface MobModelResult {
  group: THREE.Group;
  /** leg pivot groups, swung by Mob during walking */
  legs: THREE.Object3D[];
}

export interface SpeciesConfig {
  id: SpeciesId;
  halfWidth: number;
  height: number;
  speed: number; // blocks/sec while wandering
}

export const SPECIES: Record<SpeciesId, SpeciesConfig> = {
  pig: { id: 'pig', halfWidth: 0.32, height: 0.85, speed: 1.4 },
  cow: { id: 'cow', halfWidth: 0.4, height: 1.3, speed: 1.2 },
  sheep: { id: 'sheep', halfWidth: 0.4, height: 1.2, speed: 1.2 },
  chicken: { id: 'chicken', halfWidth: 0.22, height: 0.7, speed: 1.6 },
};

export const SPECIES_IDS: SpeciesId[] = ['pig', 'cow', 'sheep', 'chicken'];

function box(w: number, h: number, d: number, color: number): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
  mesh.castShadow = false;
  return mesh;
}

/** A leg whose pivot is at the hip (top), so rotating it swings the foot. */
function leg(w: number, h: number, d: number, color: number, x: number, z: number): THREE.Group {
  const pivot = new THREE.Group();
  pivot.position.set(x, h, z); // hip at leg top
  const mesh = box(w, h, d, color);
  mesh.position.y = -h / 2;
  pivot.add(mesh);
  return pivot;
}

/** Builds a blocky animal. Local +Z is the facing direction (head at +Z). */
export function buildMobModel(species: SpeciesId): MobModelResult {
  const group = new THREE.Group();
  const legs: THREE.Object3D[] = [];

  const quadruped = (
    legH: number,
    legW: number,
    bodyW: number,
    bodyH: number,
    bodyD: number,
    bodyColor: number,
    headColor: number,
    headSize: number,
    legColor: number,
  ): void => {
    const lx = bodyW / 2 - legW / 2;
    const lz = bodyD / 2 - legW / 2;
    for (const [x, z] of [[lx, lz], [-lx, lz], [lx, -lz], [-lx, -lz]] as const) {
      const l = leg(legW, legH, legW, legColor, x, z);
      group.add(l);
      legs.push(l);
    }
    const body = box(bodyW, bodyH, bodyD, bodyColor);
    body.position.y = legH + bodyH / 2;
    group.add(body);

    const head = box(headSize, headSize, headSize, headColor);
    head.position.set(0, legH + bodyH * 0.7, bodyD / 2 + headSize / 2 - 0.02);
    group.add(head);
    group.userData.head = head;
  };

  switch (species) {
    case 'pig': {
      quadruped(0.25, 0.18, 0.55, 0.42, 0.85, 0xefa3a8, 0xefa3a8, 0.4, 0xe08a90);
      const snout = box(0.2, 0.16, 0.08, 0xd97c84);
      const head = group.userData.head as THREE.Mesh;
      snout.position.set(0, head.position.y - 0.04, head.position.z + 0.22);
      group.add(snout);
      break;
    }
    case 'cow': {
      quadruped(0.45, 0.18, 0.7, 0.55, 1.0, 0x4b3526, 0x4b3526, 0.45, 0x3c2a1e);
      // white belly patch + muzzle
      const patch = box(0.72, 0.3, 0.5, 0xe8e2d6);
      patch.position.set(0, 0.45 + 0.2, -0.1);
      group.add(patch);
      const head = group.userData.head as THREE.Mesh;
      const muzzle = box(0.3, 0.2, 0.1, 0xd9c2b0);
      muzzle.position.set(0, head.position.y - 0.06, head.position.z + 0.24);
      group.add(muzzle);
      for (const sx of [-0.18, 0.18]) {
        const horn = box(0.07, 0.07, 0.07, 0xf2efe2);
        horn.position.set(sx, head.position.y + 0.26, head.position.z - 0.05);
        group.add(horn);
      }
      break;
    }
    case 'sheep': {
      quadruped(0.4, 0.16, 0.7, 0.62, 0.9, 0xeeeae2, 0xd8c2a8, 0.4, 0x6b5d4f);
      break;
    }
    case 'chicken': {
      const legH = 0.22;
      const legW = 0.07;
      for (const x of [-0.09, 0.09]) {
        const l = leg(legW, legH, legW, 0xe0a92e, x, -0.02);
        group.add(l);
        legs.push(l);
      }
      const body = box(0.3, 0.34, 0.42, 0xf2f2f2);
      body.position.y = legH + 0.17;
      group.add(body);
      const head = box(0.22, 0.24, 0.22, 0xf2f2f2);
      head.position.set(0, legH + 0.42, 0.18);
      group.add(head);
      group.userData.head = head;
      const beak = box(0.1, 0.08, 0.1, 0xe0a92e);
      beak.position.set(0, legH + 0.4, 0.32);
      group.add(beak);
      const comb = box(0.08, 0.1, 0.18, 0xd23b3b);
      comb.position.set(0, legH + 0.56, 0.18);
      group.add(comb);
      break;
    }
  }

  return { group, legs };
}
