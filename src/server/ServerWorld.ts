// Authoritative arena block state on the server (M2). The base map is the
// deterministic arena geometry; only player edits are stored as a diff. Validates
// break/place and produces the blockSet broadcasts. Pure Node — NO Three.js / DOM.

import { arenaBlockAt, inArena, placeableInArena, isProtectedArenaBlock, ARENA_TOP } from '../shared/arena';
import { Block } from '../shared/registry';

export interface BlockSet {
  x: number;
  y: number;
  z: number;
  id: number;
}

export class ServerWorld {
  private readonly edits = new Map<string, number>(); // "x,y,z" → block id

  private key(x: number, y: number, z: number): string {
    return `${x},${y},${z}`;
  }

  blockAt(x: number, y: number, z: number): number {
    const e = this.edits.get(this.key(x, y, z));
    return e !== undefined ? e : arenaBlockAt(x, y, z);
  }

  /** Alias so the shared physics (BlockSource) can move zombies against the arena. */
  getBlock(x: number, y: number, z: number): number {
    return this.blockAt(x, y, z);
  }

  private setEdit(x: number, y: number, z: number, id: number): void {
    const k = this.key(x, y, z);
    if (id === arenaBlockAt(x, y, z)) this.edits.delete(k); // back to base → drop the diff
    else this.edits.set(k, id);
  }

  /** Validate + apply a break. Returns the blockSet to broadcast, or null if rejected. */
  tryBreak(x: number, y: number, z: number): BlockSet | null {
    if (!inArena(x, z) || y <= 0 || y >= ARENA_TOP) return null;
    if (isProtectedArenaBlock(x, y, z)) return null; // can't mine the base pad / beacon
    const cur = this.blockAt(x, y, z);
    if (cur === Block.Air || cur === Block.Bedrock) return null; // can't break air or walls/floor
    this.setEdit(x, y, z, Block.Air);
    return { x, y, z, id: Block.Air };
  }

  /** Validate + apply a place. Returns the blockSet to broadcast, or null if rejected. */
  tryPlace(x: number, y: number, z: number, id: number): BlockSet | null {
    if (!inArena(x, z) || y < 1 || y >= ARENA_TOP) return null;
    if (!placeableInArena(id)) return null;
    if (this.blockAt(x, y, z) !== Block.Air) return null; // only into empty space
    this.setEdit(x, y, z, id);
    return { x, y, z, id };
  }

  /** Wipe all player edits back to the pristine arena (used on a room reset). */
  clear(): void {
    this.edits.clear();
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
