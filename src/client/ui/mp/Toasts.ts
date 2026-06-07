// Bottom-right pickup notifications ("+1 🧪 Potion, +8 🧱 Blocks"). Toasts stack
// upward and auto-fade after ~3s. When the question accept-prompt/panel (section C) is
// visible they lift up above it so they never overlap. Plain DOM, mobile-safe.

export class Toasts {
  private readonly root: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'mp-toasts';
    parent.appendChild(this.root);
  }

  /** Show a toast. Newest appears at the bottom; older ones sit above (column-reverse). */
  push(text: string): void {
    const t = document.createElement('div');
    t.className = 'mp-toast';
    t.textContent = text;
    this.root.appendChild(t);
    // fade out then remove (the CSS transition handles the visual)
    window.setTimeout(() => t.classList.add('out'), 2600);
    window.setTimeout(() => t.remove(), 3100);
    // cap the stack so a flurry can't grow without bound
    while (this.root.childElementCount > 6) this.root.firstElementChild!.remove();
  }

  /** Raise the stack above the question prompt/panel when it's visible. */
  setLifted(lifted: boolean): void {
    this.root.classList.toggle('lifted', lifted);
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
    if (!v) this.root.replaceChildren();
  }
}
