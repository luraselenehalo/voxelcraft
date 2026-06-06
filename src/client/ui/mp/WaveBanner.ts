// Top status banner for co-op survival (M4): shows the current phase — the build
// countdown, the live wave progress, or the quiz moment. Plain DOM, updated each
// frame from the latest snapshot. Sits just under the base HP bar.

import type { GamePhase } from '../../../shared/protocol';
import { MAX_WAVE } from '../../../shared/gameRules';

function clock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export class WaveBanner {
  private readonly root: HTMLDivElement;
  private readonly title: HTMLDivElement;
  private readonly sub: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'mp-wavebanner hidden';
    this.title = document.createElement('div');
    this.title.className = 'mp-wave-title';
    this.sub = document.createElement('div');
    this.sub.className = 'mp-wave-sub';
    this.root.append(this.title, this.sub);
    parent.appendChild(this.root);
  }

  update(
    phase: GamePhase,
    wave: number,
    phaseTimer: number,
    zombiesLeft: number,
    skipVotes = 0,
    skipNeeded = 0,
  ): void {
    if (phase === 'lobby' || phase === 'ended') {
      this.setVisible(false);
      return;
    }
    this.setVisible(true);
    let title = '';
    let sub = '';
    let mood = 'build';
    if (phase === 'build') {
      title = `Prep — Wave ${wave} / ${MAX_WAVE} next`;
      const skip = skipNeeded > 0 ? ` · Ready ${skipVotes}/${skipNeeded} (G)` : '';
      sub = `Shop (B) · build · ${clock(phaseTimer)}${skip}`;
      mood = 'build';
    } else if (phase === 'wave') {
      title = `Wave ${wave} / ${MAX_WAVE}`;
      sub = zombiesLeft > 0 ? `${zombiesLeft} zombie${zombiesLeft === 1 ? '' : 's'} left` : 'Clearing…';
      mood = 'wave';
    } else if (phase === 'question') {
      title = 'Pop Quiz!';
      sub = 'Answer correctly for an airdrop';
      mood = 'quiz';
    }
    this.title.textContent = title;
    this.sub.textContent = sub;
    this.root.dataset.mood = mood;
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }
}
