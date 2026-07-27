// Hearts and air bubbles, above the hotbar. Survival single-player only.
//
// Painted into two small canvases and redrawn ONLY when the displayed integer changes —
// a per-frame redraw of 10 hearts would be absorbed by the adaptive-resolution controller
// as a mysterious FPS loss rather than showing up as a visible stall.

import { MAX_AIR, MAX_HEALTH } from '../../shared/health';

const HEARTS = MAX_HEALTH / 2; // 10 hearts of 2 half-hearts each
const BUBBLES = 10;
const ICON = 18; // px per icon, including its gap
const PAD = 2;

/** Minecraft's heart: two overlapping lobes over a diamond body. Drawn once per state. */
function drawHeart(ctx: CanvasRenderingContext2D, x: number, y: number, fill: 'full' | 'half' | 'empty'): void {
  const s = ICON - PAD * 2;
  const cx = x + PAD;
  const cy = y + PAD;
  // outline / empty container
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(cx, cy + 2, s, s - 3);
  ctx.fillRect(cx + 1, cy + 1, s - 2, s - 1);
  if (fill === 'empty') return;
  const paint = (from: number, to: number): void => {
    ctx.fillRect(cx + from + 1, cy + 3, to - from, s - 6);
    ctx.fillRect(cx + from + 2, cy + 2, Math.max(0, to - from - 2), 2);
    ctx.fillRect(cx + from + 2, cy + s - 4, Math.max(0, to - from - 3), 1);
  };
  ctx.fillStyle = '#e23c3c';
  paint(0, fill === 'half' ? Math.floor(s / 2) - 1 : s - 2);
  // highlight
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.fillRect(cx + 2, cy + 3, 2, 2);
}

function drawBubble(ctx: CanvasRenderingContext2D, x: number, y: number, popped: boolean): void {
  const r = (ICON - PAD * 2) / 2;
  const cx = x + ICON / 2;
  const cy = y + ICON / 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = popped ? 'rgba(0,0,0,0.45)' : '#dff1ff';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.stroke();
  if (!popped) {
    ctx.beginPath();
    ctx.arc(cx - r * 0.3, cy - r * 0.3, r * 0.28, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }
}

export class HealthHUD {
  private readonly root: HTMLDivElement;
  private readonly heartCanvas: HTMLCanvasElement;
  private readonly airCanvas: HTMLCanvasElement;
  private lastHealth = -1;
  private lastAir = -1;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'health-hud';
    this.root.className = 'hidden';

    this.airCanvas = document.createElement('canvas');
    this.airCanvas.width = BUBBLES * ICON;
    this.airCanvas.height = ICON;
    this.heartCanvas = document.createElement('canvas');
    this.heartCanvas.width = HEARTS * ICON;
    this.heartCanvas.height = ICON;

    this.root.append(this.airCanvas, this.heartCanvas);
    parent.appendChild(this.root);
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }

  /** Repaint only when the integer state actually changed. */
  set(health: number, air: number): void {
    const h = Math.max(0, Math.min(MAX_HEALTH, Math.round(health)));
    // air is only shown while it is not full, like Minecraft
    const a = Math.max(0, Math.min(MAX_AIR, Math.round(air)));
    const bubbles = a >= MAX_AIR ? -1 : Math.ceil((a / MAX_AIR) * BUBBLES);
    if (h === this.lastHealth && bubbles === this.lastAir) return;
    this.lastHealth = h;
    this.lastAir = bubbles;

    const hc = this.heartCanvas.getContext('2d')!;
    hc.clearRect(0, 0, this.heartCanvas.width, this.heartCanvas.height);
    for (let i = 0; i < HEARTS; i++) {
      const filled = h - i * 2;
      drawHeart(hc, i * ICON, 0, filled >= 2 ? 'full' : filled === 1 ? 'half' : 'empty');
    }

    const ac = this.airCanvas.getContext('2d')!;
    ac.clearRect(0, 0, this.airCanvas.width, this.airCanvas.height);
    this.airCanvas.style.display = bubbles < 0 ? 'none' : 'block';
    if (bubbles >= 0) {
      for (let i = 0; i < BUBBLES; i++) drawBubble(ac, i * ICON, 0, i >= bubbles);
    }
  }
}
