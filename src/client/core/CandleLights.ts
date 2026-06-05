import * as THREE from 'three';
import type { World } from '../world/World';
import { Block } from '../blocks/registry';

const POOL = 6; // PointLights (light mobs / entities); terrain uses baked block light
const SCAN_RADIUS = 8; // 17³ cells; cheaper for weak CPUs
const SCAN_INTERVAL = 0.5;

/**
 * Finds the candle blocks nearest the player and drives a small pool of warm
 * PointLights so mobs/entities (which use Lambert materials, not baked terrain
 * light) get lit near candles. The terrain itself is lit by baked block light.
 */
export class CandleLights {
  private readonly lights: THREE.PointLight[] = [];
  private timer = 0;

  constructor(
    scene: THREE.Scene,
    private readonly world: World,
  ) {
    for (let i = 0; i < POOL; i++) {
      const l = new THREE.PointLight(0xffb24d, 0, 12, 2);
      l.visible = false;
      scene.add(l);
      this.lights.push(l);
    }
  }

  update(dt: number, playerPos: THREE.Vector3): void {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = SCAN_INTERVAL;

    const found: { x: number; y: number; z: number; d: number }[] = [];
    const px = Math.floor(playerPos.x);
    const py = Math.floor(playerPos.y);
    const pz = Math.floor(playerPos.z);
    for (let dy = -SCAN_RADIUS; dy <= SCAN_RADIUS; dy++) {
      for (let dz = -SCAN_RADIUS; dz <= SCAN_RADIUS; dz++) {
        for (let dx = -SCAN_RADIUS; dx <= SCAN_RADIUS; dx++) {
          if (this.world.getBlock(px + dx, py + dy, pz + dz) === Block.Candle) {
            found.push({ x: px + dx, y: py + dy, z: pz + dz, d: dx * dx + dy * dy + dz * dz });
          }
        }
      }
    }
    found.sort((a, b) => a.d - b.d);

    // PointLights (light mobs)
    for (let i = 0; i < POOL; i++) {
      const l = this.lights[i]!;
      const c = found[i];
      if (c) {
        l.position.set(c.x + 0.5, c.y + 0.6, c.z + 0.5);
        l.intensity = 9;
        l.visible = true;
      } else {
        l.visible = false;
        l.intensity = 0;
      }
    }
  }
}
