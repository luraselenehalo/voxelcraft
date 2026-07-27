// Block definitions. `id` is what we store in the chunk's Uint16 voxel array (so the
// old 255-id ceiling is gone); per-block orientation/variant bits live in the chunk's
// separate, lazily-allocated state plane — see shared/Chunk.ts.
// `textures` reference tile indices in the procedural atlas (see mesh/TextureAtlas.ts).

export enum Block {
  Air = 0,
  Grass = 1,
  Dirt = 2,
  Stone = 3,
  Sand = 4,
  Log = 5,
  Leaves = 6,
  Water = 7,
  Snow = 8,
  Cobblestone = 9,
  Planks = 10,
  Glass = 11,
  Bedrock = 12,
  Gravel = 13,
  // building set
  Bricks = 14,
  StoneBricks = 15,
  Sandstone = 16,
  Glowstone = 17,
  WoolWhite = 18,
  WoolRed = 19,
  WoolYellow = 20,
  WoolGreen = 21,
  WoolBlue = 22,
  WoolBlack = 23,
  // cross-render decorations
  TallGrass = 24,
  Poppy = 25,
  Dandelion = 26,
  // light source
  Torch = 27,
  // ore
  CoalOre = 28,
}

// NOTE: the torch keeps block id 27 (it was the candle). That is what makes saved worlds
// keep their light sources — no migration needed, they just got a block brighter.

// Atlas tile indices (must match the draw order in TextureAtlas.ts).
export const Tile = {
  GrassTop: 0,
  GrassSide: 1,
  Dirt: 2,
  Stone: 3,
  Sand: 4,
  LogTop: 5,
  LogSide: 6,
  Leaves: 7,
  Water: 8,
  Snow: 9,
  Cobblestone: 10,
  Planks: 11,
  Glass: 12,
  Bedrock: 13,
  Gravel: 14,
  Bricks: 15,
  StoneBricks: 16,
  Sandstone: 17,
  Glowstone: 18,
  WoolWhite: 19,
  WoolRed: 20,
  WoolYellow: 21,
  WoolGreen: 22,
  WoolBlue: 23,
  WoolBlack: 24,
  TallGrass: 25,
  Poppy: 26,
  Dandelion: 27,
  Torch: 28,
  CoalOre: 29,
} as const;

export type RenderType = 'cube' | 'cross';

export interface BlockType {
  id: Block;
  name: string;
  /** atlas tile per face */
  textures: { top: number; bottom: number; side: number };
  /** does it collide with the player / get hit by physics & raycast */
  solid: boolean;
  /** rendered in the transparent pass and does not cull faces vs. opaque neighbours */
  transparent: boolean;
  /** geometry style: full cube (default) or crossed billboards (plants) */
  renderType?: RenderType;
  /** emits light: rendered full-bright (untinted) + spawns a point light nearby */
  emissive?: boolean;
  /** block-light level emitted into the world (0..15); drives baked lighting */
  light?: number;
}

/** Max block-light level (Minecraft uses 15). */
export const MAX_LIGHT = 15;

/** Hardness marker: this block can never be broken. */
export const UNBREAKABLE = -1;

/**
 * Minecraft block hardness, driving how long a block takes to mine (see shared/mining.ts).
 * 0 = instant, -1 = unbreakable. Declared as a Record<Block, …> ON PURPOSE: the compiler
 * then refuses to build until a newly added block has a considered value, instead of
 * silently defaulting it to instant-break.
 */
export const HARDNESS: Record<Block, number> = {
  [Block.Air]: 0,
  [Block.Grass]: 0.6,
  [Block.Dirt]: 0.5,
  [Block.Stone]: 1.5,
  [Block.Sand]: 0.5,
  [Block.Log]: 2,
  [Block.Leaves]: 0.2,
  [Block.Water]: 100, // never targetable (isLiquid), listed for completeness
  [Block.Snow]: 0.2,
  [Block.Cobblestone]: 2,
  [Block.Planks]: 2,
  [Block.Glass]: 0.3,
  [Block.Bedrock]: UNBREAKABLE,
  [Block.Gravel]: 0.6,
  [Block.Bricks]: 2,
  [Block.StoneBricks]: 1.5,
  [Block.Sandstone]: 0.8,
  [Block.Glowstone]: 0.3,
  [Block.WoolWhite]: 0.8,
  [Block.WoolRed]: 0.8,
  [Block.WoolYellow]: 0.8,
  [Block.WoolGreen]: 0.8,
  [Block.WoolBlue]: 0.8,
  [Block.WoolBlack]: 0.8,
  [Block.TallGrass]: 0,
  [Block.Poppy]: 0,
  [Block.Dandelion]: 0,
  [Block.Torch]: 0, // Minecraft torches break instantly
  [Block.CoalOre]: 3,
};

export function hardnessOf(id: number): number {
  const h = HARDNESS[id as Block];
  return h === undefined ? 0 : h;
}

function uniform(t: number): { top: number; bottom: number; side: number } {
  return { top: t, bottom: t, side: t };
}

export const BLOCKS: Record<Block, BlockType> = {
  [Block.Air]: { id: Block.Air, name: 'Air', textures: uniform(0), solid: false, transparent: true },
  [Block.Grass]: {
    id: Block.Grass,
    name: 'Grass',
    textures: { top: Tile.GrassTop, bottom: Tile.Dirt, side: Tile.GrassSide },
    solid: true,
    transparent: false,
  },
  [Block.Dirt]: { id: Block.Dirt, name: 'Dirt', textures: uniform(Tile.Dirt), solid: true, transparent: false },
  [Block.Stone]: { id: Block.Stone, name: 'Stone', textures: uniform(Tile.Stone), solid: true, transparent: false },
  [Block.Sand]: { id: Block.Sand, name: 'Sand', textures: uniform(Tile.Sand), solid: true, transparent: false },
  [Block.Log]: {
    id: Block.Log,
    name: 'Log',
    textures: { top: Tile.LogTop, bottom: Tile.LogTop, side: Tile.LogSide },
    solid: true,
    transparent: false,
  },
  [Block.Leaves]: { id: Block.Leaves, name: 'Leaves', textures: uniform(Tile.Leaves), solid: true, transparent: false },
  [Block.Water]: { id: Block.Water, name: 'Water', textures: uniform(Tile.Water), solid: false, transparent: true },
  [Block.Snow]: { id: Block.Snow, name: 'Snow', textures: uniform(Tile.Snow), solid: true, transparent: false },
  [Block.Cobblestone]: {
    id: Block.Cobblestone,
    name: 'Cobblestone',
    textures: uniform(Tile.Cobblestone),
    solid: true,
    transparent: false,
  },
  [Block.Planks]: { id: Block.Planks, name: 'Planks', textures: uniform(Tile.Planks), solid: true, transparent: false },
  [Block.Glass]: { id: Block.Glass, name: 'Glass', textures: uniform(Tile.Glass), solid: true, transparent: true },
  [Block.Bedrock]: {
    id: Block.Bedrock,
    name: 'Bedrock',
    textures: uniform(Tile.Bedrock),
    solid: true,
    transparent: false,
  },
  [Block.Gravel]: { id: Block.Gravel, name: 'Gravel', textures: uniform(Tile.Gravel), solid: true, transparent: false },
  [Block.Bricks]: { id: Block.Bricks, name: 'Bricks', textures: uniform(Tile.Bricks), solid: true, transparent: false },
  [Block.StoneBricks]: {
    id: Block.StoneBricks,
    name: 'Stone Bricks',
    textures: uniform(Tile.StoneBricks),
    solid: true,
    transparent: false,
  },
  [Block.Sandstone]: {
    id: Block.Sandstone,
    name: 'Sandstone',
    textures: uniform(Tile.Sandstone),
    solid: true,
    transparent: false,
  },
  [Block.Glowstone]: {
    id: Block.Glowstone,
    name: 'Glowstone',
    textures: uniform(Tile.Glowstone),
    solid: true,
    transparent: false,
    light: 15,
  },
  [Block.WoolWhite]: { id: Block.WoolWhite, name: 'White Wool', textures: uniform(Tile.WoolWhite), solid: true, transparent: false },
  [Block.WoolRed]: { id: Block.WoolRed, name: 'Red Wool', textures: uniform(Tile.WoolRed), solid: true, transparent: false },
  [Block.WoolYellow]: { id: Block.WoolYellow, name: 'Yellow Wool', textures: uniform(Tile.WoolYellow), solid: true, transparent: false },
  [Block.WoolGreen]: { id: Block.WoolGreen, name: 'Green Wool', textures: uniform(Tile.WoolGreen), solid: true, transparent: false },
  [Block.WoolBlue]: { id: Block.WoolBlue, name: 'Blue Wool', textures: uniform(Tile.WoolBlue), solid: true, transparent: false },
  [Block.WoolBlack]: { id: Block.WoolBlack, name: 'Black Wool', textures: uniform(Tile.WoolBlack), solid: true, transparent: false },
  [Block.TallGrass]: {
    id: Block.TallGrass,
    name: 'Tall Grass',
    textures: uniform(Tile.TallGrass),
    solid: false,
    transparent: true,
    renderType: 'cross',
  },
  [Block.Poppy]: {
    id: Block.Poppy,
    name: 'Poppy',
    textures: uniform(Tile.Poppy),
    solid: false,
    transparent: true,
    renderType: 'cross',
  },
  [Block.Dandelion]: {
    id: Block.Dandelion,
    name: 'Dandelion',
    textures: uniform(Tile.Dandelion),
    solid: false,
    transparent: true,
    renderType: 'cross',
  },
  [Block.Torch]: {
    id: Block.Torch,
    name: 'Torch',
    textures: uniform(Tile.Torch),
    solid: false,
    transparent: true,
    renderType: 'cross',
    emissive: true,
    light: 14, // Minecraft's torch level; SAFE_LIGHT (8) is 6 cells away
  },
  [Block.CoalOre]: {
    id: Block.CoalOre,
    name: 'Coal Ore',
    textures: uniform(Tile.CoalOre),
    solid: true,
    transparent: false,
  },
};

/**
 * Highest block id, used to size the worker lookup tables. COMPUTED, never hand-written:
 * a hard-coded value silently under-sizes every table in buildBlockTables when a block is
 * added — no type error, just a new block that renders as air in the worker.
 */
export const MAX_BLOCK_ID = Math.max(
  ...Object.keys(BLOCKS)
    .map(Number)
    .filter((n) => Number.isFinite(n)),
);

export function isSolid(id: number): boolean {
  return BLOCKS[id as Block]?.solid ?? false;
}

export function isTransparent(id: number): boolean {
  return BLOCKS[id as Block]?.transparent ?? true;
}

/** Opaque = participates in face-culling & ambient occlusion as a full blocker. */
export function isOpaque(id: number): boolean {
  const b = BLOCKS[id as Block];
  return b ? b.solid && !b.transparent : false;
}

/** Liquids can't be targeted by the raycaster (you can't break water). */
export function isLiquid(id: number): boolean {
  return id === Block.Water;
}

/** Can the crosshair select this block? (everything but air & liquids — incl. plants/glass) */
export function isTargetable(id: number): boolean {
  return id !== Block.Air && !isLiquid(id);
}

export function isCross(id: number): boolean {
  return BLOCKS[id as Block]?.renderType === 'cross';
}

/**
 * Flat numeric tables sent to the mesher worker once at init, so it never needs
 * the registry (with its strings) inside the worker.
 */
export interface BlockTables {
  opaque: Uint8Array; // 1 if opaque blocker
  transparent: Uint8Array; // 1 if transparent (water/glass/air)
  renderType: Uint8Array; // 0 cube, 1 cross
  emissive: Uint8Array; // 1 if full-bright light source
  /** block-light emission level (0..15); seeds the baked lighting flood-fill */
  emission: Uint8Array;
  tileTop: Uint16Array;
  tileBottom: Uint16Array;
  tileSide: Uint16Array;
}

export function buildBlockTables(): BlockTables {
  const n = MAX_BLOCK_ID + 1;
  const tables: BlockTables = {
    opaque: new Uint8Array(n),
    transparent: new Uint8Array(n),
    renderType: new Uint8Array(n),
    emissive: new Uint8Array(n),
    emission: new Uint8Array(n),
    tileTop: new Uint16Array(n),
    tileBottom: new Uint16Array(n),
    tileSide: new Uint16Array(n),
  };
  for (let id = 0; id < n; id++) {
    const b = BLOCKS[id as Block];
    if (!b) continue;
    tables.opaque[id] = b.solid && !b.transparent ? 1 : 0;
    tables.transparent[id] = b.transparent ? 1 : 0;
    tables.renderType[id] = b.renderType === 'cross' ? 1 : 0;
    tables.emissive[id] = b.emissive ? 1 : 0;
    tables.emission[id] = b.light ?? 0;
    tables.tileTop[id] = b.textures.top;
    tables.tileBottom[id] = b.textures.bottom;
    tables.tileSide[id] = b.textures.side;
  }
  return tables;
}
