import { ITEM_TILE_BASE, TILE_COAL, TILE_STICK, type AtlasResult } from '../mesh/TextureAtlas';
import { BLOCKS, Block } from '../blocks/registry';
import { blockForItem, Item, isDamageable, maxDamage, type ItemId, type ItemStack } from '../../shared/items';
import { TOOL_CLASSES, TOOL_MATERIALS_ORDER, toolFromItem } from '../../shared/tools';

/**
 * Crop a block's representative tile from the atlas canvas into a slot icon.
 *
 * Shaped blocks reuse their parent material's tile, so an Oak Slab drawn the plain way is
 * PIXEL-IDENTICAL to Planks in the inventory, the hotbar and on the carried cursor. Drawing
 * the silhouette instead costs one switch here and no atlas tiles at all.
 */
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
  const W = canvas.width;
  const H = canvas.height;
  const px = atlas.tilePx;
  const part = (u0: number, v0: number, u1: number, v1: number): void => {
    ctx.drawImage(
      atlas.canvas,
      sx + u0 * px,
      sy + v0 * px,
      (u1 - u0) * px,
      (v1 - v0) * px,
      u0 * W,
      v0 * H,
      (u1 - u0) * W,
      (v1 - v0) * H,
    );
  };

  switch (def.renderType) {
    case 'slab':
      part(0, 0.5, 1, 1);
      return;
    case 'stairs':
      part(0, 0.5, 1, 1); // the base
      part(0.5, 0, 1, 0.5); // the step
      return;
    case 'fence':
      part(0.35, 0, 0.65, 1); // post
      part(0, 0.25, 1, 0.4); // rails
      part(0, 0.6, 1, 0.75);
      return;
    default:
      ctx.drawImage(atlas.canvas, sx, sy, px, px, 0, 0, W, H);
  }
}

export function makeIcon(atlas: AtlasResult, block: Block, sizePx = 32): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = sizePx;
  canvas.height = sizePx;
  drawBlockIcon(canvas, atlas, block);
  return canvas;
}

/** Atlas tile for a non-block item, or -1. */
function itemTile(item: ItemId): number {
  const tool = toolFromItem(item);
  if (tool) return ITEM_TILE_BASE + TOOL_CLASSES.indexOf(tool.cls) * 4 + TOOL_MATERIALS_ORDER.indexOf(tool.material);
  if (item === Item.Stick) return TILE_STICK;
  if (item === Item.Coal) return TILE_COAL;
  return -1;
}

/** Draw any item — a block face, a tool, or a material — into a slot icon. */
export function drawItemIcon(canvas: HTMLCanvasElement, atlas: AtlasResult, item: ItemId | null): void {
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!item) return;
  const block = blockForItem(item);
  if (block !== null) {
    drawBlockIcon(canvas, atlas, block);
    return;
  }
  const tile = itemTile(item);
  if (tile < 0) return;
  const sx = (tile % atlas.info.cols) * atlas.tilePx;
  const sy = Math.floor(tile / atlas.info.cols) * atlas.tilePx;
  ctx.drawImage(atlas.canvas, sx, sy, atlas.tilePx, atlas.tilePx, 0, 0, canvas.width, canvas.height);
}

/**
 * Show/hide a slot's durability bar. Kept as a DOM element rather than pixels painted into
 * the icon, so it can be restyled without touching the atlas.
 */
export function updateDurabilityBar(bar: HTMLElement, stack: ItemStack | null): void {
  if (!stack || !isDamageable(stack.item) || !stack.dmg) {
    bar.style.display = 'none';
    return;
  }
  const max = maxDamage(stack.item);
  const left = Math.max(0, 1 - stack.dmg / max);
  bar.style.display = 'block';
  const fill = bar.firstElementChild as HTMLElement | null;
  if (fill) {
    fill.style.width = `${Math.round(left * 100)}%`;
    // green → red as it wears, like Minecraft
    fill.style.background = `hsl(${Math.round(left * 110)}, 85%, 45%)`;
  }
}
