/**
 * Tiny asset-free sound effects via WebAudio (PLAN Phase 7 "เสียง").
 * The context is created lazily on the first user gesture to satisfy autoplay
 * policies.
 */
export class Audio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private volume = 0.6;

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(this.ctx.destination);
    return this.ctx;
  }

  resume(): void {
    const ctx = this.ensure();
    if (ctx && ctx.state === 'suspended') void ctx.resume();
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master) this.master.gain.value = this.volume;
  }

  private blip(freq: number, duration: number, type: OscillatorType, gain: number): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.6, ctx.currentTime + duration);
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    osc.connect(g).connect(this.master);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  }

  break(): void {
    this.blip(180, 0.12, 'square', 0.12);
  }

  place(): void {
    this.blip(320, 0.1, 'triangle', 0.14);
  }

  /** Took damage — a short low "ow". */
  hurt(): void {
    this.blip(140, 0.18, 'sawtooth', 0.16);
  }

  /** Base under attack — a brief urgent two-tone warning. */
  warn(): void {
    this.blip(440, 0.14, 'square', 0.14);
    this.blip(300, 0.22, 'square', 0.12);
  }
}
