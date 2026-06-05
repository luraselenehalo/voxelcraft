/**
 * Keyboard + mouse + pointer-lock. Continuous state (held keys, accumulated
 * mouse delta) is polled by the player each frame; discrete events (clicks,
 * wheel, key presses) are delivered via callbacks.
 */
export class Input {
  private readonly down = new Set<string>();
  locked = false;
  /** when a text field (chat) has focus, ignore all gameplay key handling */
  private captureText = false;
  private dx = 0;
  private dy = 0;

  onPointerDown: ((button: number) => void) | null = null;
  onWheel: ((dir: number) => void) | null = null;
  onKeyDown: ((code: string) => void) | null = null;
  onLockChange: ((locked: boolean) => void) | null = null;

  constructor(private readonly element: HTMLElement) {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    element.addEventListener('mousedown', this.handleMouseDown);
    element.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('wheel', this.handleWheel, { passive: false });
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
  }

  isDown(code: string): boolean {
    return this.down.has(code);
  }

  /** Returns the accumulated mouse movement since last call and resets it. */
  consumeMouse(): { dx: number; dy: number } {
    const out = { dx: this.dx, dy: this.dy };
    this.dx = 0;
    this.dy = 0;
    return out;
  }

  requestLock(): void {
    this.element.requestPointerLock();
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
  };

  private handleMouseDown = (e: MouseEvent): void => {
    if (!this.locked) return;
    this.onPointerDown?.(e.button);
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
    if (!this.locked) this.down.clear();
    this.onLockChange?.(this.locked);
  };

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.element.removeEventListener('mousedown', this.handleMouseDown);
    this.element.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('wheel', this.handleWheel);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
  }
}
