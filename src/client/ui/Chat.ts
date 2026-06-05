const MAX_MESSAGES = 80;
const VISIBLE_WHEN_CLOSED = 8;

export interface ChatCallbacks {
  onSubmit: (text: string) => void;
  onClose: () => void;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
}

/** Minecraft-style chat: a scrolling message log + an input bar (T / Enter to open). */
export class Chat {
  private readonly root: HTMLDivElement;
  private readonly logEl: HTMLDivElement;
  private readonly inputEl: HTMLInputElement;
  private readonly messages: string[] = [];
  private open = false;

  constructor(parent: HTMLElement, private readonly cb: ChatCallbacks) {
    this.root = document.createElement('div');
    this.root.id = 'chat';

    this.logEl = document.createElement('div');
    this.logEl.id = 'chat-log';
    this.root.appendChild(this.logEl);

    this.inputEl = document.createElement('input');
    this.inputEl.id = 'chat-input';
    this.inputEl.type = 'text';
    this.inputEl.maxLength = 200;
    this.inputEl.autocomplete = 'off';
    this.inputEl.spellcheck = false;
    this.inputEl.style.display = 'none';
    this.inputEl.addEventListener('keydown', (e) => this.onInputKey(e));
    this.root.appendChild(this.inputEl);

    parent.appendChild(this.root);
    this.render();
  }

  get isOpen(): boolean {
    return this.open;
  }

  addMessage(text: string): void {
    this.messages.push(text);
    if (this.messages.length > MAX_MESSAGES) this.messages.shift();
    this.render();
  }

  clear(): void {
    this.messages.length = 0;
    this.render();
  }

  openChat(): void {
    this.open = true;
    this.inputEl.style.display = 'block';
    this.root.classList.add('open');
    this.render();
    // focus next tick so the opening key (T/Enter) isn't typed into the field
    setTimeout(() => {
      this.inputEl.value = '';
      this.inputEl.focus();
    }, 0);
  }

  closeChat(): void {
    if (!this.open) return;
    this.open = false;
    this.inputEl.style.display = 'none';
    this.inputEl.value = '';
    this.inputEl.blur();
    this.root.classList.remove('open');
    this.render();
    this.cb.onClose();
  }

  private onInputKey(e: KeyboardEvent): void {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      const text = this.inputEl.value.trim();
      this.closeChat();
      if (text) this.cb.onSubmit(text);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      this.closeChat();
    }
  }

  private render(): void {
    const shown = this.open ? this.messages.slice(-MAX_MESSAGES) : this.messages.slice(-VISIBLE_WHEN_CLOSED);
    this.logEl.innerHTML = shown.map((m) => `<div class="chat-line">${escapeHtml(m)}</div>`).join('');
    this.logEl.classList.toggle('faded', !this.open);
    this.logEl.scrollTop = this.logEl.scrollHeight;
  }
}
