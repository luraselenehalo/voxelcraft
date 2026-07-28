// Hold-to-break state machine (single-player survival).
//
// Minecraft's rules, and the ones that actually matter:
//  - progress accumulates only while the attack button is held AND the crosshair stays on
//    the same cell; it resets to zero the moment either stops being true
//  - the crack decal IS the progress bar (there is no HUD element)
//  - creative never accumulates progress: it breaks on press and repeats every 0.25 s
//
// Rendering and world mutation stay outside: this owns timing only, and reports what
// happened through callbacks, so it can be reasoned about (and tested) on its own.

import { breakTimeWith, crackStageFor, isUnbreakable } from '../../shared/mining';

/** Creative re-break cadence while the button is held (Minecraft's blockHitDelay, 5 ticks). */
export const CREATIVE_REPEAT_SEC = 0.25;
/** How often mining emits a couple of dust particles + a hit sound (Minecraft: ~4 ticks). */
export const MINE_FEEDBACK_SEC = 0.2;

export interface MiningCell {
  x: number;
  y: number;
  z: number;
  id: number;
}

export interface MiningCallbacks {
  /** Draw/advance the crack decal. stage 0 clears it. */
  onStage: (x: number, y: number, z: number, stage: number) => void;
  /** Periodic feedback while chipping away (dust + hit sound). */
  onFeedback: (x: number, y: number, z: number, id: number) => void;
  /** The block finished breaking — the caller destroys it and spawns drops. */
  onBreak: (cell: MiningCell) => void;
}

function sameCell(a: MiningCell | null, b: MiningCell | null): boolean {
  return !!a && !!b && a.x === b.x && a.y === b.y && a.z === b.z;
}

export class Mining {
  /** 0..1 through the current block; 0 when not mining. Read by the debug HUD. */
  progress = 0;
  private target: MiningCell | null = null;
  /** item id in hand when the current dig started; swapping tools restarts progress */
  private tool: number | null = null;
  private stage = 0;
  private feedbackTimer = 0;
  private repeatCooldown = 0;

  constructor(private readonly cb: MiningCallbacks) {}

  get targetCell(): MiningCell | null {
    return this.target;
  }

  /**
   * Advance one frame.
   * @param held    is the attack button down right now?
   * @param cell    the block under the crosshair (null if none / out of reach)
   * @param instant creative: break immediately on press, then repeat on a fixed delay
   */
  update(dt: number, held: boolean, cell: MiningCell | null, instant: boolean, tool: number | null = null): void {
    if (this.repeatCooldown > 0) this.repeatCooldown -= dt;

    if (!held || !cell || isUnbreakable(cell.id)) {
      this.stop();
      return;
    }

    if (instant) {
      // creative: no progress, no cracks — just a rate-limited chain of breaks
      this.clearCrack();
      if (this.repeatCooldown > 0) return;
      this.repeatCooldown = CREATIVE_REPEAT_SEC;
      this.cb.onBreak(cell);
      return;
    }

    // survival: a new target restarts from zero (Minecraft keeps no per-block memory).
    // Swapping the held item restarts too — the remaining time just changed underneath us.
    if (!sameCell(this.target, cell) || this.tool !== tool) {
      this.clearCrack();
      this.target = { ...cell };
      this.tool = tool;
      this.progress = 0;
      this.feedbackTimer = 0;
    }

    const total = breakTimeWith(tool, cell.id);
    if (total <= 0) {
      // hardness 0 (plants): breaks the instant it is touched
      this.cb.onBreak(cell);
      this.stop();
      return;
    }

    this.progress += dt / total;

    this.feedbackTimer -= dt;
    if (this.feedbackTimer <= 0) {
      this.feedbackTimer = MINE_FEEDBACK_SEC;
      this.cb.onFeedback(cell.x, cell.y, cell.z, cell.id);
    }

    if (this.progress >= 1) {
      this.cb.onBreak(cell);
      this.stop();
      return;
    }

    // refresh the decal every frame: BlockCracks expires a cell that stops being updated
    const s = crackStageFor(this.progress);
    this.stage = s;
    this.cb.onStage(cell.x, cell.y, cell.z, s);
  }

  /** Abandon the current dig (button released, target lost, UI opened, mode changed). */
  stop(): void {
    this.clearCrack();
    this.target = null;
    this.tool = null;
    this.progress = 0;
    this.feedbackTimer = 0;
  }

  private clearCrack(): void {
    if (this.target && this.stage > 0) this.cb.onStage(this.target.x, this.target.y, this.target.z, 0);
    this.stage = 0;
  }
}
