/**
 * Delta-time clock with a clamp so a long pause (tab switch) can't produce a
 * huge dt that tunnels the player through the world (PLAN §8 physics tunneling).
 */
export class Clock {
  private last = performance.now();
  /** seconds since last tick, clamped */
  dt = 0;
  /** seconds since start */
  elapsed = 0;
  private readonly maxDt: number;

  constructor(maxDt = 0.05) {
    this.maxDt = maxDt;
  }

  tick(): number {
    const now = performance.now();
    let dt = (now - this.last) / 1000;
    this.last = now;
    if (dt > this.maxDt) dt = this.maxDt;
    if (dt < 0) dt = 0;
    this.dt = dt;
    this.elapsed += dt;
    return dt;
  }
}
