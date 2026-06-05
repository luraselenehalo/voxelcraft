import * as THREE from 'three';
import { buildPlayerModel, buildTexturedPlayerModel, skinTextureFromDataURL } from './PlayerModel';

/** Just the skin fields Avatar needs (Settings satisfies this; so do remote players). */
export interface AvatarSkin {
  skinId: string;
  slim: boolean;
  customSkin?: string;
}

const MAX_SWING = 0.85; // peak limb angle (rad) at full speed
const HEAD_LIMIT = 1.2; // how far the head can turn relative to the body (rad)

function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** Frame-rate-independent smoothing factor. */
function smooth(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt);
}

/**
 * The player's body shown in third-person. Built from the current skin/slim.
 * Smooth body turning (body eases toward look dir, head turns independently),
 * with a speed-scaled walking limb swing that eases in/out.
 */
export class Avatar {
  private group: THREE.Group | null = null;
  private limbs: THREE.Object3D[] = [];
  private head: THREE.Object3D | null = null;
  private phase = 0;
  private amp = 0;
  private bodyYaw = 0;
  private initialized = false;

  constructor(private readonly scene: THREE.Scene) {}

  rebuild(settings: AvatarSkin): void {
    if (this.group) {
      this.scene.remove(this.group);
      this.dispose(this.group);
    }
    const g =
      settings.skinId === 'custom' && settings.customSkin
        ? buildTexturedPlayerModel(skinTextureFromDataURL(settings.customSkin), settings.slim)
        : buildPlayerModel(settings.skinId, settings.slim);
    this.group = g;
    this.limbs = (g.userData.limbs as THREE.Object3D[]) ?? [];
    this.head = (g.userData.head as THREE.Object3D) ?? null;
    g.visible = false;
    this.scene.add(g);
  }

  setVisible(v: boolean): void {
    if (this.group) this.group.visible = v;
  }

  /** Remove from the scene entirely (used when a remote player leaves). */
  remove(): void {
    if (!this.group) return;
    this.scene.remove(this.group);
    this.dispose(this.group);
    this.group = null;
    this.limbs = [];
    this.head = null;
    this.initialized = false;
  }

  /** `speed` = horizontal blocks/sec; `onGround` gates the walk cycle. */
  update(dt: number, pos: THREE.Vector3, yaw: number, pitch: number, speed: number, onGround: boolean): void {
    const g = this.group;
    if (!g) return;
    g.position.copy(pos);

    // snap on first frame so it doesn't whip around from 0
    if (!this.initialized) {
      this.bodyYaw = yaw;
      this.initialized = true;
    }

    // body eases toward the look direction; turns faster while walking
    const walking = onGround && speed > 0.3;
    const turnRate = walking ? 12 : 6;
    this.bodyYaw += normalizeAngle(yaw - this.bodyYaw) * smooth(turnRate, dt);
    g.rotation.y = this.bodyYaw + Math.PI; // model faces +Z; look dir is -Z at yaw 0

    // head turns to the look dir independently of the body (clamped)
    if (this.head) {
      const headYaw = THREE.MathUtils.clamp(normalizeAngle(yaw - this.bodyYaw), -HEAD_LIMIT, HEAD_LIMIT);
      this.head.rotation.y = headYaw;
      this.head.rotation.x = -pitch * 0.5;
    }

    // walk cycle: amplitude eases toward a speed-scaled target; phase speed tracks gait
    const targetAmp = walking ? Math.min(MAX_SWING, speed * 0.16) : 0;
    this.amp += (targetAmp - this.amp) * smooth(10, dt);
    this.phase += dt * (4 + speed * 1.4);
    const a = Math.sin(this.phase) * this.amp;
    // limbs: [rArm, lArm, rLeg, lLeg] — diagonal gait
    if (this.limbs[0]) this.limbs[0].rotation.x = a;
    if (this.limbs[1]) this.limbs[1].rotation.x = -a;
    if (this.limbs[2]) this.limbs[2].rotation.x = -a;
    if (this.limbs[3]) this.limbs[3].rotation.x = a;
  }

  private dispose(group: THREE.Group): void {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        const m = o.material as THREE.Material | THREE.Material[];
        if (Array.isArray(m)) m.forEach((mm) => mm.dispose());
        else m.dispose();
      }
    });
  }
}
