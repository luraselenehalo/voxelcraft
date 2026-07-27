// Progressive block-break crack overlay (co-op). The server streams blockCrack events
// (stage 1..N) while a zombie chews through a placed barricade; we draw a Minecraft-style
// crack decal on that cell that deepens with the stage, and remove it on the final shatter
// (the blockBreak event) or when the zombie gives up (stage 0). A per-cell TTL also expires
// stale cracks if a clear ever gets missed. One shared geometry + N shared textures.

import * as THREE from 'three';
import { BLOCK_CRACK_STAGES } from '../../shared/gameRules';

const CRACK_TTL_MS = 700; // drop a crack if no update arrives within this (safety net)

/** Build N cumulative crack textures: each stage adds more cracks than the last. */
function makeCrackTextures(): THREE.Texture[] {
  const N = BLOCK_CRACK_STAGES;
  const SZ = 32;
  // Fixed crack strokes (each a 2-segment polyline in 0..1 texture space), revealed
  // progressively. Deterministic so every cell cracks identically (no per-cell RNG).
  const strokes: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
    [0.5, 0.5, 0.62, 0.3, 0.82, 0.12],
    [0.5, 0.5, 0.34, 0.36, 0.14, 0.2],
    [0.5, 0.5, 0.66, 0.66, 0.88, 0.86],
    [0.5, 0.5, 0.36, 0.64, 0.14, 0.84],
    [0.5, 0.5, 0.5, 0.28, 0.46, 0.05],
    [0.5, 0.5, 0.74, 0.5, 0.95, 0.55],
    [0.5, 0.5, 0.28, 0.5, 0.05, 0.45],
    [0.5, 0.5, 0.52, 0.74, 0.56, 0.96],
  ];
  const out: THREE.Texture[] = [];
  for (let s = 1; s <= N; s++) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = SZ;
    const ctx = cv.getContext('2d')!;
    ctx.clearRect(0, 0, SZ, SZ);
    // a darkening wash that deepens with the stage — reads as visible "damage" at any distance
    ctx.fillStyle = `rgba(8,8,12,${(0.05 + 0.32 * (s / N)).toFixed(3)})`;
    ctx.fillRect(0, 0, SZ, SZ);
    ctx.strokeStyle = 'rgba(8,8,12,0.92)';
    ctx.lineWidth = 2.4;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const count = Math.max(1, Math.ceil((s / N) * strokes.length));
    for (let i = 0; i < count && i < strokes.length; i++) {
      const k = strokes[i]!;
      ctx.beginPath();
      ctx.moveTo(k[0] * SZ, k[1] * SZ);
      ctx.lineTo(k[2] * SZ, k[3] * SZ);
      ctx.lineTo(k[4] * SZ, k[5] * SZ);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    out.push(tex);
  }
  return out;
}

interface Crack {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  expire: number;
  stage: number; // last stage applied, so a per-frame set() doesn't re-flag the material
}

export class BlockCracks {
  private readonly textures: THREE.Texture[];
  private readonly geo = new THREE.BoxGeometry(1.02, 1.02, 1.02); // sits just proud of the block faces
  private readonly active = new Map<string, Crack>();

  constructor(private readonly scene: THREE.Scene) {
    this.textures = makeCrackTextures();
  }

  /** Show/advance the crack overlay at a cell. stage 1..N picks the texture; stage<=0 clears. */
  set(x: number, y: number, z: number, stage: number, nowMs: number): void {
    if (stage <= 0) {
      this.clear(x, y, z);
      return;
    }
    const key = `${x},${y},${z}`;
    const idx = Math.min(this.textures.length - 1, Math.max(0, stage - 1));
    let e = this.active.get(key);
    if (!e) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.textures[idx],
        transparent: true,
        depthWrite: false,
        polygonOffset: true, // avoid z-fighting with the block face it overlays
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -2,
      });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.position.set(x + 0.5, y + 0.5, z + 0.5);
      mesh.renderOrder = 3;
      this.scene.add(mesh);
      e = { mesh, mat, expire: 0, stage: idx };
      this.active.set(key, e);
    } else if (e.stage !== idx) {
      // Only when the stage ACTUALLY changes. Client-side mining refreshes this cell every
      // frame to keep the TTL alive; flagging needsUpdate 60×/s would re-upload the
      // material each time for no visual difference.
      e.mat.map = this.textures[idx]!;
      e.mat.needsUpdate = true;
      e.stage = idx;
    }
    e.expire = nowMs + CRACK_TTL_MS;
  }

  /** Remove the crack overlay at a cell (on shatter, or when the zombie abandons it). */
  clear(x: number, y: number, z: number): void {
    this.removeKey(`${x},${y},${z}`);
  }

  /** Expire cracks that stopped receiving updates (safety net for a missed clear). */
  update(nowMs: number): void {
    for (const [key, e] of this.active) if (nowMs > e.expire) this.dispose(key, e);
  }

  /** Drop every crack (e.g. entering/leaving a co-op session). */
  reset(): void {
    for (const [key, e] of this.active) this.dispose(key, e);
  }

  private removeKey(key: string): void {
    const e = this.active.get(key);
    if (e) this.dispose(key, e);
  }

  private dispose(key: string, e: Crack): void {
    this.scene.remove(e.mesh);
    e.mat.dispose(); // shared geo + textures are NOT disposed here (reused across cells/sessions)
    this.active.delete(key);
  }
}
