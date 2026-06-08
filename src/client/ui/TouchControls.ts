// On-screen touch controls for phones/tablets. Layout: a FLOATING virtual joystick that
// appears wherever the thumb first presses in the left movement zone (recenters there;
// rim-push = sprint), a right-side look-drag zone, and big right-hand action buttons
// (attack / place / jump) plus context buttons (quick-use, host, shop…). Attack & place
// HOLD-TO-REPEAT. Light haptics + press feedback on every button. Feeds the shared Input
// (analog move, injected look, virtual keys) so the Controller is unchanged.

import type { Input } from '../core/Input';

export interface TouchCallbacks {
  onAttack: () => void;
  onPlace: () => void;
  onPause: () => void;
  onShop?: () => void; // co-op survival: open the shop (prep phase)
  onReady?: () => void; // co-op survival: toggle the skip/ready vote
  onPotion?: () => void; // co-op survival: drink a potion (Q)
  onRepair?: () => void; // co-op survival: use a base repair kit (R)
  onHostPanel?: () => void; // host: open/close the control panel (H)
  onFlyToggle?: () => void; // host: toggle creative flight (F)
  onInventory?: () => void; // host: open/close the creative inventory (E)
}

const MOVE_ZONE_FRAC = 0.44; // left this fraction of the screen = the floating-joystick zone
const JOY_RADIUS = 44; // px the knob travels from the (floating) centre (= baseR 70 − knobR 26, so it stays inside the ring)
const DEAD_ZONE = 0.2; // ignore tiny pushes
const LOOK_SCALE = 2.2; // finger-drag px → look px (touch drags are slower than a mouse)
const SPRINT_RIM = 0.92; // push the stick this close to the rim to sprint
const ATTACK_REPEAT = 0.22; // s between auto-repeats while the attack button is held
const PLACE_REPEAT = 0.2; // s between auto-repeats while the place button is held

/** Light haptic tap where supported (Android Chrome); silently ignored elsewhere (e.g. iOS). */
function haptic(ms = 8): void {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* unsupported */
  }
}

interface ActiveTouch {
  role: 'joy' | 'look';
  lastX: number;
  lastY: number;
}

export class TouchControls {
  private readonly root: HTMLDivElement;
  private readonly joyBase: HTMLDivElement;
  private readonly joyKnob: HTMLDivElement;
  private readonly attackBtn: HTMLButtonElement;
  private readonly placeBtn: HTMLButtonElement;
  private readonly jumpBtn: HTMLButtonElement;
  private readonly shopBtn: HTMLButtonElement;
  private readonly readyBtn: HTMLButtonElement;
  private readonly potionBtn: HTMLButtonElement;
  private readonly repairBtn: HTMLButtonElement;
  private readonly hostBtn: HTMLButtonElement;
  private readonly flyBtn: HTMLButtonElement;
  private readonly invBtn: HTMLButtonElement;
  private readonly downBtn: HTMLButtonElement;

  private readonly touches = new Map<number, ActiveTouch>();
  private joyId: number | null = null;
  private joyCx = 0;
  private joyCy = 0;
  private sprinting = false;
  private visible = false;
  // per-button active-touch ids — ref-count so a 2nd finger on the same button doesn't release
  // it when the FIRST finger lifts (cleared in setVisible(false) so nothing latches on hide)
  private readonly pressSets: Set<number>[] = [];
  // hold-to-repeat state for the two primary actions
  private attackHeld = false;
  private placeHeld = false;
  private attackTimer = 0;
  private placeTimer = 0;

  constructor(parent: HTMLElement, private readonly input: Input, private readonly cb: TouchCallbacks) {
    this.root = document.createElement('div');
    this.root.id = 'touch-controls';
    this.root.className = 'hidden';

    // two transparent halves: left summons the floating joystick, right is the look drag
    const moveZone = document.createElement('div');
    moveZone.className = 'tc-move';
    const lookZone = document.createElement('div');
    lookZone.className = 'tc-look';
    this.root.append(moveZone, lookZone);

    // floating joystick — hidden until a touch lands in the move zone, then centred on it
    this.joyBase = document.createElement('div');
    this.joyBase.className = 'tc-joy hidden';
    this.joyKnob = document.createElement('div');
    this.joyKnob.className = 'tc-knob';
    this.joyBase.appendChild(this.joyKnob);
    this.root.appendChild(this.joyBase);

    // primary actions HOLD-TO-REPEAT (don't make players tap repeatedly to mine/build)
    this.attackBtn = this.holdButton('tc-attack', '⚔', 'attack');
    this.placeBtn = this.holdButton('tc-place', '🧱', 'place');
    this.jumpBtn = this.virtualKeyButton('tc-jump', '⤴', 'Space'); // hold = jump

    const pauseBtn = this.tapButton('tc-pause', '⏸', () => this.cb.onPause());
    this.shopBtn = this.tapButton('tc-shop coop-only', '🛒', () => this.cb.onShop?.());
    this.readyBtn = this.tapButton('tc-ready coop-only', '✅', () => this.cb.onReady?.());
    this.potionBtn = this.tapButton('tc-potion survival-only', '🧪', () => this.cb.onPotion?.());
    this.repairBtn = this.tapButton('tc-repair survival-only', '🧰', () => this.cb.onRepair?.());
    this.hostBtn = this.tapButton('tc-host host-only', '🛠', () => this.cb.onHostPanel?.());
    this.flyBtn = this.tapButton('tc-fly host-only', '🪽', () => this.cb.onFlyToggle?.());
    this.invBtn = this.tapButton('tc-inv host-only', '🎒', () => this.cb.onInventory?.());
    this.downBtn = this.virtualKeyButton('tc-down host-only', '▼', 'ShiftLeft'); // hold = fly down

    this.root.append(
      this.attackBtn, this.placeBtn, this.jumpBtn, pauseBtn,
      this.shopBtn, this.readyBtn, this.potionBtn, this.repairBtn,
      this.hostBtn, this.flyBtn, this.invBtn, this.downBtn,
    );
    parent.appendChild(this.root);
    this.setCoopMode(false);
    this.setSurvival(false);
    this.setHost(false);
    this.setCreative(false);

    // root-level handlers drive the joystick + look (buttons stop their own events)
    this.root.addEventListener('touchstart', this.onStart, { passive: false });
    this.root.addEventListener('touchmove', this.onMove, { passive: false });
    this.root.addEventListener('touchend', this.onEnd, { passive: false });
    this.root.addEventListener('touchcancel', this.onEnd, { passive: false });
  }

  // ── button factories ──────────────────────────────────────────────────────────────
  private makeBtn(cls: string, label: string): HTMLButtonElement {
    const b = document.createElement('button');
    b.className = `tc-btn ${cls}`;
    b.textContent = label;
    return b;
  }

  /** A one-shot tap button (fires once per press). */
  private tapButton(cls: string, label: string, onTap: () => void): HTMLButtonElement {
    const b = this.makeBtn(cls, label);
    b.addEventListener('touchstart', (e) => {
      e.preventDefault();
      e.stopPropagation(); // don't let the root treat this as a joystick/look touch
      b.classList.add('pressed');
      haptic();
      onTap();
    });
    const up = (e: Event): void => {
      e.preventDefault();
      b.classList.remove('pressed');
    };
    b.addEventListener('touchend', up);
    b.addEventListener('touchcancel', up);
    return b;
  }

  /** A primary action that fires immediately AND keeps repeating while held (see tick). */
  private holdButton(cls: string, label: string, which: 'attack' | 'place'): HTMLButtonElement {
    const b = this.makeBtn(cls, label);
    const ids = new Set<number>();
    this.pressSets.push(ids);
    b.addEventListener('touchstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const first = ids.size === 0;
      for (const t of Array.from(e.changedTouches)) ids.add(t.identifier);
      b.classList.add('pressed');
      if (first) {
        haptic();
        if (which === 'attack') {
          this.attackHeld = true;
          this.attackTimer = ATTACK_REPEAT;
          this.cb.onAttack();
        } else {
          this.placeHeld = true;
          this.placeTimer = PLACE_REPEAT;
          this.cb.onPlace();
        }
      }
    });
    const up = (e: TouchEvent): void => {
      e.preventDefault();
      for (const t of Array.from(e.changedTouches)) ids.delete(t.identifier);
      if (ids.size === 0) {
        // only release once the LAST finger lifts off this button
        b.classList.remove('pressed');
        if (which === 'attack') this.attackHeld = false;
        else this.placeHeld = false;
      }
    };
    b.addEventListener('touchend', up);
    b.addEventListener('touchcancel', up);
    return b;
  }

  /** A button that holds a virtual key down while pressed (jump = Space, descend = ShiftLeft). */
  private virtualKeyButton(cls: string, label: string, code: string): HTMLButtonElement {
    const b = this.makeBtn(cls, label);
    const ids = new Set<number>();
    this.pressSets.push(ids);
    b.addEventListener('touchstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const first = ids.size === 0;
      for (const t of Array.from(e.changedTouches)) ids.add(t.identifier);
      b.classList.add('pressed');
      if (first) {
        haptic();
        this.input.setVirtualKey(code, true);
      }
    });
    const up = (e: TouchEvent): void => {
      e.preventDefault();
      for (const t of Array.from(e.changedTouches)) ids.delete(t.identifier);
      if (ids.size === 0) {
        b.classList.remove('pressed');
        this.input.setVirtualKey(code, false);
      }
    };
    b.addEventListener('touchend', up);
    b.addEventListener('touchcancel', up);
    return b;
  }

  /** Auto-repeat the held primary actions. Called each frame while the controls are shown. */
  tick(dt: number): void {
    if (this.attackHeld) {
      this.attackTimer -= dt;
      if (this.attackTimer <= 0) {
        this.attackTimer = ATTACK_REPEAT;
        this.cb.onAttack();
      }
    }
    if (this.placeHeld) {
      this.placeTimer -= dt;
      if (this.placeTimer <= 0) {
        this.placeTimer = PLACE_REPEAT;
        this.cb.onPlace();
      }
    }
  }

  // ── touch routing: left = floating joystick, right = look drag ──────────────────────
  private onStart = (e: TouchEvent): void => {
    e.preventDefault();
    const split = window.innerWidth * MOVE_ZONE_FRAC;
    for (const t of Array.from(e.changedTouches)) {
      if (this.joyId === null && t.clientX < split) {
        // summon the floating joystick, centred on the press point
        this.joyId = t.identifier;
        this.joyCx = t.clientX;
        this.joyCy = t.clientY;
        this.joyBase.style.left = `${t.clientX}px`;
        this.joyBase.style.top = `${t.clientY}px`;
        this.joyBase.classList.remove('hidden');
        this.touches.set(t.identifier, { role: 'joy', lastX: t.clientX, lastY: t.clientY });
        this.updateJoy(t.clientX, t.clientY);
      } else if (t.clientX >= split) {
        // right zone = look drag (a 2nd finger landing in the LEFT move zone is ignored so it
        // can't pan the camera from the movement side)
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
      if (at.role === 'joy' && t.identifier === this.joyId) this.resetJoy();
    }
  };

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
    this.setSprint(Math.hypot(nx, ny) > SPRINT_RIM);
  }

  private setSprint(on: boolean): void {
    if (on === this.sprinting) return;
    this.sprinting = on;
    this.input.setVirtualKey('ControlLeft', on);
  }

  private resetJoy(): void {
    this.joyId = null;
    this.joyKnob.style.transform = 'translate(0,0)';
    this.joyBase.classList.add('hidden');
    this.input.moveX = 0;
    this.input.moveY = 0;
    this.setSprint(false);
  }

  // ── visibility groups (unchanged API) ──────────────────────────────────────────────
  /** Show/hide the prep-phase survival buttons (shop + ready/skip vote). */
  setCoopMode(enabled: boolean): void {
    this.shopBtn.classList.toggle('hidden', !enabled);
    this.readyBtn.classList.toggle('hidden', !enabled);
  }

  /** Show/hide the survival quick-use buttons (potion + repair) — shown the whole match. */
  setSurvival(enabled: boolean): void {
    this.potionBtn.classList.toggle('hidden', !enabled);
    this.repairBtn.classList.toggle('hidden', !enabled);
  }

  /** Show/hide the host control-panel button (co-op host only). */
  setHost(enabled: boolean): void {
    this.hostBtn.classList.toggle('hidden', !enabled);
  }

  /** Show/hide the creative buttons (fly + inventory + descend) — host OR single-player. */
  setCreative(enabled: boolean): void {
    for (const b of [this.flyBtn, this.invBtn, this.downBtn]) b.classList.toggle('hidden', !enabled);
  }

  /** Live counts on the quick-use buttons; dim when empty. */
  setCounts(potions: number, repairKits: number): void {
    this.potionBtn.textContent = `🧪${potions}`;
    this.repairBtn.textContent = `🧰${repairKits}`;
    this.potionBtn.classList.toggle('empty', potions <= 0);
    this.repairBtn.classList.toggle('empty', repairKits <= 0);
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
      // clear ALL held state so movement/jump/sprint/descend/auto-repeat don't stick when hidden
      this.touches.clear();
      this.resetJoy();
      this.attackHeld = false;
      this.placeHeld = false;
      for (const s of this.pressSets) s.clear(); // drop tracked fingers (no touchend fires when hidden)
      this.input.setVirtualKey('Space', false);
      this.input.setVirtualKey('ShiftLeft', false);
      for (const b of [this.attackBtn, this.placeBtn, this.jumpBtn, this.downBtn]) b.classList.remove('pressed');
    }
  }
}
