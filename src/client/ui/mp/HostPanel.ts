// Host (teacher) control panel for an in-progress co-op game (M6). Opened with H;
// lets the host pause/resume, skip the current phase, change difficulty, kick a
// player, or end the game. Sends intent only — the server decides.

import type { Difficulty, LobbyPlayer } from '../../../shared/protocol';

export interface HostPanelCallbacks {
  onPause: () => void;
  onSkip: () => void;
  onEnd: () => void;
  onKick: (playerId: string) => void;
  onDifficulty: (d: Difficulty) => void;
  onClose: () => void;
}

const DIFFS: Difficulty[] = ['easy', 'normal', 'hard'];

export class HostPanel {
  private readonly root: HTMLDivElement;
  private readonly pauseBtn: HTMLButtonElement;
  private readonly list: HTMLDivElement;
  private readonly diffBtns = new Map<Difficulty, HTMLButtonElement>();
  open = false;

  constructor(parent: HTMLElement, private readonly cb: HostPanelCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'mp-hostpanel hidden';

    const card = document.createElement('div');
    card.className = 'mp-hp-card';

    const title = document.createElement('div');
    title.className = 'mp-hp-title';
    title.textContent = 'Host Controls';
    card.appendChild(title);

    const row = document.createElement('div');
    row.className = 'mp-hp-row';
    this.pauseBtn = this.btn('Pause', () => this.cb.onPause());
    row.append(this.pauseBtn, this.btn('Skip phase', () => this.cb.onSkip()));
    card.appendChild(row);

    const diffLabel = document.createElement('div');
    diffLabel.className = 'mp-hp-label';
    diffLabel.textContent = 'Difficulty';
    card.appendChild(diffLabel);
    const diffRow = document.createElement('div');
    diffRow.className = 'mp-hp-row';
    for (const d of DIFFS) {
      const b = this.btn(d[0]!.toUpperCase() + d.slice(1), () => this.cb.onDifficulty(d));
      this.diffBtns.set(d, b);
      diffRow.appendChild(b);
    }
    card.appendChild(diffRow);

    const playersLabel = document.createElement('div');
    playersLabel.className = 'mp-hp-label';
    playersLabel.textContent = 'Players';
    card.appendChild(playersLabel);
    this.list = document.createElement('div');
    this.list.className = 'mp-hp-players';
    card.appendChild(this.list);

    const footer = document.createElement('div');
    footer.className = 'mp-hp-row';
    const endBtn = this.btn('End game', () => this.cb.onEnd());
    endBtn.classList.add('danger');
    const closeBtn = this.btn('Close (H)', () => this.cb.onClose());
    footer.append(endBtn, closeBtn);
    card.appendChild(footer);

    this.root.appendChild(card);
    parent.appendChild(this.root);
  }

  private btn(label: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.className = 'menu-btn small';
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }

  setPaused(paused: boolean): void {
    this.pauseBtn.textContent = paused ? 'Resume' : 'Pause';
    this.pauseBtn.classList.toggle('active', paused);
  }

  setDifficulty(d: Difficulty): void {
    for (const [k, b] of this.diffBtns) b.classList.toggle('active', k === d);
  }

  setPlayers(players: LobbyPlayer[], hostId: string): void {
    this.list.replaceChildren();
    const others = players.filter((p) => p.id !== hostId);
    if (others.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mp-hp-empty';
      empty.textContent = 'No students connected yet.';
      this.list.appendChild(empty);
      return;
    }
    for (const p of others) {
      const row = document.createElement('div');
      row.className = 'mp-hp-player';
      const name = document.createElement('span');
      name.textContent = p.name || p.id;
      const kick = this.btn('Kick', () => this.cb.onKick(p.id));
      kick.classList.add('danger', 'tiny');
      row.append(name, kick);
      this.list.appendChild(row);
    }
  }

  setVisible(v: boolean): void {
    this.open = v;
    this.root.classList.toggle('hidden', !v);
  }
}
