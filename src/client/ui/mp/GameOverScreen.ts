// Co-op end screen (M4): victory (all waves cleared) or defeat (base destroyed).
// Shown over the game; a button returns to the title.

import type { GameOverStats } from '../../../shared/protocol';
import { MAX_WAVE } from '../../../shared/gameRules';

export class GameOverScreen {
  private readonly root: HTMLDivElement;
  private readonly title: HTMLDivElement;
  private readonly sub: HTMLDivElement;
  private readonly stats: HTMLDivElement;
  private onClose: (() => void) | null = null;
  open = false;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'mp-gameover hidden';
    const card = document.createElement('div');
    card.className = 'mp-go-card';
    this.title = document.createElement('div');
    this.title.className = 'mp-go-title';
    this.sub = document.createElement('div');
    this.sub.className = 'mp-go-sub';
    this.stats = document.createElement('div');
    this.stats.className = 'mp-go-stats';
    const btn = document.createElement('button');
    btn.className = 'menu-btn big';
    btn.textContent = 'Back to Menu';
    btn.addEventListener('click', () => {
      this.hide();
      this.onClose?.();
    });
    card.append(this.title, this.sub, this.stats, btn);
    this.root.appendChild(card);
    parent.appendChild(this.root);
  }

  show(stats: GameOverStats, onClose: () => void): void {
    this.onClose = onClose;
    this.open = true;
    if (stats.victory) {
      this.title.textContent = '🏆 Victory!';
      this.title.dataset.win = '1';
      this.sub.textContent = `You survived all ${MAX_WAVE} waves and saved the base.`;
    } else {
      this.title.textContent = '💀 Base Destroyed';
      this.title.dataset.win = '0';
      this.sub.textContent = `The base fell on wave ${Math.min(stats.wave, MAX_WAVE)}. Better luck next time!`;
    }
    this.stats.textContent = stats.statsFile
      ? `📊 Teacher: results saved on the host to ${stats.statsFile}`
      : '';
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.open = false;
    this.root.classList.add('hidden');
  }
}
