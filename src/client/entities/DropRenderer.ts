// Draws ground items as INSTANCED geometry — one draw call per item type, not per item.
//
// The obvious implementation (a THREE.Mesh per drop, like core/Particles.ts) costs a draw
// call and a geometry per item; 200 items after a cave-in would cost more than the terrain
// around them. Instead each item type gets one InstancedMesh whose per-instance matrix
// carries the spin and bob, and whose per-instance colour carries the baked voxel light.

import * as THREE from 'three';
import { BLOCKS, type Block } from '../blocks/registry';
import type { AtlasResult } from '../mesh/TextureAtlas';
import { blockForItem, type ItemId } from '../../shared/items';
import { COLLECT_SEC, MAX_DROPS, type ItemDrop } from './ItemDrops';

const SIZE = 0.28; // edge length of the little cube
const SPIN_RAD_PER_SEC = 1.1;
const BOB_AMPLITUDE = 0.06;
const BOB_RAD_PER_SEC = 2.6;
/** Warm tint for block light, matching the terrain shader's uBlockColor. */
const BLOCK_LIGHT_TINT = new THREE.Color(1.0, 0.86, 0.65);

interface Batch {
  mesh: THREE.InstancedMesh;
  used: number;
}

/** Baked light at a cell, 0..15 each. */
export interface LightProbe {
  getSkyLight(x: number, y: number, z: number): number;
  getBlockLight(x: number, y: number, z: number): number;
}

function setFaceUV(uv: THREE.BufferAttribute, face: number, u0: number, u1: number, v0: number, v1: number): void {
  const b = face * 4;
  uv.setXY(b + 0, u0, v0);
  uv.setXY(b + 1, u1, v0);
  uv.setXY(b + 2, u0, v1);
  uv.setXY(b + 3, u1, v1);
}

export class DropRenderer {
  private readonly batches = new Map<ItemId, Batch>();
  private readonly material: THREE.MeshBasicMaterial;
  private readonly mat4 = new THREE.Matrix4();
  private readonly quat = new THREE.Quaternion();
  private readonly pos = new THREE.Vector3();
  private readonly scl = new THREE.Vector3();
  private readonly col = new THREE.Color();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(
    private readonly scene: THREE.Scene,
    private readonly atlas: AtlasResult,
  ) {
    this.material = new THREE.MeshBasicMaterial({
      map: atlas.texture,
      // REQUIRED: three only multiplies `instanceColor` into the fragment when USE_COLOR
      // is defined, which comes from vertexColors. Without it the per-drop light is
      // computed and then thrown away.
      vertexColors: true,
      alphaTest: 0.5, // lets cross-shaped blocks (flowers) keep their cut-out edges
    });
  }

  /** Position/orient every live drop. Call once per frame. */
  sync(drops: ItemDropIterable, light: LightProbe, skyTint: THREE.Color, minLight: number, timeSec: number): void {
    for (const b of this.batches.values()) b.used = 0;

    drops.forEach((d) => {
      const batch = this.batchFor(d.item);
      if (!batch || batch.used >= MAX_DROPS) return;
      const i = batch.used++;

      // scale to nothing as it flies into the player, so a pickup reads as absorbed
      const collectT = d.collecting > 0 ? Math.max(0, d.collecting / COLLECT_SEC) : 1;
      const bob = Math.sin(d.age * BOB_RAD_PER_SEC) * BOB_AMPLITUDE;
      this.pos.set(d.position.x, d.position.y + SIZE * 0.5 + bob, d.position.z);
      this.quat.setFromAxisAngle(this.up, timeSec * SPIN_RAD_PER_SEC + d.age);
      this.scl.setScalar(collectT);
      this.mat4.compose(this.pos, this.quat, this.scl);
      batch.mesh.setMatrixAt(i, this.mat4);

      // light it like the terrain it is sitting on, not like a scene-lit mob
      const bx = Math.floor(d.position.x);
      const by = Math.floor(d.position.y);
      const bz = Math.floor(d.position.z);
      const sky = light.getSkyLight(bx, by, bz) / 15;
      const blk = light.getBlockLight(bx, by, bz) / 15;
      this.col.setRGB(
        Math.max(minLight, skyTint.r * sky, BLOCK_LIGHT_TINT.r * blk),
        Math.max(minLight, skyTint.g * sky, BLOCK_LIGHT_TINT.g * blk),
        Math.max(minLight, skyTint.b * sky, BLOCK_LIGHT_TINT.b * blk),
      );
      batch.mesh.setColorAt(i, this.col);
    });

    for (const b of this.batches.values()) {
      b.mesh.count = b.used;
      b.mesh.visible = b.used > 0;
      b.mesh.instanceMatrix.needsUpdate = true;
      if (b.mesh.instanceColor) b.mesh.instanceColor.needsUpdate = true;
    }
  }

  clear(): void {
    for (const b of this.batches.values()) {
      b.used = 0;
      b.mesh.count = 0;
      b.mesh.visible = false;
    }
  }

  dispose(): void {
    for (const b of this.batches.values()) {
      this.scene.remove(b.mesh);
      b.mesh.geometry.dispose();
    }
    this.batches.clear();
    this.material.dispose();
  }

  private batchFor(item: ItemId): Batch | null {
    const found = this.batches.get(item);
    if (found) return found;
    const block = blockForItem(item);
    if (block === null) return null;
    const geo = this.buildGeometry(block);
    const mesh = new THREE.InstancedMesh(geo, this.material, MAX_DROPS);
    mesh.count = 0;
    // the bounding sphere is the unit box at the origin, so three would cull the whole
    // batch as soon as the player walked away from world (0,0,0)
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, this.col.setScalar(1)); // allocate instanceColor up front
    this.scene.add(mesh);
    const batch: Batch = { mesh, used: 0 };
    this.batches.set(item, batch);
    return batch;
  }

  /** A little cube carrying this block's atlas tiles on the right faces. */
  private buildGeometry(block: Block): THREE.BufferGeometry {
    const geo = new THREE.BoxGeometry(SIZE, SIZE, SIZE);
    const def = BLOCKS[block];
    const { cols, rows } = this.atlas.info;
    const tu = 1 / cols;
    const tv = 1 / rows;
    const inset = tu * 0.02; // keep the sampler off the neighbouring tile
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    // BoxGeometry face order: +X, -X, +Y, -Y, +Z, -Z
    const tiles = def
      ? [def.textures.side, def.textures.side, def.textures.top, def.textures.bottom, def.textures.side, def.textures.side]
      : [0, 0, 0, 0, 0, 0];
    for (let f = 0; f < 6; f++) {
      const t = tiles[f]!;
      const u0 = (t % cols) * tu;
      const v0 = Math.floor(t / cols) * tv;
      setFaceUV(uv, f, u0 + inset, u0 + tu - inset, v0 + inset, v0 + tv - inset);
    }
    uv.needsUpdate = true;
    // vertexColors reads this attribute; without it WebGL supplies (0,0,0) and every
    // drop renders pure black
    const white = new Float32Array(geo.getAttribute('position').count * 3).fill(1);
    geo.setAttribute('color', new THREE.BufferAttribute(white, 3));
    return geo;
  }
}

/** Just the part of ItemDropManager the renderer needs. */
export interface ItemDropIterable {
  forEach(fn: (d: ItemDrop) => void): void;
}
