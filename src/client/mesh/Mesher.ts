import { CHUNK_SIZE } from '../world/coords';
import {
  FENCE_NX,
  FENCE_NZ,
  FENCE_PX,
  FENCE_PZ,
  SHAPE_SLOTS,
  SHAPE_STATE_MASK,
  ShapeKind,
  ShapeSource,
} from '../../shared/blockShapes';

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
  /** 1 = full opaque CUBE: blocks light, occludes AO, hides a neighbour's whole face */
  opaque: Uint8Array;
  /** 1 = the texture is opaque, whatever the shape (bucket choice, not culling) */
  opaqueMaterial: Uint8Array;
  /** render bucket: 0 opaque, 1 transparent, 2 cutout, 3 emissive */
  bucket: Uint8Array;
  transparent: Uint8Array;
  renderType: Uint8Array; // ShapeKind: 0 cube, 1 cross, 2 slab, 3 stairs, 4 fence
  emissive: Uint8Array; // 1 = full-bright light source
  tileTop: Uint16Array;
  tileBottom: Uint16Array;
  tileSide: Uint16Array;
  // shape tables (see shared/blockShapes.ts)
  shapeSource: Uint8Array;
  shapeIndex: Uint16Array;
  boxOffset: Uint32Array;
  boxes: Uint8Array;
  boxFaceMask: Uint8Array;
  /** what this shape covers on each cell face: (u0,v0,u1,v1) in sixteenths */
  shapeFaceRect: Uint8Array;
  /** 1 when that coverage really IS a solid rectangle (an L must not claim its notch) */
  shapeFaceExact: Uint8Array;
  connects: Uint8Array;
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

/** opposing face index, for asking a neighbour whether it covers the face we share */
const OPP = [1, 0, 3, 2, 5, 4];
/** axis each face lies on, and whether it is the positive side of that axis */
const FACE_AXIS = [0, 0, 1, 1, 2, 2];
const FACE_POS = [true, false, true, false, true, false];
/** the two axes spanning each face — must match blockShapes.ts's rasterisation order */
const FACE_SPAN: [number, number][] = [[1, 2], [1, 2], [0, 2], [0, 2], [0, 1], [0, 1]];
/** sixteenths → 0..1, so the inner loop never divides */
const F16 = [
  0, 1 / 16, 2 / 16, 3 / 16, 4 / 16, 5 / 16, 6 / 16, 7 / 16, 8 / 16, 9 / 16, 10 / 16, 11 / 16, 12 / 16, 13 / 16,
  14 / 16, 15 / 16, 1,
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

  /**
   * Which of the 4 horizontal neighbours a fence links to. Derived here rather than stored
   * in the block's state: storing it would mean an edit to one cell has to write state into
   * up to four others — four more save records, four more dirty chunks, four more chances
   * for two machines to disagree. The padded volume already carries exactly the skirt this
   * needs.
   */
  const fenceMask = (px: number, py: number, pz: number): number => {
    const linked = (qx: number, qy: number, qz: number): boolean => {
      const nb = volume[padIndex(qx, qy, qz)]!;
      return tables.connects[nb] === 1 || tables.opaque[nb] === 1;
    };
    let m = 0;
    if (linked(px + 1, py, pz)) m |= FENCE_PX;
    if (linked(px - 1, py, pz)) m |= FENCE_NX;
    if (linked(px, py, pz + 1)) m |= FENCE_PZ;
    if (linked(px, py, pz - 1)) m |= FENCE_NZ;
    return m;
  };

  for (let pz = 1; pz <= CHUNK_SIZE; pz++) {
    for (let py = 1; py <= CHUNK_SIZE; py++) {
      for (let px = 1; px <= CHUNK_SIZE; px++) {
        const selfIdx = padIndex(px, py, pz);
        const id = volume[selfIdx];
        if (id === 0) continue;

        const kind = tables.renderType[id];
        if (kind === ShapeKind.Cross) {
          const isEmissive = tables.emissive[id] === 1;
          emitCross(px, py, pz, id, isEmissive ? emissiveB : cutoutB, isEmissive);
          continue;
        }

        const selfOpaqueMat = tables.opaqueMaterial[id] === 1;
        const selfTransparent = tables.transparent[id] === 1;
        const bucket = tables.bucket[id];
        const target = bucket === 0 ? opaqueB : bucket === 1 ? transB : bucket === 2 ? cutoutB : emissiveB;

        // one generalised path: a full cube is simply a shape with one 0..16 box
        const sel =
          tables.shapeSource[id] === ShapeSource.FenceMask
            ? fenceMask(px, py, pz)
            : (stateVol ? stateVol[selfIdx]! : 0) & SHAPE_STATE_MASK;
        const shape = tables.shapeIndex[id! * SHAPE_SLOTS + sel]!;
        const boxStart = tables.boxOffset[shape]!;
        const boxEnd = tables.boxOffset[shape + 1]!;

        for (let bi = boxStart; bi < boxEnd; bi++) {
          const bo = bi * 6;
          const bMin = [tables.boxes[bo]!, tables.boxes[bo + 1]!, tables.boxes[bo + 2]!];
          const bMax = [tables.boxes[bo + 3]!, tables.boxes[bo + 4]!, tables.boxes[bo + 5]!];
          const sibMask = tables.boxFaceMask[bi]!;

        for (let f = 0; f < 6; f++) {
          // a sibling box of this same shape sits flush against this face (the stair
          // step's underside, a fence rail's end inside the post) — precomputed, free
          if ((sibMask >> f) & 1) continue;

          const face = FACES[f]!;
          const [nx, ny, nz] = face.n;
          const axis = FACE_AXIS[f]!;
          /**
           * Only a face lying exactly on the cell boundary can be hidden by a neighbour.
           * An interior face (a slab's top at 8/16, a fence post's side at 6/16) has no
           * neighbour to hide behind and is always drawn.
           */
          const onBoundary = FACE_POS[f] ? bMax[axis] === 16 : bMin[axis] === 0;
          let airX = px;
          let airY = py;
          let airZ = pz;

          if (onBoundary) {
            const nbIdx = padIndex(px + nx, py + ny, pz + nz);
            const nbId = volume[nbIdx]!;
            /**
             * Drop this face only when the neighbour PROVABLY covers the rectangle this box
             * occupies on the shared cell face, and its coverage is an EXACT rectangle — the
             * bounding box of an L-shaped coverage would claim the notch and punch a visible
             * hole. For two full cubes this reduces to the old `!nbOpaque`, which is why
             * p1-format's exact quad counts still hold.
             *
             * Containment rather than "covers the whole cell face" is what lets a slab floor
             * cull its own seams: neighbouring bottom slabs present each other the identical
             * y 0..8 rectangle.
             */
            const nbSel = (stateVol ? stateVol[nbIdx]! : 0) & SHAPE_STATE_MASK;
            const nbShape = tables.shapeIndex[nbId * SHAPE_SLOTS + nbSel]!;
            const [sa, sb] = FACE_SPAN[f]!;
            const r = (nbShape * 6 + OPP[f]!) * 4;
            const nbCovers =
              tables.opaqueMaterial[nbId] === 1 &&
              tables.shapeFaceExact[nbShape * 6 + OPP[f]!] === 1 &&
              tables.shapeFaceRect[r]! <= bMin[sa]! &&
              tables.shapeFaceRect[r + 1]! <= bMin[sb]! &&
              tables.shapeFaceRect[r + 2]! >= bMax[sa]! &&
              tables.shapeFaceRect[r + 3]! >= bMax[sb]!;

            // opaque shows against anything that doesn't cover it; transparent also hides
            // against its own kind (no internal water faces)
            let render: boolean;
            if (selfOpaqueMat) render = !nbCovers;
            else if (selfTransparent) render = !nbCovers && nbId !== id;
            else render = false;
            if (!render) continue;

            airX = px + nx;
            airY = py + ny;
            airZ = pz + nz;
          } else if (!selfOpaqueMat && !selfTransparent) {
            continue;
          }

          const tile = ny === 1 ? tables.tileTop[id] : ny === -1 ? tables.tileBottom[id] : tables.tileSide[id];
          const col = tile % atlas.cols;
          const row = Math.floor(tile / atlas.cols);
          const uMin = col * tileU + UV_INSET;
          const uMax = (col + 1) * tileU - UV_INSET;
          const vMin = row * tileV + UV_INSET;
          const vMax = (row + 1) * tileV - UV_INSET;
          const shade = FACE_SHADE[f]!;

          // flat (Fast) lighting: one light sample per face, shared by all 4 verts
          const flatSky = skyAt(airX, airY, airZ) * INV_LIGHT;
          const flatBlk = blkAt(airX, airY, airZ) * INV_LIGHT;

          const base = target.positions.length / 3;
          const ao = [0, 0, 0, 0];

          for (let c = 0; c < 4; c++) {
            const off = face.corners[c]!;
            // the corner selectors pick which END of the box to take on each axis, so the
            // cube path is the same code with the box at 0..16
            const ox = F16[off[0]! ? bMax[0]! : bMin[0]!]!;
            const oy = F16[off[1]! ? bMax[1]! : bMin[1]!]!;
            const oz = F16[off[2]! ? bMax[2]! : bMin[2]!]!;

            // world/chunk-local position (px is padded → subtract 1)
            target.positions.push(px - 1 + ox, py - 1 + oy, pz - 1 + oz);

            /**
             * UV (Y maps to vertical for side faces; flipY=false on the atlas).
             * Substituting the box fraction for the old 0/1 corner gives BOX MAPPING for
             * free: a bottom slab's side spans V [mid, vMax] — the bottom half of the tile
             * at 1:1 texel density — instead of squashing the whole tile into half a face.
             */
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

            if (!smooth || !onBoundary) {
              /**
               * Fast mode, or an interior face. An interior face is not on the ±1 cell
               * lattice, so corner taps would pull occlusion from blocks a cell and a half
               * away — a hard shadow across a fence post from a wall behind it. Own-cell
               * light with no occlusion is deterministic and correct-looking.
               */
              target.color.push(smooth ? shade * AO_LEVELS[3]! : shade, flatSky, flatBlk);
              continue;
            }

            /**
             * The two edge neighbours + the corner, all on the air side of this face.
             *
             * A vertex only has a neighbour in a direction if it actually sits ON that cell
             * boundary. A bottom slab's side face has its top edge at y = 0.5, halfway up the
             * cell — reaching to ±1 from there would sample a block a cell and a half away and
             * paint a hard shadow band across the slab's middle. Offset 0 makes the tap land
             * back on the face's own air cell: air never occludes, and re-averaging the same
             * light value leaves the result unchanged. Whole-cell corners (0 or 1, i.e. every
             * full cube) still give ±1 exactly as before.
             */
            const step = (frac: number): number => (frac === 1 ? 1 : frac === 0 ? -1 : 0);
            const su = step(face.uAxis === 0 ? ox : face.uAxis === 1 ? oy : oz);
            const sv = step(face.vAxis === 0 ? ox : face.vAxis === 1 ? oy : oz);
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
          if (!smooth || !onBoundary || ao[0]! + ao[2]! > ao[1]! + ao[3]!) {
            target.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
          } else {
            target.index.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
          }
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
