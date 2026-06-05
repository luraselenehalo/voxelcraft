import * as THREE from 'three';
import type { World } from '../world/World';
import { moveAABB, type AABBBody } from '../core/physics';

const GRAVITY = 26;
const TERMINAL = 50;

/** Base for anything physical in the world (currently just mobs). */
export class Entity implements AABBBody {
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  yaw = 0;
  onGround = false;

  constructor(
    readonly group: THREE.Group,
    public halfWidth: number,
    public height: number,
  ) {}

  protected applyGravity(dt: number): void {
    this.velocity.y -= GRAVITY * dt;
    if (this.velocity.y < -TERMINAL) this.velocity.y = -TERMINAL;
  }

  update(dt: number, world: World): void {
    this.applyGravity(dt);
    moveAABB(world, this, dt);
    this.syncTransform();
  }

  protected syncTransform(): void {
    this.group.position.copy(this.position);
    this.group.rotation.y = this.yaw;
  }
}
