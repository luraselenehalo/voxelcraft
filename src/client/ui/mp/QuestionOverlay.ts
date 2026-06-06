// Between-wave quiz overlay (M4). The called-on player sees four answer buttons
// and a countdown; everyone else watches who's answering. On resolution it reveals
// the correct choice and the reward, then auto-hides. Plain DOM.

import { REWARD_FRACTION, type RewardTier } from '../../../shared/gameRules';

export interface QuestionView {
  id: number;
  text: string;
  choices: string[];
  answerTime: number;
  targetName: string;
  bonus: boolean; // ghost solo question (repairs the base) vs the team quiz
}

export interface ResultView {
  correct: boolean;
  correctChoice: number;
  answeredBy: string | null;
  rewardTier: number;
  bonus: boolean;
}

const LABELS = ['1', '2', '3', '4']; // answer with number keys 1–4 (or click)

export class QuestionOverlay {
  private readonly root: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly who: HTMLDivElement;
  private readonly timerEl: HTMLDivElement;
  private readonly timerBar: HTMLDivElement;
  private readonly textEl: HTMLDivElement;
  private readonly grid: HTMLDivElement;
  private readonly result: HTMLDivElement;
  private readonly btns: HTMLButtonElement[] = [];

  private isTarget = false;
  private answered = false;
  private answerTime = 1;
  private deadlineMs = 0; // self-counted so it works during the wave (snapshot phaseTimer is -1 then)
  private onAnswer: ((choice: number) => void) | null = null;
  private resolved = false;
  open = false;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'mp-question hidden';

    this.card = document.createElement('div');
    this.card.className = 'mp-q-card';

    this.who = document.createElement('div');
    this.who.className = 'mp-q-who';

    const timerWrap = document.createElement('div');
    timerWrap.className = 'mp-q-timerwrap';
    this.timerBar = document.createElement('div');
    this.timerBar.className = 'mp-q-timerbar';
    timerWrap.appendChild(this.timerBar);
    this.timerEl = document.createElement('div');
    this.timerEl.className = 'mp-q-timer';

    this.textEl = document.createElement('div');
    this.textEl.className = 'mp-q-text';

    this.grid = document.createElement('div');
    this.grid.className = 'mp-q-grid';
    for (let i = 0; i < 4; i++) {
      const b = document.createElement('button');
      b.className = 'mp-q-choice';
      b.addEventListener('click', () => this.pick(i));
      this.grid.appendChild(b);
      this.btns.push(b);
    }

    this.result = document.createElement('div');
    this.result.className = 'mp-q-result';

    this.card.append(this.who, timerWrap, this.timerEl, this.textEl, this.grid, this.result);
    this.root.appendChild(this.card);
    parent.appendChild(this.root);
  }

  showQuestion(q: QuestionView, isTarget: boolean, onAnswer: (choice: number) => void): void {
    this.isTarget = isTarget;
    this.answered = false;
    this.resolved = false;
    this.answerTime = Math.max(1, q.answerTime);
    this.deadlineMs = performance.now() + this.answerTime * 1000;
    this.onAnswer = onAnswer;
    this.open = true;

    this.who.textContent = q.bonus
      ? '👻 Bonus question — answer to repair the base!'
      : isTarget
        ? 'Your turn — press 1–4 to answer!'
        : `${q.targetName} is answering…`;
    this.who.dataset.me = isTarget ? '1' : '0';
    this.textEl.textContent = q.text;
    this.result.textContent = '';
    this.result.className = 'mp-q-result';

    for (let i = 0; i < 4; i++) {
      const b = this.btns[i]!;
      const choice = q.choices[i] ?? '';
      b.textContent = `${LABELS[i]}.  ${choice}`;
      b.className = 'mp-q-choice';
      b.disabled = !isTarget;
      b.style.display = choice ? '' : 'none';
    }
    this.updateTimer(q.answerTime);
    this.root.classList.remove('hidden');
  }

  /** Tick the countdown each frame from the local deadline (server enforces the real one). */
  tick(): void {
    if (!this.open || this.resolved) return;
    this.updateTimer((this.deadlineMs - performance.now()) / 1000);
  }

  private updateTimer(secondsLeft: number): void {
    const s = Math.max(0, secondsLeft);
    this.timerEl.textContent = `${Math.ceil(s)}s`;
    this.timerBar.style.width = `${Math.max(0, Math.min(1, s / this.answerTime)) * 100}%`;
    this.timerBar.classList.toggle('low', s <= 5);
  }

  showResult(r: ResultView): void {
    if (!this.open) return;
    this.resolved = true;
    for (let i = 0; i < 4; i++) {
      const b = this.btns[i]!;
      b.disabled = true;
      if (i === r.correctChoice) b.classList.add('correct');
    }
    const frac = REWARD_FRACTION[(r.rewardTier as RewardTier) ?? 0] ?? 0;
    const reward = r.bonus
      ? r.correct
        ? 'Base repaired!'
        : 'No repair.'
      : frac >= 1
        ? 'Full airdrop incoming!'
        : frac > 0
          ? 'Reduced airdrop incoming.'
          : 'No airdrop.';
    if (r.correct) {
      this.result.textContent = `✓ Correct${r.answeredBy && !r.bonus ? ` — ${r.answeredBy}` : ''}! ${reward}`;
      this.result.className = 'mp-q-result good';
    } else {
      this.result.textContent = `✗ ${r.answeredBy ? `${r.answeredBy} missed it` : "Time's up"}. ${reward}`;
      this.result.className = 'mp-q-result bad';
    }
    this.timerEl.textContent = '';
  }

  /** Answer via keyboard (1–4 / A–D). Same path as clicking a choice. */
  submit(choice: number): void {
    this.pick(choice);
  }

  private pick(choice: number): void {
    if (!this.isTarget || this.answered || this.resolved) return;
    this.answered = true;
    for (const b of this.btns) b.disabled = true;
    this.btns[choice]?.classList.add('picked');
    this.who.textContent = 'Answer sent…';
    this.onAnswer?.(choice);
  }

  hide(): void {
    this.open = false;
    this.resolved = false;
    this.root.classList.add('hidden');
  }
}
