import * as THREE from 'three';
import type { World } from '../world/World';
import type { Input } from '../core/Input';
import { Player } from './Player';
import { moveAABB } from '../core/physics';

const WALK_SPEED = 5.2;
const SPRINT_MULT = 1.7;
const FLY_SPEED = 14;
const FLY_SPRINT_MULT = 2.2;
const JUMP_SPEED = 8.6;
const GRAVITY = 28;
const TERMINAL = 55;
const DEFAULT_SENS = 0.0022;
const PITCH_LIMIT = Math.PI / 2 - 0.01;

/**
 * Walking/jumping/flying + voxel collision (delegated to core/physics.moveAABB).
 */
export class Controller {
  private readonly wish = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly rgt = new THREE.Vector3();

  /** radians of look per pixel of mouse movement; tweaked by Settings */
  sensitivity = DEFAULT_SENS;
  /** invert vertical look */
  invertY = false;
  /** ground-walk speed multiplier (co-op "Swift Boots" power-up; 1 = normal) */
  speedMultiplier = 1;

  // double-tap-W sprint
  private wWasDown = false;
  private lastWTap = -1;
  private sprintLatched = false;

  constructor(
    private readonly player: Player,
    private readonly world: World,
    private readonly input: Input,
  ) {}

  setSensitivity(scale: number): void {
    // `scale` is a user-facing 0.2..3 multiplier of the default
    this.sensitivity = DEFAULT_SENS * scale;
  }

  update(dt: number): void {
    this.look();
    this.move(dt);
  }

  private look(): void {
    const { dx, dy } = this.input.consumeMouse();
    this.player.yaw -= dx * this.sensitivity;
    this.player.pitch -= dy * this.sensitivity * (this.invertY ? -1 : 1);
    if (this.player.pitch > PITCH_LIMIT) this.player.pitch = PITCH_LIMIT;
    if (this.player.pitch < -PITCH_LIMIT) this.player.pitch = -PITCH_LIMIT;
  }

  private move(dt: number): void {
    const p = this.player;
    const input = this.input;

    // horizontal wish direction
    p.forward(this.fwd);
    p.right(this.rgt);
    this.wish.set(0, 0, 0);
    if (input.isDown('KeyW')) this.wish.add(this.fwd);
    if (input.isDown('KeyS')) this.wish.sub(this.fwd);
    if (input.isDown('KeyD')) this.wish.add(this.rgt);
    if (input.isDown('KeyA')) this.wish.sub(this.rgt);
    // analog joystick (touch): forward = moveY, strafe-right = moveX
    if (input.moveY !== 0) this.wish.addScaledVector(this.fwd, input.moveY);
    if (input.moveX !== 0) this.wish.addScaledVector(this.rgt, input.moveX);
    if (this.wish.lengthSq() > 0) this.wish.normalize();

    // double-tap W → latch sprint until W is released
    const wDown = input.isDown('KeyW');
    if (wDown && !this.wWasDown) {
      const now = performance.now();
      if (now - this.lastWTap < 300) this.sprintLatched = true;
      this.lastWTap = now;
    }
    if (!wDown) this.sprintLatched = false;
    this.wWasDown = wDown;

    const sprint = input.isDown('ControlLeft') || input.isDown('ControlRight') || this.sprintLatched;

    if (p.flying || p.noclip) {
      const speed = FLY_SPEED * (sprint ? FLY_SPRINT_MULT : 1);
      p.velocity.x = this.wish.x * speed;
      p.velocity.z = this.wish.z * speed;
      let vy = 0;
      if (input.isDown('Space')) vy += 1;
      if (input.isDown('ShiftLeft') || input.isDown('ShiftRight')) vy -= 1;
      p.velocity.y = vy * speed;
    } else {
      const speed = WALK_SPEED * (sprint ? SPRINT_MULT : 1) * this.speedMultiplier;
      p.velocity.x = this.wish.x * speed;
      p.velocity.z = this.wish.z * speed;
      p.velocity.y -= GRAVITY * dt;
      if (p.velocity.y < -TERMINAL) p.velocity.y = -TERMINAL;
      if (p.onGround && input.isDown('Space')) {
        p.velocity.y = JUMP_SPEED;
        p.onGround = false;
      }
    }

    if (p.noclip) {
      // ghost: integrate freely, passing through terrain
      p.position.x += p.velocity.x * dt;
      p.position.y += p.velocity.y * dt;
      p.position.z += p.velocity.z * dt;
      p.onGround = false;
    } else {
      moveAABB(this.world, p, dt);
    }
  }
}
