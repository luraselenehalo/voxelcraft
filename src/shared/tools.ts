// Tools: what they mine faster, what they let you keep, and how long they last.
// Pure — NO Three.js / DOM. Dependency order is registry → tools → items → inventory.
//
// Two INDEPENDENT tests decide what a tool does to a block:
//   speed   — does the tool's CLASS match the block? (a wooden pickaxe is fast on stone)
//   harvest — is the tool's LEVEL high enough? (a wooden pickaxe still can't keep iron ore)
// Minecraft keeps these separate, and conflating them is the classic mistake: a golden
// pickaxe is the fastest in the game and cannot harvest iron.

import { Block } from './registry';

export type ToolClass = 'pickaxe' | 'axe' | 'shovel' | 'sword';
export type ToolMaterial = 'wood' | 'stone' | 'iron' | 'diamond';

export const TOOL_CLASSES: readonly ToolClass[] = ['pickaxe', 'axe', 'shovel', 'sword'];
export const TOOL_MATERIALS_ORDER: readonly ToolMaterial[] = ['wood', 'stone', 'iron', 'diamond'];

export interface ToolMaterialDef {
  /** display adjective — Minecraft says "Wooden Pickaxe", not "Wood Pickaxe" */
  adjective: string;
  /** mining-speed divisor multiplier when the class matches */
  speed: number;
  /** harvest level; a block needs level <= this to drop anything */
  level: number;
  /** total uses before the tool breaks */
  durability: number;
  swordDamage: number;
  axeDamage: number;
}

export const TOOL_MATERIALS: Record<ToolMaterial, ToolMaterialDef> = {
  wood: { adjective: 'Wooden', speed: 2, level: 0, durability: 59, swordDamage: 4, axeDamage: 7 },
  stone: { adjective: 'Stone', speed: 4, level: 1, durability: 131, swordDamage: 5, axeDamage: 9 },
  iron: { adjective: 'Iron', speed: 6, level: 2, durability: 250, swordDamage: 6, axeDamage: 9 },
  diamond: { adjective: 'Diamond', speed: 8, level: 3, durability: 1561, swordDamage: 7, axeDamage: 9 },
};

// ── item ids ──
// 1024..1039 are materials (see shared/items.ts); tools start here.
export const TOOL_ITEM_BASE = 1040;

export interface ToolRef {
  cls: ToolClass;
  material: ToolMaterial;
}

export function toolItemId(cls: ToolClass, material: ToolMaterial): number {
  return TOOL_ITEM_BASE + TOOL_CLASSES.indexOf(cls) * 4 + TOOL_MATERIALS_ORDER.indexOf(material);
}

/** Resolve an item id back to a tool, or null if it isn't one. */
export function toolFromItem(item: number): ToolRef | null {
  if (!Number.isInteger(item)) return null;
  const off = item - TOOL_ITEM_BASE;
  if (off < 0 || off >= TOOL_CLASSES.length * 4) return null;
  return { cls: TOOL_CLASSES[Math.floor(off / 4)]!, material: TOOL_MATERIALS_ORDER[off % 4]! };
}

export function isTool(item: number): boolean {
  return toolFromItem(item) !== null;
}

/** Total uses of a tool item; 0 for anything that isn't a tool. */
export function toolDurability(item: number): number {
  const t = toolFromItem(item);
  return t ? TOOL_MATERIALS[t.material].durability : 0;
}

// ── which tool a block wants ──
export interface BlockToolRule {
  /** the class that mines it quickly, or null when no tool helps */
  tool: ToolClass | null;
  /** minimum harvest level to get a drop */
  level: number;
  /** true when the wrong tool means NO drop at all, not merely a slow dig */
  requiresTool: boolean;
}

const NO_TOOL: BlockToolRule = { tool: null, level: 0, requiresTool: false };
const shovel = (): BlockToolRule => ({ tool: 'shovel', level: 0, requiresTool: false });
const axe = (): BlockToolRule => ({ tool: 'axe', level: 0, requiresTool: false });
const pick = (level = 0, requiresTool = true): BlockToolRule => ({ tool: 'pickaxe', level, requiresTool });

/**
 * Declared as a Record<Block, …> ON PURPOSE, like HARDNESS: adding a block must fail to
 * compile until someone has decided how it is mined.
 */
export const BLOCK_TOOL_RULES: Record<Block, BlockToolRule> = {
  [Block.Air]: NO_TOOL,
  [Block.Grass]: shovel(),
  [Block.Dirt]: shovel(),
  [Block.Stone]: pick(),
  [Block.Sand]: shovel(),
  [Block.Log]: axe(),
  [Block.Leaves]: NO_TOOL,
  [Block.Water]: NO_TOOL,
  [Block.Snow]: { tool: 'shovel', level: 0, requiresTool: true },
  [Block.Cobblestone]: pick(),
  [Block.Planks]: axe(),
  [Block.Glass]: NO_TOOL, // drops itself here (Minecraft needs silk touch; we are kinder)
  [Block.Bedrock]: NO_TOOL,
  [Block.Gravel]: shovel(),
  [Block.Bricks]: pick(),
  [Block.StoneBricks]: pick(),
  [Block.Sandstone]: pick(),
  [Block.Glowstone]: NO_TOOL,
  [Block.WoolWhite]: NO_TOOL,
  [Block.WoolRed]: NO_TOOL,
  [Block.WoolYellow]: NO_TOOL,
  [Block.WoolGreen]: NO_TOOL,
  [Block.WoolBlue]: NO_TOOL,
  [Block.WoolBlack]: NO_TOOL,
  [Block.TallGrass]: NO_TOOL,
  [Block.Poppy]: NO_TOOL,
  [Block.Dandelion]: NO_TOOL,
  [Block.Torch]: NO_TOOL,
  [Block.CoalOre]: pick(),
  // shaped blocks mine like the material they are made of — a cobblestone slab still
  // needs a pickaxe or it drops nothing
  [Block.OakSlab]: axe(),
  [Block.CobblestoneSlab]: pick(),
  [Block.OakStairs]: axe(),
  [Block.CobblestoneStairs]: pick(),
  [Block.OakFence]: axe(),
};

export function toolRuleOf(block: number): BlockToolRule {
  return BLOCK_TOOL_RULES[block as Block] ?? NO_TOOL;
}

/** Mining-speed multiplier for this tool against this block. Class match only. */
export function toolSpeedFor(item: number | null, block: number): number {
  if (item === null) return 1;
  const t = toolFromItem(item);
  if (!t) return 1;
  return toolRuleOf(block).tool === t.cls ? TOOL_MATERIALS[t.material].speed : 1;
}

/**
 * Will mining this block with this item actually yield its drop?
 * True whenever the block doesn't require a tool; otherwise the class must match AND the
 * material's level must reach the block's.
 */
export function canHarvest(item: number | null, block: number): boolean {
  const rule = toolRuleOf(block);
  if (!rule.requiresTool) return true;
  if (item === null) return false;
  const t = toolFromItem(item);
  if (!t) return false;
  return rule.tool === t.cls && TOOL_MATERIALS[t.material].level >= rule.level;
}

// ── combat ──
/** Damage a held item deals to a mob. Never below the bare fist. */
export function attackDamage(item: number | null, fistDamage: number): number {
  const t = item === null ? null : toolFromItem(item);
  if (!t) return fistDamage;
  const m = TOOL_MATERIALS[t.material];
  if (t.cls === 'sword') return Math.max(fistDamage, m.swordDamage);
  if (t.cls === 'axe') return Math.max(fistDamage, m.axeDamage);
  return fistDamage; // pickaxes and shovels are not weapons
}

// ── durability costs (Minecraft) ──
export const DURABILITY_PER_BLOCK = 1;
/** A sword is a bad mining implement and wears twice as fast when used as one. */
export const DURABILITY_SWORD_BLOCK = 2;
export const DURABILITY_PER_HIT = 1;
/** Hitting a mob with a pickaxe/shovel costs double. */
export const DURABILITY_NONWEAPON_HIT = 2;

/** Durability spent breaking one block with this item (0 for instant-break blocks). */
export function durabilityForBreak(item: number | null, instant: boolean): number {
  if (item === null || instant) return 0;
  const t = toolFromItem(item);
  if (!t) return 0;
  return t.cls === 'sword' ? DURABILITY_SWORD_BLOCK : DURABILITY_PER_BLOCK;
}

/** Durability spent hitting a mob with this item. */
export function durabilityForHit(item: number | null): number {
  if (item === null) return 0;
  const t = toolFromItem(item);
  if (!t) return 0;
  return t.cls === 'sword' || t.cls === 'axe' ? DURABILITY_PER_HIT : DURABILITY_NONWEAPON_HIT;
}

export function toolName(item: number): string | null {
  const t = toolFromItem(item);
  if (!t) return null;
  return `${TOOL_MATERIALS[t.material].adjective} ${t.cls.charAt(0).toUpperCase()}${t.cls.slice(1)}`;
}
