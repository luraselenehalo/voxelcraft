import * as THREE from 'three';
import type { World } from '../world/World';
import type { Generator } from '../world/Generator';
import { SEA_LEVEL } from '../world/Generator';
import type { ChunkManager } from '../world/ChunkManager';
import { Block } from '../blocks/registry';
import { worldToChunk } from '../world/coords';
import { Mob } from './Mob';
import { SPECIES_IDS, type SpeciesId } from './MobModel';

const MAX_MOBS = 28;
const SPAWN_INTERVAL = 1.2; // seconds between spawn attempts
const SPAWN_TRIES = 8;

/**
 * Spawns farm-animal herds on grass near the player and despawns them when far.
 * Updates every mob each frame (cheap at the cap).
 */
export class EntityManager {
  private readonly mobs: Mob[] = [];
  private spawnCooldown = 0;
  private readonly rand: () => number = () => Math.random();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: World,
    private readonly generator: Generator,
    private readonly chunks: ChunkManager,
  ) {}

  get count(): number {
    return this.mobs.length;
  }

  update(dt: number, playerPos: THREE.Vector3): void {
    for (const mob of this.mobs) mob.tick(dt, this.world, this.rand);
    this.despawnFar(playerPos);

    this.spawnCooldown -= dt;
    if (this.spawnCooldown <= 0) {
      this.spawnCooldown = SPAWN_INTERVAL;
      if (this.mobs.length < MAX_MOBS) this.attemptSpawn(playerPos);
    }
  }

  /** Pre-populate a few herds around a point (used at spawn). */
  seedAround(pos: THREE.Vector3, attempts = 5): void {
    for (let i = 0; i < attempts; i++) this.attemptSpawn(pos);
  }

  /** Remove every mob (used when leaving single-player for the co-op arena). */
  clear(): void {
    for (const mob of this.mobs) this.dispose(mob);
    this.mobs.length = 0;
  }

  private attemptSpawn(playerPos: THREE.Vector3): void {
    const R = this.chunks.getRenderDistance();
    const pcx = worldToChunk(playerPos.x);
    const pcz = worldToChunk(playerPos.z);

    for (let t = 0; t < SPAWN_TRIES; t++) {
      const ang = this.rand() * Math.PI * 2;
      const dist = 3 + this.rand() * Math.max(1, R - 3);
      const cx = pcx + Math.round(Math.cos(ang) * dist);
      const cz = pcz + Math.round(Math.sin(ang) * dist);
      if (!this.chunks.isColumnLoaded(cx, cz)) continue;

      const wx = cx * 16 + Math.floor(this.rand() * 16);
      const wz = cz * 16 + Math.floor(this.rand() * 16);
      if (!this.isGrassSurface(wx, wz)) continue;

      const species = SPECIES_IDS[Math.floor(this.rand() * SPECIES_IDS.length)]!;
      const herd = 1 + Math.floor(this.rand() * 4);
      for (let h = 0; h < herd && this.mobs.length < MAX_MOBS; h++) {
        const ox = wx + Math.floor((this.rand() - 0.5) * 4);
        const oz = wz + Math.floor((this.rand() - 0.5) * 4);
        this.spawnOne(species, ox, oz);
      }
      return;
    }
  }

  private isGrassSurface(wx: number, wz: number): boolean {
    const h = this.generator.heightAt(wx, wz);
    if (h <= SEA_LEVEL) return false;
    return (
      this.world.getBlock(wx, h, wz) === Block.Grass &&
      this.world.getBlock(wx, h + 1, wz) === Block.Air &&
      this.world.getBlock(wx, h + 2, wz) === Block.Air
    );
  }

  private spawnOne(species: SpeciesId, wx: number, wz: number): void {
    if (!this.isGrassSurface(wx, wz)) return;
    const h = this.generator.heightAt(wx, wz);
    const mob = new Mob(species, this.rand);
    mob.position.set(wx + 0.5, h + 1, wz + 0.5);
    mob.yaw = this.rand() * Math.PI * 2;
    this.scene.add(mob.group);
    this.mobs.push(mob);
  }

  private despawnFar(playerPos: THREE.Vector3): void {
    const limit = (this.chunks.getRenderDistance() + 1) * 16;
    const limitSq = limit * limit;
    for (let i = this.mobs.length - 1; i >= 0; i--) {
      const mob = this.mobs[i]!;
      const dx = mob.position.x - playerPos.x;
      const dz = mob.position.z - playerPos.z;
      if (dx * dx + dz * dz > limitSq) {
        this.dispose(mob);
        this.mobs.splice(i, 1);
      }
    }
  }

  private dispose(mob: Mob): void {
    this.scene.remove(mob.group);
    mob.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mat = obj.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat.dispose();
      }
    });
  }
}
