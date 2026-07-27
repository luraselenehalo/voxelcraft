// "You Died!" — the single-player survival death overlay.
// Modelled on ui/mp/GameOverScreen.ts: a full-screen panel that owns the cursor until the
// player chooses, so the world keeps rendering behind it.

export interface DeathScreenCallbacks {
  onRespawn: () => void;
  onQuit: () => void;
}

export class DeathScreen {
  private readonly root: HTMLDivElement;
  private readonly detail: HTMLDivElement;

  constructor(parent: HTMLElement, cb: DeathScreenCallbacks) {
    this.root = document.createElement('div');
    this.root.id = 'death-screen';
    this.root.className = 'screen hidden';

    const title = document.createElement('h2');
    title.className = 'menu-title';
    title.id = 'death-title';
    title.textContent = 'You Died!';

    this.detail = document.createElement('div');
    this.detail.className = 'menu-sub';

    const buttons = document.createElement('div');
    buttons.className = 'menu-buttons';
    const respawn = document.createElement('button');
    respawn.className = 'menu-btn';
    respawn.textContent = 'Respawn';
    respawn.addEventListener('click', cb.onRespawn);
    const quit = document.createElement('button');
    quit.className = 'menu-btn small';
    quit.textContent = 'Title Screen';
    quit.addEventListener('click', cb.onQuit);
    buttons.append(respawn, quit);

    this.root.append(title, this.detail, buttons);
    parent.appendChild(this.root);
  }

  show(cause: string): void {
    this.detail.textContent = cause;
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }
}
