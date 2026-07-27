import { CHUNK_SIZE } from '../world/coords';

/** Padded volume edge length: chunk + 1 block of neighbour data on each side. */
export const PAD = CHUNK_SIZE + 2; // 18
export const PADDED_VOLUME = PAD * PAD * PAD;

function padIndex(px: number, py: number, pz: number): number {
  return px + py * PAD + pz * PAD * PAD;
}

export interface MeshArrays {
  positions: Float32Array;
  uv: Float32Array;
  color: Float32Array;
  index: Uint32Array;
}

export interface ChunkMeshResult {
  opaque: MeshArrays | null;
  transparent: MeshArrays | null;
  /** alpha-tested cross billboards (plants) */
  cutout: MeshArrays | null;
  /** full-bright cross billboards (candles / light sources) */
  emissive: MeshArrays | null;
}

export interface MesherTables {
  opaque: Uint8Array;
  transparent: Uint8Array;
  renderType: Uint8Array; // 0 cube, 1 cross
  emissive: Uint8Array; // 1 = full-bright light source
  tileTop: Uint16Array;
  tileBottom: Uint16Array;
  tileSide: Uint16Array;
}

export interface AtlasInfo {
  cols: number;
  rows: number;
}

// Face order: 0 +X, 1 -X, 2 +Y, 3 -Y, 4 +Z, 5 -Z
// corners are CCW seen from outside (u × v = n) → correct front-face winding.
interface Face {
  n: [number, number, number];
  corners: [number, number, number][]; // 4 corner offsets (0/1)
  uAxis: number;
  vAxis: number;
}

const FACES: Face[] = [
  { n: [1, 0, 0], corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], uAxis: 1, vAxis: 2 },
  { n: [-1, 0, 0], corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], uAxis: 2, vAxis: 1 },
  { n: [0, 1, 0], corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], uAxis: 2, vAxis: 0 },
  { n: [0, -1, 0], corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], uAxis: 0, vAxis: 2 },
  { n: [0, 0, 1], corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], uAxis: 0, vAxis: 1 },
  { n: [0, 0, -1], corners: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]], uAxis: 1, vAxis: 0 },
];

// per-face base shading (top brightest, bottom darkest) — PLAN Phase 1 "baked shade"
const FACE_SHADE = [0.82, 0.82, 1.0, 0.5, 0.72, 0.72];
// ambient occlusion brightness for ao 0..3
const AO_LEVELS = [0.45, 0.65, 0.82, 1.0];
const UV_INSET = 0.002;
const INV_LIGHT = 1 / 15; // light level 0..15 → 0..1

interface Builder {
  positions: number[];
  uv: number[];
  color: number[];
  index: number[];
}

function newBuilder(): Builder {
  return { positions: [], uv: [], color: [], index: [] };
}

function finalize(b: Builder): MeshArrays | null {
  if (b.index.length === 0) return null;
  return {
    positions: new Float32Array(b.positions),
    uv: new Float32Array(b.uv),
    color: new Float32Array(b.color),
    index: new Uint32Array(b.index),
  };
}

/**
 * Turn a padded voxel volume into render-ready geometry arrays.
 * Faces are emitted only where a block touches air/transparency (face culling).
 *
 * Lighting is baked into the vertex `color` attribute, reinterpreted by the
 * terrain shader as (r=ambient shade·AO, g=sky-light 0..1, b=block-light 0..1).
 * `smooth` = Fancy: per-vertex AO + averaged light; otherwise Fast: flat per face.
 */
export function buildChunkMesh(
  volume: Uint16Array,
  skyVol: Uint8Array,
  blockVol: Uint8Array,
  /**
   * Padded per-block state volume, or null when nothing in range is stateful.
   * Every block is stateless today, so this is always null — it exists so that adding
   * non-cube geometry (slabs, stairs, doors, wall torches) is a change to THIS file
   * only, not another pass over the chunk format, the save file and the worker protocol.
   */
  stateVol: Uint8Array | null,
  tables: MesherTables,
  atlas: AtlasInfo,
  smooth: boolean,
): ChunkMeshResult {
  void stateVol; // consumed in P5 (non-cube block shapes)
  const opaqueB = newBuilder();
  const transB = newBuilder();
  const cutoutB = newBuilder();
  const emissiveB = newBuilder();

  const tileU = 1 / atlas.cols;
  const tileV = 1 / atlas.rows;

  const occ = (px: number, py: number, pz: number): number => tables.opaque[volume[padIndex(px, py, pz)]] ?? 0;
  const skyAt = (px: number, py: number, pz: number): number => skyVol[padIndex(px, py, pz)]!;
  const blkAt = (px: number, py: number, pz: number): number => blockVol[padIndex(px, py, pz)]!;

  // two crossed billboards for plants — full cell height, alpha-tested
  const CROSS_QUADS: number[][][] = [
    [[0, 0, 0], [1, 0, 1], [1, 1, 1], [0, 1, 0]],
    [[0, 0, 1], [1, 0, 0], [1, 1, 0], [0, 1, 1]],
  ];
  const emitCross = (px: number, py: number, pz: number, id: number, target: Builder, fullBright: boolean): void => {
    const tile = tables.tileSide[id]!;
    const col = tile % atlas.cols;
    const row = Math.floor(tile / atlas.cols);
    const uMin = col * tileU + UV_INSET;
    const uMax = (col + 1) * tileU - UV_INSET;
    const vMin = row * tileV + UV_INSET;
    const vMax = (row + 1) * tileV - UV_INSET;
    const sky = skyAt(px, py, pz) * INV_LIGHT;
    const blk = blkAt(px, py, pz) * INV_LIGHT;
    const lx = px - 1;
    const ly = py - 1;
    const lz = pz - 1;
    for (const q of CROSS_QUADS) {
      const base = target.positions.length / 3;
      for (let i = 0; i < 4; i++) {
        const o = q[i]!;
        target.positions.push(lx + o[0]!, ly + o[1]!, lz + o[2]!);
        target.uv.push(i === 1 || i === 2 ? uMax : uMin, i < 2 ? vMax : vMin);
        if (fullBright) {
          target.color.push(1, 1, 1); // emissive (untinted, full bright)
        } else {
          const ambient = i < 2 ? 0.7 : 1.0; // plants darker at roots
          target.color.push(ambient, sky, blk);
        }
      }
      target.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  };

  for (let pz = 1; pz <= CHUNK_SIZE; pz++) {
    for (let py = 1; py <= CHUNK_SIZE; py++) {
      for (let px = 1; px <= CHUNK_SIZE; px++) {
        const id = volume[padIndex(px, py, pz)];
        if (id === 0) continue;

        if (tables.renderType[id] === 1) {
          const isEmissive = tables.emissive[id] === 1;
          emitCross(px, py, pz, id, isEmissive ? emissiveB : cutoutB, isEmissive);
          continue;
        }

        const selfOpaque = tables.opaque[id] === 1;
        const selfTransparent = tables.transparent[id] === 1;
        const target = selfOpaque ? opaqueB : transB;

        for (let f = 0; f < 6; f++) {
          const face = FACES[f]!;
          const [nx, ny, nz] = face.n;
          const nbId = volume[padIndex(px + nx, py + ny, pz + nz)];
          const nbOpaque = tables.opaque[nbId] === 1;

          // visibility: opaque shows against non-opaque; transparent shows against
          // air or a *different* transparent block (no internal water faces).
          let render: boolean;
          if (selfOpaque) render = !nbOpaque;
          else if (selfTransparent) render = !nbOpaque && nbId !== id;
          else render = false;
          if (!render) continue;

          const tile = ny === 1 ? tables.tileTop[id] : ny === -1 ? tables.tileBottom[id] : tables.tileSide[id];
          const col = tile % atlas.cols;
          const row = Math.floor(tile / atlas.cols);
          const uMin = col * tileU + UV_INSET;
          const uMax = (col + 1) * tileU - UV_INSET;
          const vMin = row * tileV + UV_INSET;
          const vMax = (row + 1) * tileV - UV_INSET;
          const shade = FACE_SHADE[f]!;

          const airX = px + nx;
          const airY = py + ny;
          const airZ = pz + nz;

          // flat (Fast) lighting: one light sample per face, shared by all 4 verts
          const flatSky = skyAt(airX, airY, airZ) * INV_LIGHT;
          const flatBlk = blkAt(airX, airY, airZ) * INV_LIGHT;

          const base = target.positions.length / 3;
          const ao = [0, 0, 0, 0];

          for (let c = 0; c < 4; c++) {
            const off = face.corners[c]!;
            const ox = off[0]!;
            const oy = off[1]!;
            const oz = off[2]!;

            // world/chunk-local position (px is padded → subtract 1)
            target.positions.push(px - 1 + ox, py - 1 + oy, pz - 1 + oz);

            // UV (Y maps to vertical for side faces; flipY=false on the atlas)
            let texU: number;
            let texV: number;
            if (ny !== 0) {
              texU = uMin + ox * (uMax - uMin);
              texV = vMin + oz * (vMax - vMin);
            } else if (nx !== 0) {
              texU = uMin + oz * (uMax - uMin);
              texV = vMax - oy * (vMax - vMin);
            } else {
              texU = uMin + ox * (uMax - uMin);
              texV = vMax - oy * (vMax - vMin);
            }
            target.uv.push(texU, texV);

            if (!smooth) {
              // Fast: face shade only, flat light
              target.color.push(shade, flatSky, flatBlk);
              continue;
            }

            // the two edge neighbours + the corner, all on the air side of this face
            const su = (face.uAxis === 0 ? ox : face.uAxis === 1 ? oy : oz) === 1 ? 1 : -1;
            const sv = (face.vAxis === 0 ? ox : face.vAxis === 1 ? oy : oz) === 1 ? 1 : -1;
            const ux = airX + (face.uAxis === 0 ? su : 0);
            const uy = airY + (face.uAxis === 1 ? su : 0);
            const uz = airZ + (face.uAxis === 2 ? su : 0);
            const vx = airX + (face.vAxis === 0 ? sv : 0);
            const vy = airY + (face.vAxis === 1 ? sv : 0);
            const vz = airZ + (face.vAxis === 2 ? sv : 0);
            const cx = ux + (face.vAxis === 0 ? sv : 0);
            const cy = uy + (face.vAxis === 1 ? sv : 0);
            const cz = uz + (face.vAxis === 2 ? sv : 0);

            // ambient occlusion from solid occupancy
            const s1 = occ(ux, uy, uz);
            const s2 = occ(vx, vy, vz);
            const cr = occ(cx, cy, cz);
            const level = s1 && s2 ? 0 : 3 - (s1 + s2 + cr);
            ao[c] = level;

            // smooth light: average over the non-opaque cells touching this corner
            let skySum = skyAt(airX, airY, airZ);
            let blkSum = blkAt(airX, airY, airZ);
            let cnt = 1;
            if (!s1) { skySum += skyAt(ux, uy, uz); blkSum += blkAt(ux, uy, uz); cnt++; }
            if (!s2) { skySum += skyAt(vx, vy, vz); blkSum += blkAt(vx, vy, vz); cnt++; }
            if (!cr) { skySum += skyAt(cx, cy, cz); blkSum += blkAt(cx, cy, cz); cnt++; }
            const inv = INV_LIGHT / cnt;
            target.color.push(shade * AO_LEVELS[level]!, skySum * inv, blkSum * inv);
          }

          // flip the split diagonal to avoid AO interpolation artifacts
          if (!smooth || ao[0]! + ao[2]! > ao[1]! + ao[3]!) {
            target.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
          } else {
            target.index.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
          }
        }
      }
    }
  }

  return {
    opaque: finalize(opaqueB),
    transparent: finalize(transB),
    cutout: finalize(cutoutB),
    emissive: finalize(emissiveB),
  };
}
