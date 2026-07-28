import * as THREE from 'three';
import type { AtlasResult } from '../mesh/TextureAtlas';
import { BLOCKS, Block } from '../blocks/registry';

const INSET = 0.001;

function tileRect(atlas: AtlasResult, tile: number): [number, number, number, number] {
  const col = tile % atlas.info.cols;
  const row = Math.floor(tile / atlas.info.cols);
  const u = 1 / atlas.info.cols;
  const v = 1 / atlas.info.rows;
  return [col * u + INSET, (col + 1) * u - INSET, row * v + INSET, (row + 1) * v - INSET];
}

/**
 * A small 3D representation of a block, held in the first-person hand.
 * Cubes get per-face atlas UVs; cross blocks (plants/candle) become a flat quad.
 * Lit with MeshLambertMaterial so the world sun / candle lights affect it.
 */
export function buildHeldItem(atlas: AtlasResult, block: Block): THREE.Object3D | null {
  const def = BLOCKS[block];
  if (!def || block === Block.Air) return null;

  if (def.renderType === 'cross') {
    const [uMin, uMax, vMin, vMax] = tileRect(atlas, def.textures.side);
    const geo = new THREE.PlaneGeometry(1, 1);
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    // plane verts: TL, TR, BL, BR
    uv.setXY(0, uMin, vMin);
    uv.setXY(1, uMax, vMin);
    uv.setXY(2, uMin, vMax);
    uv.setXY(3, uMax, vMax);
    uv.needsUpdate = true;
    const mat = new THREE.MeshLambertMaterial({
      map: atlas.texture,
      transparent: true,
      alphaTest: 0.5,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 2;
    return mesh;
  }

  // a slab in hand reads as a slab; the rest keep the cube (a stair or a fence carved into
  // the viewmodel is a lot of geometry for something you see edge-on)
  const geo = def.renderType === 'slab' ? new THREE.BoxGeometry(1, 0.5, 1) : new THREE.BoxGeometry(1, 1, 1);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  // BoxGeometry face order: +X, -X, +Y, -Y, +Z, -Z
  const faceTile = [def.textures.side, def.textures.side, def.textures.top, def.textures.bottom, def.textures.side, def.textures.side];
  for (let f = 0; f < 6; f++) {
    const [uMin, uMax, vMin, vMax] = tileRect(atlas, faceTile[f]!);
    const b = f * 4;
    uv.setXY(b + 0, uMin, vMin);
    uv.setXY(b + 1, uMax, vMin);
    uv.setXY(b + 2, uMin, vMax);
    uv.setXY(b + 3, uMax, vMax);
  }
  uv.needsUpdate = true;
  const mat = new THREE.MeshLambertMaterial({
    map: atlas.texture,
    transparent: def.transparent,
    alphaTest: def.transparent ? 0.5 : 0,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  return mesh;
}
