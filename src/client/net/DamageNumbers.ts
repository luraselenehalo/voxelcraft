// Floating damage numbers (combat feedback). A small pool of camera-facing sprites
// that pop up at a world position, rise and fade over ~0.8s, then return to the pool.
// Cheap + mobile-safe: tiny canvas textures, reused; nothing allocated per hit at steady state.

import * as THREE from 'three';

const LIFE = 0.85; // seconds
const RISE = 1.6; // blocks risen over the lifetime
const POOL = 24;

interface Pop {
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  tex: THREE.CanvasTexture;
  life: number;
  baseY: number;
}

export class DamageNumbers {
  private readonly pool: Pop[] = [];

  constructor(private readonly scene: THREE.Scene) {}

  private make(): Pop {
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 48;
    const tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearFilter;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(1.1, 0.55, 1);
    sprite.renderOrder = 998;
    sprite.visible = false;
    this.scene.add(sprite);
    const p: Pop = { sprite, canvas, tex, life: 0, baseY: 0 };
    this.pool.push(p);
    return p;
  }

  /** Pop a damage number at (x,y,z). `crit` (a kill) draws it bigger + gold. */
  spawn(value: number, x: number, y: number, z: number, crit = false): void {
    const p = this.pool.find((q) => q.life <= 0) ?? (this.pool.length < POOL ? this.make() : null);
    if (!p) return;
    const c = p.canvas.getContext('2d')!;
    c.clearRect(0, 0, p.canvas.width, p.canvas.height);
    c.font = `700 ${crit ? 40 : 32}px system-ui, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineWidth = 5;
    c.strokeStyle = 'rgba(0,0,0,0.85)';
    c.fillStyle = crit ? '#ffd76a' : '#fff';
    const txt = `${Math.round(value)}`;
    c.strokeText(txt, 48, 24);
    c.fillText(txt, 48, 24);
    p.tex.needsUpdate = true;
    p.sprite.position.set(x + (Math.random() - 0.5) * 0.5, y, z);
    p.sprite.scale.set(crit ? 1.5 : 1.1, crit ? 0.75 : 0.55, 1);
    p.baseY = y;
    p.life = LIFE;
    p.sprite.visible = true;
    (p.sprite.material as THREE.SpriteMaterial).opacity = 1;
  }

  update(dt: number): void {
    for (const p of this.pool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      const t = 1 - p.life / LIFE; // 0→1
      p.sprite.position.y = p.baseY + RISE * t;
      (p.sprite.material as THREE.SpriteMaterial).opacity = Math.max(0, 1 - t * t);
      if (p.life <= 0) p.sprite.visible = false;
    }
  }

  clear(): void {
    for (const p of this.pool) {
      p.life = 0;
      p.sprite.visible = false;
    }
  }
}
