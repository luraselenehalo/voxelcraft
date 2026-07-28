import * as THREE from 'three';
import type { AtlasInfo } from './Mesher';
import { Tile } from '../blocks/registry';

const TILE_PX = 16;
const COLS = 8;
const ROWS = 8;

/** First atlas tile used by non-block items. Blocks occupy 0..29. */
export const ITEM_TILE_BASE = 30;
export const TILE_STICK = ITEM_TILE_BASE + 16;
export const TILE_COAL = ITEM_TILE_BASE + 17;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

export interface AtlasResult {
  texture: THREE.Texture;
  info: AtlasInfo;
  canvas: HTMLCanvasElement;
  tilePx: number;
}

/** Build a 4×4 procedural texture atlas. Tile draw order must match `Tile` ids. */
export function buildAtlas(): AtlasResult {
  const canvas = document.createElement('canvas');
  canvas.width = COLS * TILE_PX;
  canvas.height = ROWS * TILE_PX;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const tileOrigin = (tile: number): [number, number] => [(tile % COLS) * TILE_PX, Math.floor(tile / COLS) * TILE_PX];

  const px = (ox: number, oy: number, x: number, y: number, r: number, g: number, b: number, a = 1): void => {
    ctx.fillStyle = `rgba(${clamp255(r)},${clamp255(g)},${clamp255(b)},${a})`;
    ctx.fillRect(ox + x, oy + y, 1, 1);
  };

  // flat noisy fill
  const noise = (tile: number, r: number, g: number, b: number, vary: number, seed: number, a = 1): void => {
    const [ox, oy] = tileOrigin(tile);
    const rand = rng(seed);
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const d = (rand() - 0.5) * 2 * vary;
        px(ox, oy, x, y, r + d, g + d, b + d, a);
      }
    }
  };

  // 0 grass top
  noise(Tile.GrassTop, 88, 158, 64, 16, 11);
  // 1 grass side — dirt with a grass lip at the TOP (flipY=false → row 0 = top)
  noise(Tile.GrassSide, 134, 96, 67, 14, 12);
  {
    const [ox, oy] = tileOrigin(Tile.GrassSide);
    const rand = rng(99);
    for (let x = 0; x < TILE_PX; x++) {
      const lip = 3 + Math.floor(rand() * 2);
      for (let y = 0; y < lip; y++) {
        const d = (rand() - 0.5) * 22;
        px(ox, oy, x, y, 84 + d, 156 + d, 62 + d, 1);
      }
    }
  }
  // 2 dirt
  noise(Tile.Dirt, 134, 96, 67, 16, 21);
  // 3 stone
  noise(Tile.Stone, 128, 128, 132, 18, 31);
  // 4 sand
  noise(Tile.Sand, 214, 199, 138, 12, 41);
  // 5 log top — concentric rings
  {
    noise(Tile.LogTop, 156, 118, 72, 8, 51);
    const [ox, oy] = tileOrigin(Tile.LogTop);
    const cx = 7.5;
    const cy = 7.5;
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const dr = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
        if (Math.floor(dr) % 2 === 0) px(ox, oy, x, y, 120, 86, 50, 1);
      }
    }
  }
  // 6 log side — vertical bark
  {
    const [ox, oy] = tileOrigin(Tile.LogSide);
    const rand = rng(61);
    for (let x = 0; x < TILE_PX; x++) {
      const stripe = x % 4 < 2 ? 0 : -18;
      for (let y = 0; y < TILE_PX; y++) {
        const d = (rand() - 0.5) * 12 + stripe;
        px(ox, oy, x, y, 112 + d, 82 + d, 52 + d, 1);
      }
    }
  }
  // 7 leaves
  {
    noise(Tile.Leaves, 58, 124, 48, 18, 71);
    const [ox, oy] = tileOrigin(Tile.Leaves);
    const rand = rng(72);
    for (let i = 0; i < 60; i++) {
      const x = Math.floor(rand() * TILE_PX);
      const y = Math.floor(rand() * TILE_PX);
      px(ox, oy, x, y, 40, 96, 34, 1);
    }
  }
  // 8 water (semi-transparent)
  noise(Tile.Water, 46, 110, 198, 10, 81, 0.66);
  // 9 snow
  noise(Tile.Snow, 238, 244, 250, 6, 91);
  // 10 cobblestone — irregular cells
  {
    noise(Tile.Cobblestone, 120, 120, 124, 14, 101);
    const [ox, oy] = tileOrigin(Tile.Cobblestone);
    ctx.strokeStyle = 'rgba(70,70,74,1)';
    ctx.lineWidth = 1;
    const lines = [
      [0, 5, 16, 5],
      [0, 11, 16, 11],
      [5, 0, 5, 5],
      [11, 5, 11, 11],
      [3, 11, 3, 16],
      [10, 11, 10, 16],
    ];
    for (const [x1, y1, x2, y2] of lines) {
      ctx.beginPath();
      ctx.moveTo(ox + x1! + 0.5, oy + y1! + 0.5);
      ctx.lineTo(ox + x2! + 0.5, oy + y2! + 0.5);
      ctx.stroke();
    }
  }
  // 11 planks — horizontal boards
  {
    noise(Tile.Planks, 170, 130, 82, 10, 111);
    const [ox, oy] = tileOrigin(Tile.Planks);
    for (const y of [0, 4, 8, 12]) {
      for (let x = 0; x < TILE_PX; x++) px(ox, oy, x, y, 120, 88, 52, 1);
    }
    for (let i = 0; i < 4; i++) {
      const x = (i * 5 + 2) % TILE_PX;
      for (let y = 0; y < TILE_PX; y++) if (y % 4 !== 0) px(ox, oy, x, y, 138, 104, 64, 1);
    }
  }
  // 12 glass — mostly transparent with a frame
  {
    const [ox, oy] = tileOrigin(Tile.Glass);
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const edge = x === 0 || y === 0 || x === TILE_PX - 1 || y === TILE_PX - 1;
        if (edge) px(ox, oy, x, y, 200, 226, 236, 0.85);
        else px(ox, oy, x, y, 205, 230, 240, 0.12);
      }
    }
    px(ox, oy, 3, 3, 255, 255, 255, 0.5);
    px(ox, oy, 4, 4, 255, 255, 255, 0.35);
  }
  // 13 bedrock
  noise(Tile.Bedrock, 62, 62, 68, 22, 131);
  // 14 gravel
  noise(Tile.Gravel, 130, 124, 120, 18, 141);

  // --- building set ---
  const brick = (
    tile: number,
    br: number,
    bg: number,
    bb: number,
    mr: number,
    mg: number,
    mb: number,
    seed: number,
  ): void => {
    noise(tile, br, bg, bb, 8, seed);
    const [ox, oy] = tileOrigin(tile);
    for (let y = 0; y < TILE_PX; y++) {
      const row = Math.floor(y / 4);
      const offset = row % 2 === 0 ? 0 : 4;
      for (let x = 0; x < TILE_PX; x++) {
        if (y % 4 === 0 || (x + offset) % 8 === 0) px(ox, oy, x, y, mr, mg, mb, 1);
      }
    }
  };
  // 15 bricks, 16 stone bricks
  brick(Tile.Bricks, 150, 70, 58, 200, 186, 170, 151);
  brick(Tile.StoneBricks, 120, 120, 124, 78, 78, 82, 161);
  // 17 sandstone — pale with horizontal banding
  {
    noise(Tile.Sandstone, 222, 210, 170, 8, 171);
    const [ox, oy] = tileOrigin(Tile.Sandstone);
    for (const y of [0, 1, 7, 8, 15]) for (let x = 0; x < TILE_PX; x++) px(ox, oy, x, y, 200, 186, 150, 1);
  }
  // 18 glowstone — bright speckle
  {
    noise(Tile.Glowstone, 228, 194, 92, 16, 181);
    const [ox, oy] = tileOrigin(Tile.Glowstone);
    const rand = rng(182);
    for (let i = 0; i < 44; i++) px(ox, oy, Math.floor(rand() * TILE_PX), Math.floor(rand() * TILE_PX), 255, 240, 156, 1);
  }
  // 19-24 wool colours
  noise(Tile.WoolWhite, 235, 235, 232, 6, 191);
  noise(Tile.WoolRed, 170, 54, 52, 8, 192);
  noise(Tile.WoolYellow, 198, 176, 60, 8, 193);
  noise(Tile.WoolGreen, 84, 140, 62, 8, 194);
  noise(Tile.WoolBlue, 60, 90, 170, 8, 195);
  noise(Tile.WoolBlack, 40, 40, 44, 8, 196);

  // --- cross decorations (transparent background; opaque shape for alphaTest) ---
  // 25 tall grass — vertical blades rising from the bottom of the tile
  {
    const [ox, oy] = tileOrigin(Tile.TallGrass);
    const rand = rng(201);
    for (let bx = 1; bx < TILE_PX; bx += 3) {
      const h = 7 + Math.floor(rand() * 6);
      const sway = rand() < 0.5 ? 0 : 1;
      for (let y = TILE_PX - 1; y >= TILE_PX - h; y--) {
        const x = bx + (y < TILE_PX - Math.floor(h / 2) ? sway : 0);
        const g = 120 + Math.floor(rand() * 50);
        px(ox, oy, x, y, 48, g, 40, 1);
      }
    }
  }
  // 26 poppy
  {
    const [ox, oy] = tileOrigin(Tile.Poppy);
    for (let y = 7; y < TILE_PX; y++) px(ox, oy, 7, y, 60, 130, 50, 1);
    for (let y = 9; y < 12; y++) px(ox, oy, 8, y, 60, 130, 50, 1);
    const petals: number[][] = [[6, 3], [7, 3], [8, 3], [5, 4], [6, 4], [8, 4], [9, 4], [6, 5], [7, 5], [8, 5], [7, 2]];
    for (const [x, y] of petals) px(ox, oy, x, y, 200, 40, 40, 1);
    px(ox, oy, 7, 4, 60, 36, 20, 1);
  }
  // 27 dandelion
  {
    const [ox, oy] = tileOrigin(Tile.Dandelion);
    for (let y = 8; y < TILE_PX; y++) px(ox, oy, 7, y, 70, 140, 55, 1);
    const petals: number[][] = [[6, 4], [7, 4], [8, 4], [6, 5], [7, 5], [8, 5], [7, 3], [5, 5], [9, 5]];
    for (const [x, y] of petals) px(ox, oy, x, y, 226, 200, 60, 1);
  }
  // 28 torch — wooden stick + burning head (transparent background)
  {
    const [ox, oy] = tileOrigin(Tile.Torch);
    // stick: darker wood than the old wax candle, so it reads as a torch at a glance
    for (let y = 6; y < TILE_PX; y++) {
      for (let x = 7; x <= 8; x++) {
        const shade = x === 7 ? -16 : 10;
        px(ox, oy, x, y, 138 + shade, 96 + shade, 54 + shade, 1);
      }
    }
    // charred head
    px(ox, oy, 7, 5, 52, 42, 34, 1);
    px(ox, oy, 8, 5, 52, 42, 34, 1);
    // flame
    const flame: number[][] = [[7, 4], [8, 4], [7, 3], [8, 3]];
    for (const [x, y] of flame) px(ox, oy, x, y, 255, 176, 56, 1);
    px(ox, oy, 7, 2, 255, 232, 150, 1);
    px(ox, oy, 8, 2, 255, 210, 110, 1);
  }
  // 29 coal ore — stone with black nuggets
  {
    const [ox, oy] = tileOrigin(Tile.CoalOre);
    const r = rng(9182);
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const n = 118 + Math.floor(r() * 26);
        px(ox, oy, x, y, n, n, n + 2, 1);
      }
    }
    // a few dark clumps, deterministic so every coal block looks the same
    const clumps: number[][] = [[3, 4], [4, 4], [3, 5], [9, 3], [10, 3], [10, 4], [5, 10], [6, 10], [6, 11], [11, 9], [12, 9], [11, 10]];
    for (const [x, y] of clumps) {
      const n = 26 + Math.floor(r() * 16);
      px(ox, oy, x, y, n, n, n + 3, 1);
    }
  }

  // ── 30..45 tools (4 classes x 4 materials), 46 stick, 47 coal ──
  // Drawn procedurally like every other tile: one silhouette per class, tinted per
  // material, so 16 icons cost 16 tiles and no art assets.
  {
    const HEAD: Record<string, number[][]> = {
      // head pixels, drawn in the material colour (x, y) in a 16x16 tile
      pickaxe: [[4,3],[5,3],[6,3],[9,3],[10,3],[11,3],[3,4],[4,4],[11,4],[12,4],[7,4],[8,4],[7,5],[8,5]],
      axe: [[5,3],[6,3],[7,3],[8,3],[4,4],[5,4],[6,4],[7,4],[8,4],[4,5],[5,5],[6,5],[7,5],[5,6],[6,6]],
      shovel: [[6,3],[7,3],[8,3],[9,3],[6,4],[7,4],[8,4],[9,4],[7,5],[8,5]],
      sword: [[9,2],[10,2],[8,3],[9,3],[7,4],[8,4],[6,5],[7,5],[5,6],[6,6]],
    };
    // handle runs from the head down to the bottom-left corner
    const HANDLE: Record<string, number[][]> = {
      pickaxe: [[7,6],[7,7],[6,8],[6,9],[5,10],[5,11],[4,12],[4,13]],
      axe: [[5,7],[5,8],[4,9],[4,10],[4,11],[3,12],[3,13]],
      shovel: [[7,6],[7,7],[6,8],[6,9],[5,10],[5,11],[4,12],[4,13]],
      sword: [[5,7],[4,8],[3,9],[4,10],[3,10],[2,11],[3,11]],
    };
    const MAT_COLOR: Record<string, [number, number, number]> = {
      wood: [150, 108, 62],
      stone: [128, 128, 132],
      iron: [216, 216, 220],
      diamond: [96, 220, 214],
    };
    const WOOD_HANDLE: [number, number, number] = [110, 78, 44];
    const CLASSES = ['pickaxe', 'axe', 'shovel', 'sword'];
    const MATS = ['wood', 'stone', 'iron', 'diamond'];
    for (let ci = 0; ci < CLASSES.length; ci++) {
      for (let mi = 0; mi < MATS.length; mi++) {
        const tile = ITEM_TILE_BASE + ci * 4 + mi;
        const [ox, oy] = tileOrigin(tile);
        const cls = CLASSES[ci]!;
        const col = MAT_COLOR[MATS[mi]!]!;
        for (const [x, y] of HANDLE[cls]!) px(ox, oy, x, y, WOOD_HANDLE[0], WOOD_HANDLE[1], WOOD_HANDLE[2], 1);
        for (const [x, y] of HEAD[cls]!) px(ox, oy, x, y, col[0], col[1], col[2], 1);
        // a light edge so the head reads at 32 px
        for (const [x, y] of HEAD[cls]!.slice(0, 3)) px(ox, oy, x, y - 0 , Math.min(255, col[0] + 40), Math.min(255, col[1] + 40), Math.min(255, col[2] + 40), 1);
      }
    }
    // 46 stick
    {
      const [ox, oy] = tileOrigin(TILE_STICK);
      const run: number[][] = [[10,3],[10,4],[9,5],[9,6],[8,7],[8,8],[7,9],[7,10],[6,11],[6,12]];
      for (const [x, y] of run) {
        px(ox, oy, x, y, 138, 100, 56, 1);
        px(ox, oy, x + 1, y, 112, 80, 44, 1);
      }
    }
    // 47 coal
    {
      const [ox, oy] = tileOrigin(TILE_COAL);
      const r = rng(4711);
      const lump: number[][] = [[6,5],[7,5],[8,5],[5,6],[6,6],[7,6],[8,6],[9,6],[5,7],[6,7],[7,7],[8,7],[9,7],[6,8],[7,8],[8,8],[9,8],[7,9],[8,9]];
      for (const [x, y] of lump) {
        const n = 24 + Math.floor(r() * 22);
        px(ox, oy, x, y, n, n, n + 4, 1);
      }
      px(ox, oy, 6, 6, 90, 90, 96, 1); // highlight
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.flipY = false; // UVs in Mesher assume v=0 at the top of the canvas
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;

  return { texture, info: { cols: COLS, rows: ROWS }, canvas, tilePx: TILE_PX };
}
