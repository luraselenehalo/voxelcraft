// Drives shared/health.ts from the frame loop: samples the world around the player,
// steps the rules at a fixed 20 Hz, and reports what happened through callbacks.
//
// Mirrors client/player/Mining.ts — the rules live in shared/, the wiring lives here, and
// main.ts only sees "you got hurt" / "you died".

import type { Player } from './Player';
import { Block } from '../blocks/registry';
import { overlapsBlock } from '../../shared/physics';
import {
  applyDamage,
  createHealth,
  respawnHealth,
  tickHealth,
  type DamageCause,
  type DamageEvent,
  type HealthEnv,
  type HealthState,
} from '../../shared/health';
import { TICKS_PER_SEC } from '../../shared/mining';
import { EYE_HEIGHT } from './Player';

/** Never simulate more than this many ticks in one frame (a long stall must not kill you). */
const MAX_CATCHUP_TICKS = 4;

/** What the driver needs from the world; `World` satisfies it. */
export interface HealthWorld {
  getBlock(x: number, y: number, z: number): number;
  getState(x: number, y: number, z: number): number;
  hasChunkColumn(cx: number, cz: number): boolean;
}

export interface HealthCallbacks {
  onHurt: (hits: DamageEvent[]) => void;
  onDeath: () => void;
  /** health or air changed — refresh the HUD (never called per frame otherwise) */
  onChange: (state: HealthState) => void;
}

export class Health {
  readonly state: HealthState = createHealth();
  private acc = 0;
  private lastY: number | null = null;

  constructor(private readonly cb: HealthCallbacks) {}

  /**
   * Damage from an outside source (a mob). Goes through the SAME invulnerability rules as
   * environmental damage, so a zombie punch and a fall in the same half-second interact
   * exactly as they do in Minecraft. Returns how much actually landed.
   */
  damage(amount: number, cause: DamageCause): number {
    if (this.state.dead) return 0;
    const landed = applyDamage(this.state, amount, cause);
    if (landed > 0) {
      this.cb.onHurt([{ cause, amount: landed }]);
      this.cb.onChange(this.state);
      if (this.state.dead) this.cb.onDeath();
    }
    return landed;
  }

  /** Call after any teleport (respawn, /tp) so the jump isn't booked as a fall. */
  resetFall(): void {
    this.state.fallDistance = 0;
    this.lastY = null;
  }

  respawn(): void {
    respawnHealth(this.state);
    this.acc = 0;
    this.lastY = null;
    this.cb.onChange(this.state);
  }

  /** Restore a persisted {health, air} without disturbing the rest of the state. */
  load(health: number, air: number): void {
    if (Number.isFinite(health) && health > 0) this.state.health = Math.min(this.state.health, Math.floor(health));
    if (Number.isFinite(air) && air > 0) this.state.air = Math.floor(air);
    this.cb.onChange(this.state);
  }

  update(dt: number, world: HealthWorld, player: Player): void {
    this.acc += dt;
    let ticks = Math.floor(this.acc * TICKS_PER_SEC);
    if (ticks <= 0) return;
    this.acc -= ticks / TICKS_PER_SEC;
    if (ticks > MAX_CATCHUP_TICKS) ticks = MAX_CATCHUP_TICKS;

    const y = player.position.y;
    // fall distance comes from the POSITION delta, not velocity: a collision-clamped last
    // frame would otherwise over-count the drop that killed you
    const dy = this.lastY === null ? 0 : y - this.lastY;
    this.lastY = y;

    const env = this.sample(world, player, dy);
    let hurt: DamageEvent[] = [];
    let died = false;
    let changed = false;

    for (let i = 0; i < ticks; i++) {
      // dy is spread across the ticks we are catching up on
      const r = tickHealth(this.state, { ...env, dy: dy / ticks });
      if (r.hits.length) {
        hurt = hurt.concat(r.hits);
        changed = true;
      }
      if (r.healed) changed = true;
      if (r.died) {
        died = true;
        break;
      }
    }

    if (hurt.length) this.cb.onHurt(hurt);
    if (changed || died) this.cb.onChange(this.state);
    if (died) this.cb.onDeath();
  }

  private sample(world: HealthWorld, player: Player, dy: number): HealthEnv {
    const px = Math.floor(player.position.x);
    const pz = Math.floor(player.position.z);
    const eyeY = Math.floor(player.position.y + EYE_HEIGHT);
    const feetBlockY = Math.floor(player.position.y + 0.1);

    // An unloaded column reads as air everywhere (World.getBlock returns 0), which would
    // look like a free-fall and kill the player the moment the chunk streams in.
    const loaded = world.hasChunkColumn(px >> 4, pz >> 4);
    const eyeBlock = loaded ? world.getBlock(px, eyeY, pz) : Block.Air;
    const feetBlock = loaded ? world.getBlock(px, feetBlockY, pz) : Block.Air;

    const headInWater = eyeBlock === Block.Water;
    const inFluid = headInWater || feetBlock === Block.Water;

    /**
     * Buried = the head is really INSIDE something, which since P5 is no longer the same
     * question as "is that block id solid". A top slab in the cell your eyes are in only
     * fills its upper half: standing under one, `isSolid` said yes and suffocated you in
     * open air. Test the actual geometry against a small box at eye level instead.
     */
    const eyeH = player.position.y + EYE_HEIGHT;
    const headInSolid =
      loaded &&
      overlapsBlock(world, px, eyeY, pz, px + 0.4, eyeH - 0.05, pz + 0.4, px + 0.6, eyeH + 0.05, pz + 0.6);

    return {
      onGround: player.onGround,
      dy,
      headInWater,
      headInSolid,
      feetY: player.position.y,
      noFall: player.flying || player.noclip || inFluid || !loaded,
    };
  }
}
