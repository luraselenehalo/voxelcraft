// Night monsters: the simulation. NO Three.js here — HostileRenderer draws them.
//
// Pooled flat structs like ItemDrops, sharing the locomotion kernel in shared/mobAI.ts
// with the co-op server zombies, so both walk, hop and take knockback identically.
//
// Single-player only. The manager holds no reference to the network session; main.ts
// ticks it from the branch that only runs when there is none.

import { seekStep, applyKnockback, type MobBody } from '../../shared/mobAI';
import { daylightFactor, type LightSource } from '../../shared/lightRules';
import type { BlockSource } from '../../shared/physics';
import {
  burningInDaylight,
  BURN_DAMAGE_PER_SEC,
  canSpawnAt,
  DESPAWN_DIST,
  HOSTILE_STATS,
  MOB_HURT_INVULN_SEC,
  pickHostileKind,
  RANDOM_DESPAWN_DIST,
  RANDOM_DESPAWN_PER_SEC,
  SPAWN_ATTEMPTS,
  SPAWN_INTERVAL_SEC,
  SPAWN_MAX_DIST,
  SPAWN_MIN_DIST,
  type HostileKind,
} from '../../shared/mobs';

export interface Hostile extends MobBody {
  alive: boolean;
  id: number;
  kind: HostileKind;
  hp: number;
  /** seconds until it may attack again */
  attackCooldown: number;
  /** seconds of post-hit invulnerability remaining */
  hurtCooldown: number;
  /** seconds it has been on fire in daylight (drives the burn tick) */
  burning: number;
  /** true while it has the player in its sights */
  chasing: boolean;
}

/** Everything the simulation needs from the world. `World` satisfies it structurally. */
export interface MobWorld extends BlockSource, LightSource {
  hasChunkColumn(cx: number, cz: number): boolean;
}

export interface HostileCallbacks {
  /** A mob landed a hit on the player. */
  onPlayerHit: (damage: number, fromX: number, fromZ: number) => void;
  /** A mob died — position is where it fell (for drops/FX). */
  onDeath: (kind: HostileKind, x: number, y: number, z: number) => void;
}

function makeHostile(id: number): Hostile {
  return {
    alive: false,
    id,
    kind: 'zombie',
    hp: 0,
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    halfWidth: 0.4,
    height: 1.8,
    onGround: false,
    yaw: 0,
    kx: 0,
    kz: 0,
    attackCooldown: 0,
    hurtCooldown: 0,
    burning: 0,
    chasing: false,
  };
}

export class HostileMobs {
  private readonly pool: Hostile[] = [];
  private spawnTimer = SPAWN_INTERVAL_SEC;
  private nextId = 1;
  /** injectable for deterministic tests */
  rng: () => number = Math.random;

  constructor(
    private readonly world: MobWorld,
    private readonly cap: number,
    private readonly cb: HostileCallbacks,
  ) {}

  get count(): number {
    let n = 0;
    for (const h of this.pool) if (h.alive) n++;
    return n;
  }

  forEach(fn: (h: Hostile) => void): void {
    for (const h of this.pool) if (h.alive) fn(h);
  }

  clear(): void {
    for (const h of this.pool) h.alive = false;
  }

  /** Nearest live mob within `reach` of the given point, or null. Used by the player's swing. */
  pick(x: number, y: number, z: number, reach: number): Hostile | null {
    let best: Hostile | null = null;
    let bestD = reach * reach;
    for (const h of this.pool) {
      if (!h.alive) continue;
      const dx = h.position.x - x;
      const dy = h.position.y + h.height * 0.5 - y;
      const dz = h.position.z - z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d <= bestD) {
        bestD = d;
        best = h;
      }
    }
    return best;
  }

  /** Damage a mob. Returns 'miss' | 'hit' | 'kill'. */
  hit(h: Hostile, damage: number, fromX: number, fromZ: number, knockback: number): 'miss' | 'hit' | 'kill' {
    if (!h.alive || h.hurtCooldown > 0) return 'miss';
    h.hurtCooldown = MOB_HURT_INVULN_SEC;
    h.hp -= damage;
    applyKnockback(h, fromX, fromZ, knockback);
    h.chasing = true; // being hit always aggros, whatever it was doing
    if (h.hp <= 0) {
      h.alive = false;
      this.cb.onDeath(h.kind, h.position.x, h.position.y, h.position.z);
      return 'kill';
    }
    return 'hit';
  }

  update(dt: number, px: number, py: number, pz: number, timeOfDay: number): void {
    const daylight = daylightFactor(timeOfDay);

    for (const h of this.pool) {
      if (!h.alive) continue;
      const stats = HOSTILE_STATS[h.kind];

      if (h.hurtCooldown > 0) h.hurtCooldown -= dt;
      if (h.attackCooldown > 0) h.attackCooldown -= dt;

      const dx = px - h.position.x;
      const dz = pz - h.position.z;
      const distSq = dx * dx + dz * dz;

      // despawn: hard limit, then Minecraft's random despawn further out
      if (distSq > DESPAWN_DIST * DESPAWN_DIST) {
        h.alive = false;
        continue;
      }
      if (distSq > RANDOM_DESPAWN_DIST * RANDOM_DESPAWN_DIST && this.rng() < RANDOM_DESPAWN_PER_SEC * dt) {
        h.alive = false;
        continue;
      }
      // an unloaded column reads as air — freeze rather than fall through the world
      if (!this.world.hasChunkColumn(Math.floor(h.position.x) >> 4, Math.floor(h.position.z) >> 4)) continue;

      // burn in daylight (this is what clears the surface each morning)
      if (burningInDaylight(this.world, h.kind, Math.floor(h.position.x), Math.floor(h.position.y + 1), Math.floor(h.position.z), daylight)) {
        h.burning += dt;
        h.hp -= BURN_DAMAGE_PER_SEC * dt;
        if (h.hp <= 0) {
          h.alive = false;
          this.cb.onDeath(h.kind, h.position.x, h.position.y, h.position.z);
          continue;
        }
      } else {
        h.burning = 0;
      }

      // aggro is sticky: it takes chaseRange to shake one off once it has seen you
      const range = h.chasing ? stats.chaseRange : stats.aggroRange;
      h.chasing = distSq <= range * range;

      const { dist } = seekStep(
        this.world,
        h,
        h.chasing ? px : h.position.x,
        h.chasing ? pz : h.position.z,
        stats.speed,
        dt,
        stats.attackRange,
      );

      // melee — height-limited in BOTH directions, so a player on a pillar is genuinely
      // out of reach (and, symmetrically, cannot hit down either)
      if (h.chasing && h.attackCooldown <= 0 && dist <= stats.attackRange) {
        const vertGap = py - h.position.y;
        if (Math.abs(vertGap) <= stats.reachHeight) {
          h.attackCooldown = stats.attackIntervalSec;
          this.cb.onPlayerHit(stats.damage, h.position.x, h.position.z);
        }
      }
    }

    // ── spawning ──
    this.spawnTimer -= dt;
    if (this.spawnTimer > 0) return;
    this.spawnTimer = SPAWN_INTERVAL_SEC;
    if (this.count >= this.cap) return;
    this.trySpawn(px, py, pz, timeOfDay);
  }

  /** A fixed-cost pass: a handful of candidates in a ring around the player. */
  private trySpawn(px: number, py: number, pz: number, timeOfDay: number): void {
    for (let i = 0; i < SPAWN_ATTEMPTS; i++) {
      const ang = this.rng() * Math.PI * 2;
      const r = SPAWN_MIN_DIST + this.rng() * (SPAWN_MAX_DIST - SPAWN_MIN_DIST);
      const x = Math.floor(px + Math.cos(ang) * r);
      const z = Math.floor(pz + Math.sin(ang) * r);
      if (!this.world.hasChunkColumn(x >> 4, z >> 4)) continue;
      // search a band around the player's height for a legal floor
      const y0 = Math.floor(py);
      for (let dy = -8; dy <= 8; dy++) {
        const y = y0 + dy;
        if (y < 1) continue;
        const kind = pickHostileKind(this.rng());
        if (!canSpawnAt(this.world, kind, x, y, z, timeOfDay)) continue;
        this.spawn(kind, x + 0.5, y, z + 0.5);
        return;
      }
    }
  }

  private spawn(kind: HostileKind, x: number, y: number, z: number): void {
    const stats = HOSTILE_STATS[kind];
    const h = this.take();
    h.alive = true;
    h.id = this.nextId++;
    h.kind = kind;
    h.hp = stats.hp;
    h.halfWidth = stats.halfWidth;
    h.height = stats.height;
    h.position.x = x;
    h.position.y = y;
    h.position.z = z;
    h.velocity.x = h.velocity.y = h.velocity.z = 0;
    h.kx = h.kz = 0;
    h.yaw = this.rng() * Math.PI * 2;
    h.onGround = false;
    h.attackCooldown = 0;
    h.hurtCooldown = 0;
    h.burning = 0;
    h.chasing = false;
  }

  private take(): Hostile {
    for (const h of this.pool) if (!h.alive) return h;
    const h = makeHostile(this.nextId);
    this.pool.push(h);
    return h;
  }
}
