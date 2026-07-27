import * as THREE from 'three';
import type { World } from '../world/World';
import type { AtlasResult } from '../mesh/TextureAtlas';
import { BLOCKS, Block, isSolid } from '../blocks/registry';

const GRAVITY = 18;
const MAX_PARTICLES = 160;
const PER_BURST = 12;

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
  maxLife: number;
  size: number;
}

function setFaceUV(uv: THREE.BufferAttribute, face: number, u0: number, u1: number, v0: number, v1: number): void {
  const b = face * 4;
  uv.setXY(b + 0, u0, v0);
  uv.setXY(b + 1, u1, v0);
  uv.setXY(b + 2, u0, v1);
  uv.setXY(b + 3, u1, v1);
}

/**
 * Block-break "shatter" effect: a short-lived burst of small textured cubes,
 * each showing a random fragment of the broken block's texture. They tumble,
 * fall, land on solid ground, then shrink away. (One shared material, tiny
 * per-particle geometries, capped for performance.)
 */
export class Particles {
  private readonly active: Particle[] = [];
  private readonly material: THREE.MeshLambertMaterial;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: World,
    private readonly atlas: AtlasResult,
  ) {
    this.material = new THREE.MeshLambertMaterial({ map: atlas.texture });
  }

  /** Spawn a fragment burst for a block destroyed at (x,y,z).
   *  `want` lets mining emit a couple of dust flecks instead of a full shatter. */
  burst(x: number, y: number, z: number, blockId: Block, want = PER_BURST): void {
    const def = BLOCKS[blockId];
    if (!def) return;
    const tile = def.textures.side;
    const cols = this.atlas.info.cols;
    const rows = this.atlas.info.rows;
    const tu = 1 / cols;
    const tv = 1 / rows;
    const u0 = (tile % cols) * tu;
    const v0 = Math.floor(tile / cols) * tv;
    const fw = tu * 0.35;
    const fh = tv * 0.35;

    const count = Math.min(want, MAX_PARTICLES - this.active.length);
    for (let i = 0; i < count; i++) {
      const size = 0.09 + Math.random() * 0.07;
      const geo = new THREE.BoxGeometry(1, 1, 1);
      // a random sub-rect of the tile → looks like a chip off the block
      const su = u0 + Math.random() * (tu - fw);
      const sv = v0 + Math.random() * (tv - fh);
      const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
      for (let f = 0; f < 6; f++) setFaceUV(uv, f, su, su + fw, sv, sv + fh);
      uv.needsUpdate = true;

      const mesh = new THREE.Mesh(geo, this.material);
      mesh.scale.setScalar(size);
      mesh.position.set(x + 0.2 + Math.random() * 0.6, y + 0.2 + Math.random() * 0.6, z + 0.2 + Math.random() * 0.6);
      this.scene.add(mesh);

      this.active.push({
        mesh,
        vel: new THREE.Vector3((Math.random() - 0.5) * 4, 2 + Math.random() * 3, (Math.random() - 0.5) * 4),
        spin: new THREE.Vector3((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8),
        life: 0,
        maxLife: 0.5 + Math.random() * 0.35,
        size,
      });
    }
  }

  update(dt: number): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i]!;
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        this.active.splice(i, 1);
        continue;
      }

      p.vel.y -= GRAVITY * dt;
      const pos = p.mesh.position;
      // move with a simple landing check so fragments rest on the ground
      pos.x += p.vel.x * dt;
      pos.z += p.vel.z * dt;
      const ny = pos.y + p.vel.y * dt;
      if (p.vel.y < 0 && isSolid(this.world.getBlock(Math.floor(pos.x), Math.floor(ny), Math.floor(pos.z)))) {
        p.vel.set(p.vel.x * 0.4, 0, p.vel.z * 0.4);
        p.spin.multiplyScalar(0.3);
      } else {
        pos.y = ny;
      }

      p.mesh.rotation.x += p.spin.x * dt;
      p.mesh.rotation.y += p.spin.y * dt;
      p.mesh.rotation.z += p.spin.z * dt;

      // shrink out over the last third of life
      const t = p.life / p.maxLife;
      const s = p.size * (t > 0.66 ? 1 - (t - 0.66) / 0.34 : 1);
      p.mesh.scale.setScalar(Math.max(0.001, s));
    }
  }
}
