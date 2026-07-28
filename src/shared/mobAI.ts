// The locomotion every walking mob shares: head toward a point, fall, hop a one-block
// ledge, and shrug off knockback. Pure — NO Three.js / DOM — because it runs on the
// server for the co-op zombies AND on the client for single-player hostiles.
//
// Deliberately NOT the whole AI: who to chase, when to hit, whether to chew a barricade
// are game-specific decisions that stay with each caller. This is only "how a mob moves".

import { moveAABB, type AABBBody, type BlockSource } from './physics';

export const MOB_GRAVITY = 26;
/** Upward impulse when a mob is shoving into a one-block step. */
export const MOB_HOP_SPEED = 8;
/** Per-tick horizontal knockback damping (applied as a plain multiply, as before). */
export const KNOCKBACK_DECAY = 0.85;

/** A mob body: an AABB that also carries decaying knockback and a facing angle. */
export interface MobBody extends AABBBody {
  yaw: number;
  /** knockback velocity, decays every step */
  kx: number;
  kz: number;
}

export interface SeekResult {
  /** horizontal distance to the target at the START of the step */
  dist: number;
  /** was the mob trying to close the gap this step? */
  moving: boolean;
  /** it wanted to move but barely did — blocked by a wall or a ledge */
  stuck: boolean;
}

/**
 * Walk one step toward (tx, tz), stopping once within `stopWithin`.
 *
 * Movement order matters and matches the original server behaviour exactly: horizontal
 * velocity from the direction plus current knockback, then gravity, then decay the
 * knockback, then resolve the move, then hop if it got stuck while wanting to move.
 */
export function seekStep(
  world: BlockSource,
  body: MobBody,
  tx: number,
  tz: number,
  speed: number,
  dt: number,
  stopWithin: number,
): SeekResult {
  const dx = tx - body.position.x;
  const dz = tz - body.position.z;
  const dist = Math.hypot(dx, dz) || 1;
  body.yaw = Math.atan2(-dx, -dz); // models face -Z at yaw 0

  const moving = dist > stopWithin * 0.9;
  body.velocity.x = (moving ? (dx / dist) * speed : 0) + body.kx;
  body.velocity.z = (moving ? (dz / dist) * speed : 0) + body.kz;
  body.velocity.y -= MOB_GRAVITY * dt;
  body.kx *= KNOCKBACK_DECAY;
  body.kz *= KNOCKBACK_DECAY;

  const bx = body.position.x;
  const bz = body.position.z;
  moveAABB(world, body, dt);

  // auto-hop: it asked to move, is on the ground, but hardly went anywhere
  const moved = (body.position.x - bx) ** 2 + (body.position.z - bz) ** 2;
  const want = (body.velocity.x * dt) ** 2 + (body.velocity.z * dt) ** 2;
  const stuck = moving && body.onGround && moved < want * 0.25;
  if (stuck) body.velocity.y = MOB_HOP_SPEED;

  return { dist, moving, stuck };
}

/** Shove a mob away from (fromX, fromZ). */
export function applyKnockback(body: MobBody, fromX: number, fromZ: number, strength: number): void {
  const dx = body.position.x - fromX;
  const dz = body.position.z - fromZ;
  const d = Math.hypot(dx, dz) || 1;
  body.kx += (dx / d) * strength;
  body.kz += (dz / d) * strength;
}
