import * as THREE from 'three';
import type { World } from '../world/World';
import { isSolid } from '../blocks/registry';
import { Entity } from './Entity';
import { buildMobModel, SPECIES, type SpeciesId } from './MobModel';

// apex must clear a full block: v²/(2·gravity≈26) ≥ 1 → v ≳ 7.3
const JUMP_SPEED = 8.4;
const LEG_SWING = 0.6;

/**
 * A wandering farm animal. Idle ↔ walk state machine, auto-jumps 1-block steps,
 * swings its legs while moving. No health/combat (creative only).
 */
export class Mob extends Entity {
  readonly species: SpeciesId;
  private readonly legs: THREE.Object3D[];
  private readonly speed: number;

  private mode: 'idle' | 'walk' = 'idle';
  private timer = 0;
  private headingYaw = 0;
  private walkPhase = 0;

  constructor(species: SpeciesId, rand: () => number) {
    const cfg = SPECIES[species];
    const model = buildMobModel(species);
    super(model.group, cfg.halfWidth, cfg.height);
    this.species = species;
    this.legs = model.legs;
    this.speed = cfg.speed;
    this.pickNewState(rand);
  }

  private pickNewState(rand: () => number): void {
    if (rand() < 0.45) {
      this.mode = 'idle';
      this.timer = 1 + rand() * 3;
    } else {
      this.mode = 'walk';
      this.timer = 2 + rand() * 4;
      this.headingYaw = rand() * Math.PI * 2;
    }
  }

  tick(dt: number, world: World, rand: () => number): void {
    this.timer -= dt;
    if (this.timer <= 0) this.pickNewState(rand);

    if (this.mode === 'walk') {
      this.yaw = this.headingYaw;
      this.velocity.x = Math.sin(this.yaw) * this.speed;
      this.velocity.z = Math.cos(this.yaw) * this.speed;
      this.maybeStepUp(world);
    } else {
      this.velocity.x = 0;
      this.velocity.z = 0;
    }

    this.update(dt, world);

    // walked into a wall (collision zeroed horizontal velocity) → turn elsewhere
    if (this.mode === 'walk' && this.velocity.x === 0 && this.velocity.z === 0) {
      this.headingYaw = rand() * Math.PI * 2;
    }

    this.animateLegs(dt);
  }

  /** Hop over a single-block step directly ahead. */
  private maybeStepUp(world: World): void {
    if (!this.onGround) return;
    const ax = this.position.x + Math.sin(this.yaw) * (this.halfWidth + 0.25);
    const az = this.position.z + Math.cos(this.yaw) * (this.halfWidth + 0.25);
    const fx = Math.floor(ax);
    const fz = Math.floor(az);
    const footY = Math.floor(this.position.y + 0.1);
    const stepBlocked = isSolid(world.getBlock(fx, footY, fz));
    const headClear = !isSolid(world.getBlock(fx, footY + 1, fz));
    if (stepBlocked && headClear) this.velocity.y = JUMP_SPEED;
  }

  private animateLegs(dt: number): void {
    const walking = this.mode === 'walk' && this.onGround;
    if (walking) {
      this.walkPhase += dt * this.speed * 6;
      this.legs.forEach((l, i) => {
        l.rotation.x = Math.sin(this.walkPhase + (i % 2 === 0 ? 0 : Math.PI)) * LEG_SWING;
      });
    } else {
      this.walkPhase += dt * 1.5; // gentle idle phase
      this.legs.forEach((l) => {
        l.rotation.x *= 0.8;
      });
    }
    // head nod / idle look — animates every mob, even when standing
    const head = this.group.userData.head as THREE.Object3D | undefined;
    if (head) {
      const amp = walking ? 0.18 : 0.06;
      head.rotation.x = Math.sin(this.walkPhase * (walking ? 1 : 0.6)) * amp;
      head.rotation.z = Math.sin(this.walkPhase * 0.5) * amp * 0.4;
    }
  }
}
