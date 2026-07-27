// Server-side zombie simulation (M3). Zombies chase the nearest non-host player
// (or fall back to the base at the centre), walk with the SHARED moveAABB against
// the arena, hop 1-block ledges, and melee their target. Combat resolution (player
// hits) lives here too. Pure Node — NO Three.js / DOM. M4 scales counts/speed/hp.

import { moveAABB, type AABBBody } from '../shared/physics';
import type { ServerWorld } from './ServerWorld';
import { ARENA, ARENA_HALF } from '../shared/arena';
import {
  ZOMBIE,
  ZOMBIE_SIM,
  ZOMBIE_STUCK_SEC,
  ZOMBIE_BLOCK_BREAK_SEC,
  ZOMBIE_TARGET_CHANCE,
  BLOCK_CRACK_STAGES,
} from '../shared/gameRules';
import { isSolid } from '../shared/registry';
import type { ZombieSnapshot } from '../shared/protocol';

interface Zombie extends AABBBody {
  id: number;
  yaw: number;
  hp: number;
  speed: number; // blocks/sec for this wave
  lastAttack: number;
  kx: number; // knockback velocity (decays)
  kz: number;
  // targeting: default is the base; a player in sight triggers a one-time roll
  targetPid: string | null; // current player target (null = head for the base)
  forcedTarget: boolean; // target was forced by a player's HIT (overrides the ignore roll; leashed to sight range)
  decided: Set<string>; // players already rolled on (never re-roll the same one)
  // anti-tower: when a zombie can't reach its player, it smashes the placed block in its way
  stuckTime: number; // seconds it has been shoving fruitlessly toward a player
  breakKey: string | null; // the placed cell it's currently chewing
  breakProgress: number; // seconds spent on the current block
  breakStage: number; // last crack stage broadcast for breakKey (0 = none); throttles blockCrack events
}

export interface ZTarget {
  id: string;
  x: number;
  y: number;
  z: number;
}

const GRAVITY = 26;
const HOP_SPEED = 8;
const REACH_HEIGHT = 1.5; // max vertical gap a zombie can melee across; above this the target is "pillared"

export class ZombieAI {
  private readonly zombies = new Map<number, Zombie>();
  private nextId = 1;
  private spawnTimer = 1;
  /** targeting-roll RNG (injectable for deterministic tests; defaults to Math.random). */
  rng: () => number = Math.random;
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

  /** Test-only: lightweight view of each zombie's position + current target. */
  debugList(): { id: number; x: number; y: number; z: number; target: string | null }[] {
    return [...this.zombies.values()].map((z) => ({
      id: z.id,
      x: z.position.x,
      y: z.position.y, // melee is height-limited both ways, so tests need it
      z: z.position.z,
      target: z.targetPid,
    }));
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
      targetPid: null, // default: head for the base until a sight-roll says otherwise
      forcedTarget: false,
      decided: new Set<string>(),
      stuckTime: 0,
      breakKey: null,
      breakProgress: 0,
      breakStage: 0,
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
    onBreakBlock: (x: number, y: number, z: number) => void,
    onBreakProgress?: (x: number, y: number, z: number, stage: number) => void, // crack FX (stage 1..N, 0 = clear)
  ): void {
    // trickle the wave in, capped at maxAlive concurrent
    this.spawnTimer -= dt;
    if (this.toSpawn > 0 && this.zombies.size < ZOMBIE_SIM.maxAlive && this.spawnTimer <= 0) {
      this.spawnTimer = ZOMBIE_SIM.spawnIntervalSec;
      this.toSpawn--;
      this.spawn();
    }

    const sight2 = ZOMBIE_SIM.aggroRange * ZOMBIE_SIM.aggroRange;
    const chase2 = ZOMBIE_SIM.chaseRange * ZOMBIE_SIM.chaseRange;
    const byId = new Map(players.map((p) => [p.id, p]));

    for (const z of this.zombies.values()) {
      // ── targeting: default = base; a player in sight triggers a ONE-TIME roll ──
      // drop the current target if it's gone (died/ghost → not in `players`) or fled past the
      // leash. A damage-forced target uses the (halved) SIGHT range so a hit-and-run attacker
      // who leaves sight is dropped → back to the base; a normal chase uses the wider chaseRange.
      if (z.targetPid) {
        const cur = byId.get(z.targetPid);
        const leash2 = z.forcedTarget ? sight2 : chase2;
        if (!cur || (cur.x - z.position.x) ** 2 + (cur.z - z.position.z) ** 2 > leash2) {
          z.targetPid = null;
          z.forcedTarget = false;
        }
      }
      // no target → roll on the nearest not-yet-decided player within sight (one roll)
      if (!z.targetPid) {
        let cand: ZTarget | null = null;
        let candD = sight2;
        for (const p of players) {
          if (z.decided.has(p.id)) continue;
          const d = (p.x - z.position.x) ** 2 + (p.z - z.position.z) ** 2;
          if (d <= candD) {
            candD = d;
            cand = p;
          }
        }
        if (cand) {
          z.decided.add(cand.id); // decided forever — never re-roll this player (no flip-flop)
          if (this.rng() < ZOMBIE_TARGET_CHANCE) z.targetPid = cand.id; // chase; else ignore (stay on base)
        }
      }

      // resolve the target position: a committed player, else the base centre
      let tx = 0;
      let tz = 0;
      let ty = z.position.y;
      let tpid: string | null = null;
      if (z.targetPid) {
        const p = byId.get(z.targetPid)!;
        tx = p.x;
        tz = p.z;
        ty = p.y;
        tpid = p.id;
      }

      const dx = tx - z.position.x;
      const dz = tz - z.position.z;
      const dist = Math.hypot(dx, dz) || 1;
      const vertGap = ty - z.position.y; // how far above the zombie the target sits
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
      const stuck = moving && z.onGround && moved < want * 0.25;
      if (stuck) z.velocity.y = HOP_SPEED;

      // a player is only meleeable when reachable: close horizontally AND not perched
      // out of reach overhead (a pillar). Otherwise the zombie is "blocked".
      const inHitRange = dist <= reach && Math.abs(vertGap) <= REACH_HEIGHT;
      const pillared = tpid !== null && dist <= reach && vertGap > REACH_HEIGHT; // can't hit them up there

      // anti-tower: a zombie blocked from reaching its PLAYER (stuck against a wall, or
      // the player pillared overhead) smashes the player-placed block in its way. Only
      // placed blocks — never terrain or the base.
      if (tpid !== null && (stuck || pillared)) {
        z.stuckTime += dt;
        if (z.stuckTime > ZOMBIE_STUCK_SEC) {
          const b = this.findBreakBlock(z, tx, tz);
          if (b) {
            const key = `${b.x},${b.y},${b.z}`;
            if (key !== z.breakKey) {
              this.clearBreak(z, onBreakProgress); // abandon any crack on the previous cell
              z.breakKey = key;
            }
            z.breakProgress += dt;
            // gradual crack: quantise progress into 1..N stages, emit only when it advances
            const stage = Math.min(
              BLOCK_CRACK_STAGES,
              1 + Math.floor((z.breakProgress / ZOMBIE_BLOCK_BREAK_SEC) * BLOCK_CRACK_STAGES),
            );
            if (stage !== z.breakStage) {
              z.breakStage = stage;
              onBreakProgress?.(b.x, b.y, b.z, stage);
            }
            if (z.breakProgress >= ZOMBIE_BLOCK_BREAK_SEC) {
              onBreakBlock(b.x, b.y, b.z); // shatter: the blockBreak event clears the crack client-side
              z.breakKey = null;
              z.breakProgress = 0;
              z.breakStage = 0;
              z.stuckTime = 0;
            }
          } else {
            this.clearBreak(z, onBreakProgress);
          }
        }
      } else {
        z.stuckTime = 0;
        this.clearBreak(z, onBreakProgress);
      }

      // melee: the base any time it's in range; a player only when actually reachable
      const canHit = tpid === null ? dist <= reach : inHitRange;
      if (canHit && now - z.lastAttack >= ZOMBIE.attackIntervalSec) {
        z.lastAttack = now;
        if (tpid === null) onBaseHit(ZOMBIE.damageToBase);
        else onPlayerHit(tpid, ZOMBIE.damageToPlayer, z.position.x, z.position.z);
      }
    }
  }

  /** Stop chewing the current block: tell clients to drop its crack overlay (if any was
   *  shown) and reset the per-block break state. Called when the zombie unsticks, the cell
   *  changes, or no breakable block is in the way (NOT on a completed shatter — the
   *  blockBreak event clears that crack client-side). */
  private clearBreak(z: Zombie, onBreakProgress?: (x: number, y: number, z: number, stage: number) => void): void {
    if (z.breakKey && z.breakStage > 0) {
      const [cx, cy, cz] = z.breakKey.split(',').map(Number) as [number, number, number];
      onBreakProgress?.(cx, cy, cz, 0); // stage 0 → remove the crack overlay
    }
    z.breakKey = null;
    z.breakProgress = 0;
    z.breakStage = 0;
  }

  /** The nearest player-placed solid block the zombie should smash to reach (tx,tz).
   *  Checks the cell just ahead (toward the target) at foot and chest height. */
  private findBreakBlock(z: Zombie, tx: number, tz: number): { x: number; y: number; z: number } | null {
    const dx = tx - z.position.x;
    const dz = tz - z.position.z;
    const d = Math.hypot(dx, dz) || 1;
    const ax = Math.floor(z.position.x + (dx / d) * 0.7);
    const az = Math.floor(z.position.z + (dz / d) * 0.7);
    const feetY = Math.floor(z.position.y + 0.1);
    for (const by of [feetY, feetY + 1]) {
      if (isSolid(this.world.getBlock(ax, by, az)) && this.world.isPlaced(ax, by, az)) return { x: ax, y: by, z: az };
    }
    return null;
  }

  /** A player swung at `id` from (px,pz). Returns 'miss' | 'hit' | 'kill'.
   *  `attackerId` (when given) makes the zombie AGGRO onto that player on a non-fatal hit,
   *  overriding any prior "ignore" roll — even one heading for the base. The forced target
   *  is leashed to sight range (see step), so a hit-and-run attacker is dropped on fleeing. */
  attack(
    id: number,
    px: number,
    py: number,
    pz: number,
    dmg: number,
    knockback: number,
    reach: number,
    attackerId?: string,
    onBreakProgress?: (x: number, y: number, z: number, stage: number) => void, // to clear a crack if killed mid-chew
  ): 'miss' | 'hit' | 'kill' {
    const z = this.zombies.get(id);
    if (!z) return 'miss';
    const dx = z.position.x - px;
    const dz = z.position.z - pz;
    if (dx * dx + dz * dz > reach * reach) return 'miss';
    // melee must be SYMMETRIC: a zombie can't hit a target more than REACH_HEIGHT above
    // it (see step), so a player on a pillar must not be able to hit down either.
    if (Math.abs(z.position.y - py) > REACH_HEIGHT) return 'miss';
    z.hp -= dmg;
    const d = Math.hypot(dx, dz) || 1;
    z.kx += (dx / d) * knockback;
    z.kz += (dz / d) * knockback;
    if (z.hp <= 0) {
      this.clearBreak(z, onBreakProgress); // killed mid-chew → drop its crack overlay immediately (no TTL wait)
      this.zombies.delete(id);
      return 'kill';
    }
    if (attackerId) {
      // aggro on damage: chase the attacker now, overriding any previous ignore roll on them
      z.targetPid = attackerId;
      z.forcedTarget = true;
      z.decided.add(attackerId);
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
