import * as THREE from 'three';
import { Block } from '../blocks/registry';

export const PLAYER_WIDTH = 0.6;
export const PLAYER_HEIGHT = 1.8;
// single source of truth — the server measures interaction reach from the same origin
export { PLAYER_EYE_HEIGHT as EYE_HEIGHT } from '../../shared/gameRules';
import { PLAYER_EYE_HEIGHT as EYE_HEIGHT } from '../../shared/gameRules';

/**
 * Player state. `position` is the FEET point (centre on X/Z, bottom on Y).
 * The camera sits at EYE_HEIGHT above it.
 */
export class Player {
  /** feet position */
  readonly position = new THREE.Vector3(0, 90, 0);
  readonly velocity = new THREE.Vector3(0, 0, 0);
  yaw = 0;
  pitch = 0;
  onGround = false;
  flying = false;
  /** ghost spectator: fly with no collision (passes through walls); set while dead in co-op */
  noclip = false;

  /**
   * How high we walk up without jumping (shared/physics.ts). Only the player has one:
   * mobs auto-hop in mobAI and item drops must not learn to climb. Set in main.ts.
   */
  stepHeight = 0;

  /** hotbar selection (block id) */
  selected: Block = Block.Grass;

  get halfWidth(): number {
    return PLAYER_WIDTH / 2;
  }

  get height(): number {
    return PLAYER_HEIGHT;
  }

  applyToCamera(camera: THREE.PerspectiveCamera): void {
    camera.rotation.order = 'YXZ';
    camera.position.set(this.position.x, this.position.y + EYE_HEIGHT, this.position.z);
    camera.rotation.set(this.pitch, this.yaw, 0);
  }

  /** Horizontal forward unit vector derived from yaw. */
  forward(out: THREE.Vector3): THREE.Vector3 {
    return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  /** Horizontal right unit vector derived from yaw. */
  right(out: THREE.Vector3): THREE.Vector3 {
    return out.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
  }
}
