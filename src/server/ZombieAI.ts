// Server-side zombie simulation (M3). Zombies chase the nearest non-host player
// (or fall back to the base at the centre), walk with the SHARED moveAABB against
// the arena, hop 1-block ledges, and melee their target. Combat resolution (player
// hits) lives here too. Pure Node — NO Three.js / DOM. M4 scales counts/speed/hp.

import { moveAABB, type AABBBody } from '../shared/physics';
import type { ServerWorld } from './ServerWorld';
import { ARENA, ARENA_HALF } from '../shared/arena';
import { ZOMBIE, ZOMBIE_SIM } from '../shared/gameRules';
import type { ZombieSnapshot } from '../shared/protocol';

interface Zombie extends AABBBody {
  id: number;
  yaw: number;
  hp: number;
  speed: number; // blocks/sec for this wave
  lastAttack: number;
  kx: number; // knockback velocity (decays)
  kz: number;
}

export interface ZTarget {
  id: string;
  x: number;
  y: number;
  z: number;
}

const GRAVITY = 26;
const HOP_SPEED = 8;

export class ZombieAI {
  private readonly zombies = new Map<number, Zombie>();
  private nextId = 1;
  private spawnTimer = 1;
  // current wave parameters (set by beginWave)
  private toSpawn = 0;
  private waveHp: number = ZOMBIE_SIM.hp;
  private waveSpeed: number = ZOMBIE_SIM.speed;

  constructor(private readonly world: ServerWorld) {}

  get count(): number {
    return this.zombies.size;
  }

  /** Zombies still waiting to enter this wave. */
  get pending(): number {
    return this.toSpawn;
  }

  /** True once every zombie of the current wave has spawned and been killed. */
  get cleared(): boolean {
    return this.toSpawn === 0 && this.zombies.size === 0;
  }

  /** Begin a wave: `count` zombies will trickle in, each with `hp`/`speed`. */
  beginWave(count: number, hp: number, speed: number): void {
    this.toSpawn = Math.max(0, Math.floor(count));
    this.waveHp = hp;
    this.waveSpeed = speed;
    this.spawnTimer = 0.5;
  }

  /** A random spot near the perimeter, on top of the ground. */
  private spawn(): void {
    const half = ARENA_HALF - 3;
    const edge = Math.floor(Math.random() * 4);
    const along = (Math.random() * 2 - 1) * half;
    let x: number;
    let z: number;
    if (edge === 0) (x = -half), (z = along);
    else if (edge === 1) (x = half), (z = along);
    else if (edge === 2) (x = along), (z = -half);
    else (x = along), (z = half);
    const id = this.nextId++;
    this.zombies.set(id, {
      id,
      position: { x: x + 0.5, y: ARENA.groundY + 1.2, z: z + 0.5 },
      velocity: { x: 0, y: 0, z: 0 },
      halfWidth: ZOMBIE_SIM.halfWidth,
      height: ZOMBIE_SIM.height,
      onGround: false,
      yaw: 0,
      hp: this.waveHp,
      speed: this.waveSpeed,
      lastAttack: 0,
      kx: 0,
      kz: 0,
    });
  }

  /**
   * Advance every zombie. `players` are valid (joined, non-host, alive) targets.
   * Calls back when a zombie lands a hit on a player or the base.
   */
  step(
    dt: number,
    players: ZTarget[],
    now: number,
    onPlayerHit: (playerId: string, dmg: number, fromX: number, fromZ: number) => void,
    onBaseHit: (dmg: number) => void,
  ): void {
    // trickle the wave in, capped at maxAlive concurrent
    this.spawnTimer -= dt;
    if (this.toSpawn > 0 && this.zombies.size < ZOMBIE_SIM.maxAlive && this.spawnTimer <= 0) {
      this.spawnTimer = ZOMBIE_SIM.spawnIntervalSec;
      this.toSpawn--;
      this.spawn();
    }

    for (const z of this.zombies.values()) {
      // pick target: nearest player within aggro, else the base centre
      let tx = 0;
      let tz = 0;
      let tpid: string | null = null;
      let best = ZOMBIE_SIM.aggroRange * ZOMBIE_SIM.aggroRange;
      for (const p of players) {
        const dx = p.x - z.position.x;
        const dz = p.z - z.position.z;
        const d = dx * dx + dz * dz;
        if (d < best) {
          best = d;
          tx = p.x;
          tz = p.z;
          tpid = p.id;
        }
      }

      const dx = tx - z.position.x;
      const dz = tz - z.position.z;
      const dist = Math.hypot(dx, dz) || 1;
      z.yaw = Math.atan2(-dx, -dz); // model faces -Z at yaw 0

      const reach = tpid === null ? ZOMBIE_SIM.baseAttackRange : ZOMBIE_SIM.attackRange;
      const moving = dist > reach * 0.9;

      z.velocity.x = (moving ? (dx / dist) * z.speed : 0) + z.kx;
      z.velocity.z = (moving ? (dz / dist) * z.speed : 0) + z.kz;
      z.velocity.y -= GRAVITY * dt;
      z.kx *= 0.85;
      z.kz *= 0.85;

      const bx = z.position.x;
      const bz = z.position.z;
      moveAABB(this.world, z, dt);
      // auto-hop a 1-block ledge if it got stuck while wanting to move
      const moved = (z.position.x - bx) ** 2 + (z.position.z - bz) ** 2;
      const want = (z.velocity.x * dt) ** 2 + (z.velocity.z * dt) ** 2;
      if (moving && z.onGround && moved < want * 0.25) z.velocity.y = HOP_SPEED;

      // melee
      if (dist <= reach && now - z.lastAttack >= ZOMBIE.attackIntervalSec) {
        z.lastAttack = now;
        if (tpid === null) onBaseHit(ZOMBIE.damageToBase);
        else onPlayerHit(tpid, ZOMBIE.damageToPlayer, z.position.x, z.position.z);
      }
    }
  }

  /** A player swung at `id` from (px,pz). Returns 'miss' | 'hit' | 'kill'. */
  attack(id: number, px: number, pz: number, dmg: number, knockback: number, reach: number): 'miss' | 'hit' | 'kill' {
    const z = this.zombies.get(id);
    if (!z) return 'miss';
    const dx = z.position.x - px;
    const dz = z.position.z - pz;
    if (dx * dx + dz * dz > reach * reach) return 'miss';
    z.hp -= dmg;
    const d = Math.hypot(dx, dz) || 1;
    z.kx += (dx / d) * knockback;
    z.kz += (dz / d) * knockback;
    if (z.hp <= 0) {
      this.zombies.delete(id);
      return 'kill';
    }
    return 'hit';
  }

  reset(): void {
    this.zombies.clear();
    this.toSpawn = 0;
  }

  snapshot(): ZombieSnapshot[] {
    const out: ZombieSnapshot[] = [];
    for (const z of this.zombies.values()) {
      out.push({ id: z.id, pos: [z.position.x, z.position.y, z.position.z], yaw: z.yaw, hp: z.hp, kind: 'zombie' });
    }
    return out;
  }
}
