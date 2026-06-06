// On-screen touch controls for phones/tablets: a left virtual joystick (move), a
// right-side drag zone (look), and big action buttons (attack / place / jump) + a
// pause button. Feeds the shared Input (analog move, injected look, virtual Space)
// so the Controller is unchanged. Multi-touch: each touch is classified by where it
// starts (joystick zone / button / look) and tracked by its identifier.

import type { Input } from '../core/Input';

export interface TouchCallbacks {
  onAttack: () => void;
  onPlace: () => void;
  onPause: () => void;
  onShop?: () => void; // co-op survival: open the shop (prep phase)
  onReady?: () => void; // co-op survival: toggle the skip/ready vote
}

const JOY_RADIUS = 60; // px the knob travels from centre
const DEAD_ZONE = 0.18; // ignore tiny pushes
const LOOK_SCALE = 2.2; // finger-drag pixels → look pixels (touch drags are slower than a mouse)

interface ActiveTouch {
  role: 'joy' | 'look';
  lastX: number;
  lastY: number;
}

export class TouchControls {
  private readonly root: HTMLDivElement;
  private readonly joyBase: HTMLDivElement;
  private readonly joyKnob: HTMLDivElement;
  private readonly jumpBtn: HTMLButtonElement;
  private readonly shopBtn: HTMLButtonElement;
  private readonly readyBtn: HTMLButtonElement;
  private readonly touches = new Map<number, ActiveTouch>();
  private joyId: number | null = null;
  private joyCx = 0;
  private joyCy = 0;
  private visible = false;

  constructor(parent: HTMLElement, private readonly input: Input, private readonly cb: TouchCallbacks) {
    this.root = document.createElement('div');
    this.root.id = 'touch-controls';
    this.root.className = 'hidden';

    // a transparent right-side zone catches look drags (buttons sit above it)
    const lookZone = document.createElement('div');
    lookZone.className = 'tc-look';
    this.root.appendChild(lookZone);

    this.joyBase = document.createElement('div');
    this.joyBase.className = 'tc-joy';
    this.joyKnob = document.createElement('div');
    this.joyKnob.className = 'tc-knob';
    this.joyBase.appendChild(this.joyKnob);
    this.root.appendChild(this.joyBase);

    const attackBtn = this.button('tc-attack', '⚔', () => this.cb.onAttack());
    const placeBtn = this.button('tc-place', '🧱', () => this.cb.onPlace());
    this.jumpBtn = this.button('tc-jump', '⤴', null); // hold = jump (handled via virtual Space)
    this.jumpBtn.addEventListener('touchstart', (e) => {
      e.preventDefault();
      e.stopPropagation(); // don't let the root treat this as a look drag (phantom camera turn)
      this.input.setVirtualKey('Space', true);
      this.jumpBtn.classList.add('pressed');
    });
    const releaseJump = (e: Event): void => {
      e.preventDefault();
      this.input.setVirtualKey('Space', false);
      this.jumpBtn.classList.remove('pressed');
    };
    this.jumpBtn.addEventListener('touchend', releaseJump);
    this.jumpBtn.addEventListener('touchcancel', releaseJump);

    const pauseBtn = this.button('tc-pause', '⏸', () => this.cb.onPause());

    // co-op survival extras (hidden unless setCoopMode(true)): shop + ready/skip vote
    this.shopBtn = this.button('tc-shop coop-only', '🛒', () => this.cb.onShop?.());
    this.readyBtn = this.button('tc-ready coop-only', '✅', () => this.cb.onReady?.());

    this.root.append(attackBtn, placeBtn, this.jumpBtn, pauseBtn, this.shopBtn, this.readyBtn);
    parent.appendChild(this.root);
    this.setCoopMode(false);

    // global touch handling for the joystick + look (buttons stop their own events)
    this.root.addEventListener('touchstart', this.onStart, { passive: false });
    this.root.addEventListener('touchmove', this.onMove, { passive: false });
    this.root.addEventListener('touchend', this.onEnd, { passive: false });
    this.root.addEventListener('touchcancel', this.onEnd, { passive: false });
  }

  private button(cls: string, label: string, onTap: (() => void) | null): HTMLButtonElement {
    const b = document.createElement('button');
    b.className = `tc-btn ${cls}`;
    b.textContent = label;
    if (onTap) {
      b.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation(); // don't let the root treat this as a look/joy touch
        b.classList.add('pressed');
        onTap();
      });
      const up = (e: Event): void => {
        e.preventDefault();
        b.classList.remove('pressed');
      };
      b.addEventListener('touchend', up);
      b.addEventListener('touchcancel', up);
    }
    return b;
  }

  private onStart = (e: TouchEvent): void => {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      // a touch starting inside the joystick base (and none active yet) drives movement
      if (this.joyId === null && this.inJoystick(t.clientX, t.clientY)) {
        this.joyId = t.identifier;
        const r = this.joyBase.getBoundingClientRect();
        this.joyCx = r.left + r.width / 2;
        this.joyCy = r.top + r.height / 2;
        this.touches.set(t.identifier, { role: 'joy', lastX: t.clientX, lastY: t.clientY });
        this.updateJoy(t.clientX, t.clientY);
      } else {
        // everything else (the right side) is a look drag
        this.touches.set(t.identifier, { role: 'look', lastX: t.clientX, lastY: t.clientY });
      }
    }
  };

  private onMove = (e: TouchEvent): void => {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      const at = this.touches.get(t.identifier);
      if (!at) continue;
      if (at.role === 'joy') {
        this.updateJoy(t.clientX, t.clientY);
      } else {
        this.input.addLook((t.clientX - at.lastX) * LOOK_SCALE, (t.clientY - at.lastY) * LOOK_SCALE);
        at.lastX = t.clientX;
        at.lastY = t.clientY;
      }
    }
  };

  private onEnd = (e: TouchEvent): void => {
    for (const t of Array.from(e.changedTouches)) {
      const at = this.touches.get(t.identifier);
      if (!at) continue;
      this.touches.delete(t.identifier);
      if (at.role === 'joy') this.resetJoy();
    }
  };

  private inJoystick(x: number, y: number): boolean {
    const r = this.joyBase.getBoundingClientRect();
    const pad = 40; // generous activation margin around the base
    return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
  }

  private updateJoy(x: number, y: number): void {
    let dx = x - this.joyCx;
    let dy = y - this.joyCy;
    const len = Math.hypot(dx, dy);
    if (len > JOY_RADIUS) {
      dx = (dx / len) * JOY_RADIUS;
      dy = (dy / len) * JOY_RADIUS;
    }
    this.joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
    const nx = dx / JOY_RADIUS;
    const ny = dy / JOY_RADIUS;
    this.input.moveX = Math.abs(nx) < DEAD_ZONE ? 0 : nx; // strafe right
    this.input.moveY = Math.abs(ny) < DEAD_ZONE ? 0 : -ny; // up on screen = forward
  }

  private resetJoy(): void {
    this.joyId = null;
    this.joyKnob.style.transform = 'translate(0,0)';
    this.input.moveX = 0;
    this.input.moveY = 0;
  }

  /** Show/hide the co-op-only buttons (shop + ready). */
  setCoopMode(enabled: boolean): void {
    this.shopBtn.classList.toggle('hidden', !enabled);
    this.readyBtn.classList.toggle('hidden', !enabled);
  }

  /** Update the ready/skip button label, e.g. "✅3/5". */
  setReadyLabel(text: string): void {
    this.readyBtn.textContent = text;
  }

  setVisible(v: boolean): void {
    if (v === this.visible) return;
    this.visible = v;
    this.root.classList.toggle('hidden', !v);
    if (!v) {
      // clear any held state so movement/jump don't stick when controls hide
      this.touches.clear();
      this.resetJoy();
      this.input.setVirtualKey('Space', false);
      this.jumpBtn.classList.remove('pressed');
    }
  }
}
