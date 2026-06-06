// Between-wave quiz overlay (M4 + opt-in flow). Two stages:
//  • OFFER: the picked player gets an accept prompt ("Press F / tap to answer") with a
//    10s countdown; everyone else sees "Waiting for <name> to accept…".
//  • QUESTION: once accepted, the picked player answers with 1–4 (others watch).
// On resolution it reveals the correct choice + reward (+ any personal coin bonus),
// then auto-hides. Plain DOM, self-counted so it works while the snapshot timer is -1.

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
  coinBonus: number; // personal coins the accepter earned for a correct answer (0 otherwise)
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
  private readonly accept: HTMLDivElement; // accept-prompt controls (offer stage)
  private readonly acceptBtn: HTMLButtonElement;
  private readonly passBtn: HTMLButtonElement;
  private readonly result: HTMLDivElement;
  private readonly btns: HTMLButtonElement[] = [];

  private mode: 'offer' | 'question' = 'question';
  private isTarget = false;
  private answered = false;
  private duration = 1; // current countdown length (decide or answer)
  private deadlineMs = 0; // self-counted
  private onAnswer: ((choice: number) => void) | null = null;
  private onAccept: (() => void) | null = null;
  private onDecline: (() => void) | null = null;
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

    // accept-prompt controls (offer stage): a big Answer button + a small Pass
    this.accept = document.createElement('div');
    this.accept.className = 'mp-q-accept';
    this.acceptBtn = document.createElement('button');
    this.acceptBtn.className = 'mp-q-acceptbtn';
    this.acceptBtn.textContent = '✅ Answer';
    this.acceptBtn.addEventListener('click', () => this.onAccept?.());
    this.passBtn = document.createElement('button');
    this.passBtn.className = 'mp-q-passbtn';
    this.passBtn.textContent = 'Pass';
    this.passBtn.addEventListener('click', () => this.onDecline?.());
    this.accept.append(this.acceptBtn, this.passBtn);

    this.result = document.createElement('div');
    this.result.className = 'mp-q-result';

    this.card.append(this.who, timerWrap, this.timerEl, this.textEl, this.grid, this.accept, this.result);
    this.root.appendChild(this.card);
    parent.appendChild(this.root);
  }

  /** OFFER stage: the picked player decides whether to take the question. */
  showOffer(targetName: string, isTarget: boolean, decideTime: number, onAccept: () => void, onDecline: () => void): void {
    this.mode = 'offer';
    this.isTarget = isTarget;
    this.answered = false;
    this.resolved = false;
    this.duration = Math.max(1, decideTime);
    this.deadlineMs = performance.now() + this.duration * 1000;
    this.onAccept = onAccept;
    this.onDecline = onDecline;
    this.open = true;

    this.who.textContent = isTarget ? '🙋 Your turn! Answer the question?' : `Waiting for ${targetName} to accept…`;
    this.who.dataset.me = isTarget ? '1' : '0';
    this.textEl.textContent = isTarget ? 'Press F to answer (or tap below).' : '';
    this.result.textContent = '';
    this.result.className = 'mp-q-result';

    this.grid.style.display = 'none';
    this.accept.style.display = isTarget ? '' : 'none';
    this.updateTimer(this.duration);
    this.root.classList.remove('hidden');
  }

  /** QUESTION stage: the accepted question, with the answer choices. */
  showQuestion(q: QuestionView, isTarget: boolean, onAnswer: (choice: number) => void): void {
    this.mode = 'question';
    this.isTarget = isTarget;
    this.answered = false;
    this.resolved = false;
    this.duration = Math.max(1, q.answerTime);
    this.deadlineMs = performance.now() + this.duration * 1000;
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

    this.accept.style.display = 'none';
    this.grid.style.display = '';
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
    this.timerBar.style.width = `${Math.max(0, Math.min(1, s / this.duration)) * 100}%`;
    this.timerBar.classList.toggle('low', s <= 5);
  }

  showResult(r: ResultView): void {
    if (!this.open) return;
    this.resolved = true;
    this.mode = 'question';
    this.accept.style.display = 'none';
    this.grid.style.display = '';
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
    const bonusTxt = r.correct && r.coinBonus > 0 ? `  (+${r.coinBonus}🪙 for answering!)` : '';
    if (r.correct) {
      this.result.textContent = `✓ Correct${r.answeredBy && !r.bonus ? ` — ${r.answeredBy}` : ''}! ${reward}${bonusTxt}`;
      this.result.className = 'mp-q-result good';
    } else {
      this.result.textContent = `✗ ${r.answeredBy ? `${r.answeredBy} missed it` : "Time's up"}. ${reward}`;
      this.result.className = 'mp-q-result bad';
    }
    this.timerEl.textContent = '';
  }

  /** Answer via keyboard (1–4). Same path as clicking a choice. */
  submit(choice: number): void {
    this.pick(choice);
  }

  private pick(choice: number): void {
    if (this.mode !== 'question' || !this.isTarget || this.answered || this.resolved) return;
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
