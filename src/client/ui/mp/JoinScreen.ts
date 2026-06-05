// Student join screen (M1): enter the 4-digit room code, a name, pick a skin.
import { SKINS } from '../../player/Skins';

export interface JoinCallbacks {
  onJoin: (code: string, name: string, skin: string) => void;
  onBack: () => void;
}

export class JoinScreen {
  private readonly root: HTMLDivElement;
  private readonly codeInput: HTMLInputElement;
  private readonly nameInput: HTMLInputElement;
  private readonly error: HTMLDivElement;
  private skinId = SKINS[0]!.id;

  constructor(parent: HTMLElement, cb: JoinCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'screen mp-screen hidden';

    const panel = document.createElement('div');
    panel.className = 'panel';

    const title = document.createElement('h2');
    title.className = 'menu-title small';
    title.textContent = 'Join Game';
    panel.appendChild(title);

    this.codeInput = field(panel, 'Room Code', { inputMode: 'numeric', maxLength: 4, placeholder: '0000' });
    this.nameInput = field(panel, 'Your Name', { maxLength: 16, placeholder: 'e.g. Som' });

    const skinLabel = document.createElement('label');
    skinLabel.className = 'mp-label';
    skinLabel.textContent = 'Skin';
    panel.appendChild(skinLabel);
    const skinRow = document.createElement('div');
    skinRow.className = 'mp-skins';
    const chips: HTMLButtonElement[] = [];
    for (const s of SKINS) {
      const chip = document.createElement('button');
      chip.className = 'mp-skin';
      chip.style.background = `#${s.shirt.toString(16).padStart(6, '0')}`;
      chip.title = s.name;
      if (s.id === this.skinId) chip.classList.add('sel');
      chip.addEventListener('click', () => {
        this.skinId = s.id;
        chips.forEach((c) => c.classList.remove('sel'));
        chip.classList.add('sel');
      });
      chips.push(chip);
      skinRow.appendChild(chip);
    }
    panel.appendChild(skinRow);

    this.error = document.createElement('div');
    this.error.className = 'mp-error';
    panel.appendChild(this.error);

    const join = document.createElement('button');
    join.className = 'menu-btn';
    join.textContent = 'Join';
    join.addEventListener('click', () => this.submit(cb));
    panel.appendChild(join);

    const back = document.createElement('button');
    back.className = 'menu-btn';
    back.textContent = 'Back';
    back.addEventListener('click', cb.onBack);
    panel.appendChild(back);

    [this.codeInput, this.nameInput].forEach((el) =>
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') this.submit(cb);
      }),
    );

    const fromUrl = new URLSearchParams(location.search).get('code');
    if (fromUrl) this.codeInput.value = fromUrl.replace(/\D/g, '').slice(0, 4);

    this.root.appendChild(panel);
    parent.appendChild(this.root);
  }

  private submit(cb: JoinCallbacks): void {
    const code = this.codeInput.value.replace(/\D/g, '').slice(0, 4);
    const name = this.nameInput.value.trim();
    if (code.length !== 4) {
      this.showError('Enter the 4-digit room code.');
      return;
    }
    if (!name) {
      this.showError('Enter your name.');
      return;
    }
    this.showError('');
    cb.onJoin(code, name, this.skinId);
  }

  showError(text: string): void {
    this.error.textContent = text;
  }

  focus(): void {
    (this.codeInput.value ? this.nameInput : this.codeInput).focus();
  }

  show(): void {
    this.root.classList.remove('hidden');
    this.focus();
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}

function field(
  parent: HTMLElement,
  label: string,
  opts: { inputMode?: string; maxLength?: number; placeholder?: string },
): HTMLInputElement {
  const wrap = document.createElement('div');
  wrap.className = 'mp-field';
  const lab = document.createElement('label');
  lab.className = 'mp-label';
  lab.textContent = label;
  const input = document.createElement('input');
  input.type = 'text';
  if (opts.inputMode) input.inputMode = opts.inputMode;
  if (opts.maxLength) input.maxLength = opts.maxLength;
  if (opts.placeholder) input.placeholder = opts.placeholder;
  wrap.append(lab, input);
  parent.appendChild(wrap);
  return input;
}
