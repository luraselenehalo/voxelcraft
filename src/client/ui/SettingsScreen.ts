import type { Settings } from '../core/Settings';

/** Settings panel — sliders/toggles that apply live and persist. */
export class SettingsScreen {
  private readonly root: HTMLDivElement;

  constructor(
    parent: HTMLElement,
    private readonly settings: Settings,
    private readonly onChange: (partial: Partial<Settings>) => void,
    onBack: () => void,
  ) {
    this.root = document.createElement('div');
    this.root.id = 'settings';
    this.root.className = 'screen hidden';

    const win = document.createElement('div');
    win.className = 'panel';
    const title = document.createElement('h2');
    title.className = 'menu-title small';
    title.textContent = 'Settings';
    win.appendChild(title);

    win.appendChild(this.gamemodeChoice());
    win.appendChild(this.hint('Survival: blocks take time to mine and are consumed when placed. Creative: build freely and fly.'));
    win.appendChild(this.graphicsChoice());
    win.appendChild(this.hint('Fast caps render distance & resolution and uses flat lighting (no shadows).'));
    win.appendChild(this.slider('Render Distance', 'renderDistance', 2, 16, 1, (v) => `${v} chunks`));
    win.appendChild(this.slider('Resolution', 'resolution', 0.5, 2, 0.05, (v) => `${Math.round(v * 100)}%`));
    win.appendChild(this.toggle('Auto Performance', 'autoPerformance'));
    win.appendChild(this.hint('Treats the Resolution slider as a maximum and lowers it automatically to keep the frame rate smooth.'));
    win.appendChild(this.slider('Field of View', 'fov', 50, 110, 1, (v) => `${v}°`));
    win.appendChild(this.slider('Mouse Sensitivity', 'mouseSensitivity', 0.2, 3, 0.05, (v) => `${v.toFixed(2)}×`));
    win.appendChild(this.slider('Volume', 'volume', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`));
    win.appendChild(this.slider('Day Length', 'dayLengthSeconds', 30, 1200, 10, (v) => `${v}s`));
    win.appendChild(this.toggle('Invert Y', 'invertY'));

    const back = document.createElement('button');
    back.className = 'menu-btn';
    back.textContent = 'Done';
    back.addEventListener('click', onBack);
    win.appendChild(back);

    this.root.appendChild(win);
    parent.appendChild(this.root);
  }

  private slider(
    label: string,
    key: keyof Settings,
    min: number,
    max: number,
    step: number,
    fmt: (v: number) => string,
  ): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'setting-row';
    const name = document.createElement('label');
    name.textContent = label;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(this.settings[key] as number);
    const val = document.createElement('span');
    val.className = 'setting-val';
    val.textContent = fmt(this.settings[key] as number);
    input.addEventListener('input', () => {
      const v = Number(input.value);
      val.textContent = fmt(v);
      this.onChange({ [key]: v } as Partial<Settings>);
    });
    row.append(name, input, val);
    return row;
  }

  /** Segmented Fancy / Fast graphics selector. */
  /** Grey the gamemode control out while a co-op session owns the rules. */
  setModeLocked(locked: boolean): void {
    this.modeSeg?.classList.toggle('disabled', locked);
    this.modeLocked = locked;
  }

  private modeSeg: HTMLDivElement | null = null;
  private modeLocked = false;

  private gamemodeChoice(): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'setting-row';
    const name = document.createElement('label');
    name.textContent = 'Game Mode';
    const seg = document.createElement('div');
    seg.className = 'setting-seg';
    this.modeSeg = seg;

    const mk = (label: string, mode: Settings['gamemode']): HTMLButtonElement => {
      const b = document.createElement('button');
      b.className = 'seg-btn';
      b.textContent = label;
      b.classList.toggle('active', this.settings.gamemode === mode);
      b.addEventListener('click', () => {
        if (this.modeLocked || this.settings.gamemode === mode) return;
        this.settings.gamemode = mode;
        creativeBtn.classList.toggle('active', mode === 'creative');
        survivalBtn.classList.toggle('active', mode === 'survival');
        this.onChange({ gamemode: mode });
      });
      return b;
    };
    const creativeBtn = mk('Creative', 'creative');
    const survivalBtn = mk('Survival', 'survival');
    seg.append(creativeBtn, survivalBtn);
    row.append(name, seg);
    return row;
  }

  private graphicsChoice(): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'setting-row';
    const name = document.createElement('label');
    name.textContent = 'Graphics';
    const seg = document.createElement('div');
    seg.className = 'setting-seg';

    const mk = (label: string, fancy: boolean): HTMLButtonElement => {
      const b = document.createElement('button');
      b.className = 'seg-btn';
      b.textContent = label;
      b.classList.toggle('active', this.settings.fancy === fancy);
      b.addEventListener('click', () => {
        if (this.settings.fancy === fancy) return;
        this.settings.fancy = fancy;
        fancyBtn.classList.toggle('active', fancy);
        fastBtn.classList.toggle('active', !fancy);
        this.onChange({ fancy });
      });
      return b;
    };
    const fancyBtn = mk('Fancy', true);
    const fastBtn = mk('Fast', false);
    seg.append(fancyBtn, fastBtn);
    row.append(name, seg);
    return row;
  }

  private hint(text: string): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'setting-row';
    const p = document.createElement('div');
    p.className = 'setting-hint';
    p.textContent = text;
    row.appendChild(p);
    return row;
  }

  private toggle(label: string, key: keyof Settings): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'setting-row';
    const name = document.createElement('label');
    name.textContent = label;
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = Boolean(this.settings[key]);
    input.addEventListener('change', () => {
      this.onChange({ [key]: input.checked } as Partial<Settings>);
    });
    row.append(name, input);
    return row;
  }

  show(): void {
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}
