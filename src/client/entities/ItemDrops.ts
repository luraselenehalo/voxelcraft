// Ground items: what a broken block leaves behind until someone walks over it.
//
// Deliberately NOT built on `Entity`: that gives every instance a THREE.Group, and a
// cave-in can put a few hundred items on the floor at once. These are flat structs in a
// pooled array, simulated here and drawn by DropRenderer as instanced geometry, so the
// cost of 200 items is one draw call per item type instead of 200 objects.
//
// NO Three.js in this file — it is the simulation only.

import { moveAABB, type BlockSource } from '../../shared/physics';
import { maxStack, type ItemId, type ItemStack } from '../../shared/items';

/** Hard ceiling on live drops; spawning past it evicts the oldest. */
export const MAX_DROPS = 256;

const GRAVITY = 22;
const TERMINAL = 40;
const HALF_WIDTH = 0.13;
const HEIGHT = 0.26;
/** Minecraft gives a freshly dropped item ~10 ticks before it can be picked up. */
const PICKUP_DELAY_SEC = 0.5;
/** Items vanish after 5 minutes, as in Minecraft. */
const DESPAWN_SEC = 300;
const MERGE_RADIUS = 0.7;
const MERGE_INTERVAL_SEC = 0.25;
/** Pickup box: the player's feet cylinder, generously tall (Minecraft expands the AABB). */
const PICKUP_XZ = 1.0;
const PICKUP_Y_BELOW = 0.6;
const PICKUP_Y_ABOVE = 2.0;
/** How long the item flies toward the player before disappearing (visual only). */
export const COLLECT_SEC = 0.14;
/** Horizontal damping once it stops bouncing. */
const GROUND_FRICTION = 6;
/** Below this speed on the ground a drop stops being simulated until something wakes it. */
const SLEEP_SPEED = 0.02;

export interface ItemDrop {
  alive: boolean;
  item: ItemId;
  count: number;
  // AABBBody
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  halfWidth: number;
  height: number;
  onGround: boolean;
  /** seconds since it appeared (drives despawn and the bob phase) */
  age: number;
  pickupDelay: number;
  /** > 0 while flying into the player; the drop dies when it reaches 0 */
  collecting: number;
  resting: boolean;
}

/** The world queries a drop needs: blocks to collide with, and whether its column exists. */
export interface DropWorld extends BlockSource {
  hasChunkColumn(cx: number, cz: number): boolean;
}

/**
 * Hands a stack to the player. Returns HOW MANY were actually accepted (0..count).
 * Returning a boolean here is how you get duplication or silent loss when the inventory
 * is nearly full — the caller keeps the remainder based on this number.
 */
export type CollectFn = (stack: ItemStack) => number;

function makeDrop(): ItemDrop {
  return {
    alive: false,
    item: 0,
    count: 0,
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    halfWidth: HALF_WIDTH,
    height: HEIGHT,
    onGround: false,
    age: 0,
    pickupDelay: 0,
    collecting: 0,
    resting: false,
  };
}

export class ItemDropManager {
  private readonly pool: ItemDrop[] = [];
  private mergeTimer = 0;
  /** Deterministic-ish jitter without Math.random in the hot path. */
  private seq = 0;

  constructor(private readonly world: DropWorld) {}

  get count(): number {
    let n = 0;
    for (const d of this.pool) if (d.alive) n++;
    return n;
  }

  /** Live drops, for the renderer. */
  forEach(fn: (d: ItemDrop) => void): void {
    for (const d of this.pool) if (d.alive) fn(d);
  }

  clear(): void {
    for (const d of this.pool) d.alive = false;
  }

  /**
   * Drop a stack at a block centre, popping it out like Minecraft does.
   * `throwDir` (optional) launches it away from the player instead (the Q key).
   */
  spawn(x: number, y: number, z: number, stack: ItemStack, throwDir?: { x: number; y: number; z: number }): void {
    if (stack.count <= 0) return;
    // merge into a nearby stack of the same item first — mining a vein should not put
    // twenty separate entities on the floor
    const merged = this.tryMergeInto(x, y, z, stack);
    if (merged) return;

    const d = this.take();
    d.alive = true;
    d.item = stack.item;
    d.count = Math.min(stack.count, maxStack(stack.item));
    d.position.x = x;
    d.position.y = y;
    d.position.z = z;
    if (throwDir) {
      const s = 5;
      d.velocity.x = throwDir.x * s;
      d.velocity.y = throwDir.y * s + 1.5;
      d.velocity.z = throwDir.z * s;
      d.pickupDelay = 1.2; // don't instantly re-collect what you just threw
    } else {
      // small random-ish pop so a wall of blocks doesn't leave a perfectly stacked column
      const a = (this.seq++ * 2.39996) % (Math.PI * 2);
      const s = 1.2;
      d.velocity.x = Math.cos(a) * s;
      d.velocity.y = 2.4;
      d.velocity.z = Math.sin(a) * s;
      d.pickupDelay = PICKUP_DELAY_SEC;
    }
    d.onGround = false;
    d.age = 0;
    d.collecting = 0;
    d.resting = false;
  }

  update(dt: number, px: number, py: number, pz: number, collect: CollectFn): void {
    this.mergeTimer -= dt;
    const doMerge = this.mergeTimer <= 0;
    if (doMerge) this.mergeTimer = MERGE_INTERVAL_SEC;

    for (const d of this.pool) {
      if (!d.alive) continue;
      d.age += dt;

      if (d.collecting > 0) {
        d.collecting -= dt;
        if (d.collecting <= 0) d.alive = false;
        continue; // no physics while flying to the player
      }

      if (d.age > DESPAWN_SEC) {
        d.alive = false;
        continue;
      }
      if (d.pickupDelay > 0) d.pickupDelay -= dt;

      // A drop whose column has streamed out must NOT fall: getBlock returns air for
      // unloaded chunks, so it would accelerate to terminal velocity through the world.
      if (!this.world.hasChunkColumn(Math.floor(d.position.x) >> 4, Math.floor(d.position.z) >> 4)) continue;

      if (!d.resting) {
        d.velocity.y -= GRAVITY * dt;
        if (d.velocity.y < -TERMINAL) d.velocity.y = -TERMINAL;
        moveAABB(this.world, d, dt);
        if (d.onGround) {
          const k = Math.max(0, 1 - GROUND_FRICTION * dt);
          d.velocity.x *= k;
          d.velocity.z *= k;
          const speed = Math.hypot(d.velocity.x, d.velocity.y, d.velocity.z);
          if (speed < SLEEP_SPEED) {
            d.velocity.x = d.velocity.y = d.velocity.z = 0;
            d.resting = true; // stop simulating until the ground disappears
          }
        }
      } else if (!this.groundUnder(d)) {
        d.resting = false; // the block it sat on was mined — fall again
      }

      // pickup
      if (d.pickupDelay <= 0) {
        const dx = d.position.x - px;
        const dz = d.position.z - pz;
        const dy = d.position.y - py;
        if (Math.abs(dx) < PICKUP_XZ && Math.abs(dz) < PICKUP_XZ && dy > -PICKUP_Y_BELOW && dy < PICKUP_Y_ABOVE) {
          const taken = collect({ item: d.item, count: d.count });
          if (taken >= d.count) {
            d.collecting = COLLECT_SEC; // fully collected → play the fly-in, then die
          } else if (taken > 0) {
            d.count -= taken; // inventory filled up mid-pickup — keep the rest on the ground
            d.pickupDelay = PICKUP_DELAY_SEC;
          } else {
            d.pickupDelay = PICKUP_DELAY_SEC; // no room; try again shortly
          }
        }
      }

      if (doMerge) this.mergeNeighbours(d);
    }
  }

  /** Is there still something solid holding this drop up? */
  private groundUnder(d: ItemDrop): boolean {
    const y = Math.floor(d.position.y - 0.05);
    const x = Math.floor(d.position.x);
    const z = Math.floor(d.position.z);
    return this.world.getBlock(x, y, z) !== 0;
  }

  /** Fold nearby same-item drops into `d` (Minecraft merges items on the ground). */
  private mergeNeighbours(d: ItemDrop): void {
    const limit = maxStack(d.item);
    if (d.count >= limit) return;
    for (const o of this.pool) {
      if (o === d || !o.alive || o.collecting > 0 || o.item !== d.item) continue;
      const dx = o.position.x - d.position.x;
      const dy = o.position.y - d.position.y;
      const dz = o.position.z - d.position.z;
      if (dx * dx + dy * dy + dz * dz > MERGE_RADIUS * MERGE_RADIUS) continue;
      const move = Math.min(limit - d.count, o.count);
      if (move <= 0) continue;
      d.count += move;
      o.count -= move;
      if (o.count <= 0) o.alive = false;
      if (d.count >= limit) return;
    }
  }

  /** Try to add a freshly-mined stack to an existing drop nearby. True if it all fitted. */
  private tryMergeInto(x: number, y: number, z: number, stack: ItemStack): boolean {
    const limit = maxStack(stack.item);
    for (const o of this.pool) {
      if (!o.alive || o.collecting > 0 || o.item !== stack.item || o.count >= limit) continue;
      const dx = o.position.x - x;
      const dy = o.position.y - y;
      const dz = o.position.z - z;
      if (dx * dx + dy * dy + dz * dz > MERGE_RADIUS * MERGE_RADIUS) continue;
      const move = Math.min(limit - o.count, stack.count);
      o.count += move;
      stack.count -= move;
      o.resting = false; // nudge it so the renderer sees the change
      if (stack.count <= 0) return true;
    }
    return false;
  }

  /** A free pooled slot, growing the pool up to MAX_DROPS, else evicting the oldest. */
  private take(): ItemDrop {
    for (const d of this.pool) if (!d.alive) return d;
    if (this.pool.length < MAX_DROPS) {
      const d = makeDrop();
      this.pool.push(d);
      return d;
    }
    let oldest = this.pool[0]!;
    for (const d of this.pool) if (d.age > oldest.age) oldest = d;
    return oldest;
  }
}
