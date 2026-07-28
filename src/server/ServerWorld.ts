// Authoritative arena block state on the server (M2). The base map is the
// deterministic arena geometry; only player edits are stored as a diff. Validates
// break/place and produces the blockSet broadcasts. Pure Node — NO Three.js / DOM.

import { arenaBlockAt, inArena, placeableInArena, isProtectedArenaBlock, ARENA_TOP } from '../shared/arena';
import { Block, isSolid } from '../shared/registry';
import { needsSupport } from '../shared/lightRules';

export interface BlockSet {
  x: number;
  y: number;
  z: number;
  id: number;
}

/** A real voxel cell? Fractional or non-finite coords are unrepresentable on the client
 *  (they index a TypedArray at a fractional index, which JS silently drops) but WOULD
 *  live forever in the server's edit map and be replayed to every joiner. Reject early. */
function isCell(x: number, y: number, z: number): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(z);
}

export class ServerWorld {
  private readonly edits = new Map<string, number>(); // "x,y,z" → block id
  private readonly placed = new Set<string>(); // positions a player placed a block this match

  private key(x: number, y: number, z: number): string {
    return `${x},${y},${z}`;
  }

  /** Was this cell placed by a player this match? (survival break + zombie griefing rules) */
  isPlaced(x: number, y: number, z: number): boolean {
    return this.placed.has(this.key(x, y, z));
  }

  blockAt(x: number, y: number, z: number): number {
    const e = this.edits.get(this.key(x, y, z));
    return e !== undefined ? e : arenaBlockAt(x, y, z);
  }

  /** Alias so the shared physics (BlockSource) can move zombies against the arena. */
  getBlock(x: number, y: number, z: number): number {
    return this.blockAt(x, y, z);
  }

  /**
   * Always 0: the co-op edit map stores bare block ids, and P5's shaped blocks are refused
   * at placement in co-op for exactly that reason (shared/protocol.ts's `place`/`blockSet`
   * carry no state, so a stair would arrive facing north on every other client). When the
   * protocol grows a state field this becomes a real lookup — until then, returning 0 is
   * honest rather than convenient: the arena genuinely contains nothing shaped.
   */
  getState(_x: number, _y: number, _z: number): number {
    return 0;
  }

  private setEdit(x: number, y: number, z: number, id: number): void {
    const k = this.key(x, y, z);
    if (id === arenaBlockAt(x, y, z)) this.edits.delete(k); // back to base → drop the diff
    else this.edits.set(k, id);
  }

  /** Validate + apply a break. `placedOnly` (survival players) restricts breaking to
   *  blocks players placed this match — never terrain. Returns the blockSet, or null. */
  tryBreak(x: number, y: number, z: number, placedOnly = false): BlockSet | null {
    if (!isCell(x, y, z)) return null; // fractional/NaN coords would mint permanent phantom edits
    if (!inArena(x, z) || y <= 0 || y >= ARENA_TOP) return null;
    if (isProtectedArenaBlock(x, y, z)) return null; // can't mine the base pad / beacon
    if (placedOnly && !this.isPlaced(x, y, z)) return null; // survival: only player-placed blocks
    const cur = this.blockAt(x, y, z);
    if (cur === Block.Air || cur === Block.Bedrock) return null; // can't break air or walls/floor
    this.setEdit(x, y, z, Block.Air);
    this.placed.delete(this.key(x, y, z));
    return { x, y, z, id: Block.Air };
  }

  /** Validate + apply a place. Returns the blockSet to broadcast, or null if rejected. */
  tryPlace(x: number, y: number, z: number, id: number): BlockSet | null {
    if (!isCell(x, y, z)) return null;
    if (!inArena(x, z) || y < 1 || y >= ARENA_TOP) return null;
    if (!placeableInArena(id)) return null;
    // torches/plants can't hang in mid-air. Enforced HERE rather than only client-side so
    // the co-op host (which is creative and bypasses the client check) obeys it too.
    if (needsSupport(id) && !isSolid(this.blockAt(x, y - 1, z))) return null;
    if (this.blockAt(x, y, z) !== Block.Air) return null; // only into empty space
    this.setEdit(x, y, z, id);
    this.placed.add(this.key(x, y, z)); // remember a player put this here
    return { x, y, z, id };
  }

  /** Wipe all player edits back to the pristine arena (used on a room reset). */
  clear(): void {
    this.edits.clear();
    this.placed.clear();
  }

  /** All current edits, replayed to a (re)joining client so its world matches. */
  allEdits(): BlockSet[] {
    const out: BlockSet[] = [];
    for (const [k, id] of this.edits) {
      const [x, y, z] = k.split(',').map(Number) as [number, number, number];
      out.push({ x, y, z, id });
    }
    return out;
  }
}
