export interface PauseMenuCallbacks {
  onResume: () => void;
  onSettings: () => void;
  onSkins: () => void;
  onQuit: () => void;
}

/** In-game pause menu (Esc). */
export class PauseMenu {
  private readonly root: HTMLDivElement;

  constructor(parent: HTMLElement, cb: PauseMenuCallbacks) {
    this.root = document.createElement('div');
    this.root.id = 'pausemenu';
    this.root.className = 'screen hidden';

    const title = document.createElement('h2');
    title.className = 'menu-title small';
    title.textContent = 'Paused';

    const menu = document.createElement('div');
    menu.className = 'menu-buttons';
    menu.append(
      btn('Resume', cb.onResume),
      btn('Settings', cb.onSettings),
      btn('Skins', cb.onSkins),
      btn('Back to Title', cb.onQuit),
    );

    this.root.append(title, menu);
    parent.appendChild(this.root);
  }

  show(): void {
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}

function btn(label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'menu-btn';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}
