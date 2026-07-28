import { ITEM_TILE_BASE, TILE_COAL, TILE_STICK, type AtlasResult } from '../mesh/TextureAtlas';
import { BLOCKS, Block } from '../blocks/registry';
import { blockForItem, Item, isDamageable, maxDamage, type ItemId, type ItemStack } from '../../shared/items';
import { TOOL_CLASSES, TOOL_MATERIALS_ORDER, toolFromItem } from '../../shared/tools';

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
