/**
 * Keyboard + mouse + pointer-lock. Continuous state (held keys, accumulated
 * mouse delta) is polled by the player each frame; discrete events (clicks,
 * wheel, key presses) are delivered via callbacks.
 */
export class Input {
  private readonly down = new Set<string>();
  /** mouse buttons currently held — hold-to-break/place polls this every frame */
  private readonly buttons = new Set<number>();
  locked = false;
  /** touch device: on-screen controls drive movement/look instead of pointer lock */
  touch = false;
  /** analog movement from a virtual joystick (-1..1): moveY forward+, moveX strafe-right+ */
  moveX = 0;
  moveY = 0;
  /** when a text field (chat) has focus, ignore all gameplay key handling */
  private captureText = false;
  private dx = 0;
  private dy = 0;
  private lockRetry = 0; // pending re-lock retry timer (browser blocks re-lock ~1.25s after Esc)

  onPointerDown: ((button: number) => void) | null = null;
  onPointerUp: ((button: number) => void) | null = null;
  onWheel: ((dir: number) => void) | null = null;
  onKeyDown: ((code: string) => void) | null = null;
  onLockChange: ((locked: boolean) => void) | null = null;
  /** Optional veto for the deferred re-lock retry: if it returns false (e.g. a UI opened
   *  in the 1.3s window), the retry won't grab the cursor back behind the open UI's back. */
  shouldLock: (() => boolean) | null = null;

  constructor(private readonly element: HTMLElement) {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    element.addEventListener('mousedown', this.handleMouseDown);
    // mouseup on WINDOW, not the element: releasing the button outside the canvas (or
    // after pointer lock drops) must still register, or mining latches on forever
    window.addEventListener('mouseup', this.handleMouseUp);
    element.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('wheel', this.handleWheel, { passive: false });
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
  }

  isDown(code: string): boolean {
    return this.down.has(code);
  }

  /** Is a mouse button held right now? (0 = attack/break, 2 = use/place) */
  isMouseDown(button: number): boolean {
    return this.buttons.has(button);
  }

  /** Force-release every held button — used when a UI takes over mid-drag. */
  releaseButtons(): void {
    for (const b of [...this.buttons]) {
      this.buttons.delete(b);
      this.onPointerUp?.(b);
    }
  }

  /** Returns the accumulated mouse movement since last call and resets it. */
  consumeMouse(): { dx: number; dy: number } {
    const out = { dx: this.dx, dy: this.dy };
    this.dx = 0;
    this.dy = 0;
    return out;
  }

  requestLock(): void {
    if (this.touch) return; // touch devices don't use pointer lock — on-screen controls instead
    this.tryLock();
    // After Esc the browser blocks re-lock for ~1.25s; a quick "Resume" click then fails
    // silently. The click's transient activation lasts ~5s, so retry once past the cooldown.
    if (this.lockRetry) clearTimeout(this.lockRetry);
    this.lockRetry = window.setTimeout(() => {
      // veto the retry if a UI has since taken the cursor (shouldLock) — otherwise this
      // fires blind and re-locks behind an open shop/question/panel.
      if (!this.touch && !this.locked && document.hasFocus() && (this.shouldLock ? this.shouldLock() : true)) {
        this.tryLock();
      }
    }, 1300);
  }

  private tryLock(): void {
    try {
      // requestPointerLock returns a Promise in modern browsers — swallow its rejection
      // (e.g. the unlock cooldown) so it doesn't surface as an unhandled rejection.
      const p = this.element.requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      /* older browsers throw synchronously; the retry below covers it */
    }
  }

  /** Inject look movement (used by touch drag); consumed alongside mouse delta. */
  addLook(dx: number, dy: number): void {
    this.dx += dx;
    this.dy += dy;
  }

  /** Press/release a key programmatically (used by on-screen buttons, e.g. jump). */
  setVirtualKey(code: string, down: boolean): void {
    if (down) this.down.add(code);
    else this.down.delete(code);
  }

  /** Route keys to a focused text field (chat) instead of gameplay. */
  setTextCapture(on: boolean): void {
    this.captureText = on;
    if (on) this.down.clear(); // drop held movement keys so nothing latches
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.captureText) return; // chat owns the keyboard
    if (!this.down.has(e.code)) this.onKeyDown?.(e.code);
    this.down.add(e.code);
    // keep the browser from scrolling on space / arrows while playing
    if (this.locked && (e.code === 'Space' || e.code.startsWith('Arrow'))) e.preventDefault();
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.down.delete(e.code);
  };

  private handleBlur = (): void => {
    this.down.clear();
    this.releaseButtons(); // alt-tabbing away must not leave the player mining forever
  };

  private handleMouseDown = (e: MouseEvent): void => {
    if (!this.locked) return;
    this.buttons.add(e.button);
    this.onPointerDown?.(e.button);
  };

  private handleMouseUp = (e: MouseEvent): void => {
    // deliberately NOT gated on `locked`: the button may have gone down while locked and
    // come up after the lock was lost, and that release still has to be seen
    if (!this.buttons.delete(e.button)) return;
    this.onPointerUp?.(e.button);
  };

  private handleContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  private handleMouseMove = (e: MouseEvent): void => {
    if (!this.locked) return;
    this.dx += e.movementX;
    this.dy += e.movementY;
  };

  private handleWheel = (e: WheelEvent): void => {
    if (!this.locked) return;
    e.preventDefault();
    this.onWheel?.(Math.sign(e.deltaY));
  };

  private handlePointerLockChange = (): void => {
    this.locked = document.pointerLockElement === this.element;
    if (!this.locked) {
      this.down.clear();
      this.releaseButtons();
    }
    this.onLockChange?.(this.locked);
  };

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.element.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    this.element.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('wheel', this.handleWheel);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
  }
}
