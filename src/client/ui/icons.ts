import type { AtlasResult } from '../mesh/TextureAtlas';
import { BLOCKS, Block } from '../blocks/registry';

/** Crop a block's representative tile from the atlas canvas into a slot icon. */
export function drawBlockIcon(canvas: HTMLCanvasElement, atlas: AtlasResult, block: Block): void {
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const def = BLOCKS[block];
  if (!def) return;
  // top tile reads best for many blocks; side keeps grass/log recognizable
  const tile = def.textures.side;
  const sx = (tile % atlas.info.cols) * atlas.tilePx;
  const sy = Math.floor(tile / atlas.info.cols) * atlas.tilePx;
  ctx.drawImage(atlas.canvas, sx, sy, atlas.tilePx, atlas.tilePx, 0, 0, canvas.width, canvas.height);
}

export function makeIcon(atlas: AtlasResult, block: Block, sizePx = 32): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = sizePx;
  canvas.height = sizePx;
  drawBlockIcon(canvas, atlas, block);
  return canvas;
}
