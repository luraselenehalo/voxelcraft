// A floating name + stat row drawn above a remote player (M-Pass1). Implemented as
// a THREE.Sprite (always faces the camera for free) textured from a 2D canvas. The
// canvas is only re-rendered when the text actually changes, so it's cheap per frame.
// depthTest off → names stay readable through teammates/barricades in a hectic defence.

import * as THREE from 'three';

const CANVAS_W = 256;
const CANVAS_H = 96;
const WORLD_W = 2.0; // sprite width in blocks (perspective shrinks it at distance → subtle far away)
const WORLD_H = (CANVAS_H / CANVAS_W) * WORLD_W;
const EMOJI_FONT = '600 30px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
const NAME_FONT = '700 34px system-ui,"Segoe UI",sans-serif';

export class Nametag {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  private readonly sprite: THREE.Sprite;
  private cache = '';

  constructor(private readonly scene: THREE.Scene) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = CANVAS_W;
    this.canvas.height = CANVAS_H;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.minFilter = THREE.LinearFilter; // no mipmaps → no shimmer at distance
    this.texture.magFilter = THREE.LinearFilter;
    const mat = new THREE.SpriteMaterial({ map: this.texture, transparent: true, depthTest: false, depthWrite: false });
    this.sprite = new THREE.Sprite(mat);
    this.sprite.scale.set(WORLD_W, WORLD_H, 1);
    this.sprite.renderOrder = 999; // draw over the world (depthTest is off anyway)
    this.sprite.visible = false;
    scene.add(this.sprite);
  }

  /** Update the label; re-renders the canvas only when something changed. */
  setText(name: string, kills: number, qCorrect: number, coins: number): void {
    const key = `${name}|${kills}|${qCorrect}|${coins}`;
    if (key === this.cache) return;
    this.cache = key;
    const c = this.ctx;
    c.clearRect(0, 0, CANVAS_W, CANVAS_H);

    // name (top), with a soft dark plate behind for legibility against any background
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = NAME_FONT;
    const label = name || 'Player';
    const nameW = Math.min(CANVAS_W - 12, c.measureText(label).width + 28);
    roundRect(c, (CANVAS_W - nameW) / 2, 6, nameW, 42, 10);
    c.fillStyle = 'rgba(10,12,18,0.62)';
    c.fill();
    c.fillStyle = '#fff';
    c.fillText(label, CANVAS_W / 2, 28);

    // stat row (bottom): ⚔️kills  ✅correct  💰coins
    c.font = EMOJI_FONT;
    c.fillStyle = '#ffe08a';
    c.fillText(`⚔️${kills}  ✅${qCorrect}  💰${coins}`, CANVAS_W / 2, 74);

    this.texture.needsUpdate = true;
    this.sprite.visible = true;
  }

  setPosition(x: number, y: number, z: number): void {
    this.sprite.position.set(x, y, z);
  }

  dispose(): void {
    this.scene.remove(this.sprite);
    this.texture.dispose();
    (this.sprite.material as THREE.SpriteMaterial).dispose();
  }
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}
