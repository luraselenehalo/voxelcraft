// Co-op HUD (M3): the base health bar (top-centre, everyone sees it) and the
// local player's HP bar (bottom-centre). Plain DOM overlay, updated each frame.

export class BaseHPBar {
  private readonly root: HTMLDivElement;
  private readonly baseFill: HTMLDivElement;
  private readonly baseText: HTMLSpanElement;
  private readonly hpFill: HTMLDivElement;
  private readonly hpText: HTMLSpanElement;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'mp-hud';
    this.root.className = 'hidden';

    // base bar (top)
    const base = document.createElement('div');
    base.className = 'mp-basebar';
    const baseLabel = document.createElement('div');
    baseLabel.className = 'mp-bar-label';
    this.baseText = document.createElement('span');
    baseLabel.append(document.createTextNode('BASE  '), this.baseText);
    const baseTrack = document.createElement('div');
    baseTrack.className = 'mp-bar-track';
    this.baseFill = document.createElement('div');
    this.baseFill.className = 'mp-bar-fill base';
    baseTrack.appendChild(this.baseFill);
    base.append(baseLabel, baseTrack);

    // player hp (bottom, above hotbar)
    const hp = document.createElement('div');
    hp.className = 'mp-hpbar';
    const hpLabel = document.createElement('div');
    hpLabel.className = 'mp-bar-label';
    this.hpText = document.createElement('span');
    hpLabel.append(document.createTextNode('HP  '), this.hpText);
    const hpTrack = document.createElement('div');
    hpTrack.className = 'mp-bar-track';
    this.hpFill = document.createElement('div');
    this.hpFill.className = 'mp-bar-fill hp';
    hpTrack.appendChild(this.hpFill);
    hp.append(hpLabel, hpTrack);

    this.root.append(base, hp);
    parent.appendChild(this.root);
  }

  setBase(hp: number, max: number): void {
    const f = Math.max(0, Math.min(1, max > 0 ? hp / max : 0));
    this.baseFill.style.width = `${f * 100}%`;
    this.baseFill.style.background = f > 0.5 ? '#5fa84a' : f > 0.25 ? '#d9a227' : '#c14a3a';
    this.baseText.textContent = `${Math.ceil(hp)} / ${max}`;
  }

  setPlayer(hp: number, max: number): void {
    const f = Math.max(0, Math.min(1, max > 0 ? hp / max : 0));
    this.hpFill.style.width = `${f * 100}%`;
    this.hpFill.style.background = f > 0.5 ? '#d14b4b' : f > 0.25 ? '#d9a227' : '#7a2a2a';
    this.hpText.textContent = `${Math.ceil(hp)}`;
  }

  /** Pulse the base bar red (zombies are damaging the base). */
  flash(): void {
    this.baseFill.classList.remove('mp-flash');
    void this.baseFill.offsetWidth; // restart the CSS animation
    this.baseFill.classList.add('mp-flash');
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }
}
