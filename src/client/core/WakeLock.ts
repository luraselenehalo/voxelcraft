// Keeps the screen awake during play via the Screen Wake Lock API. The lock is
// released automatically by the browser when the page is hidden, so we re-acquire
// it on visibilitychange while still "wanting" it. No-op where unsupported.

interface WakeLockSentinelLike {
  release(): Promise<void>;
  addEventListener(type: 'release', cb: () => void): void;
}
interface WakeLockLike {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

function wakeLockApi(): WakeLockLike | null {
  const wl = (navigator as unknown as { wakeLock?: WakeLockLike }).wakeLock;
  return wl ?? null;
}

export class WakeLock {
  private sentinel: WakeLockSentinelLike | null = null;
  private want = false;

  constructor() {
    document.addEventListener('visibilitychange', () => {
      if (this.want && document.visibilityState === 'visible') void this.acquire();
    });
  }

  /** Start holding the lock (call from a user gesture, e.g. tapping Play). */
  enable(): void {
    this.want = true;
    void this.acquire();
  }

  /** Stop holding the lock (back to menu / quit). */
  disable(): void {
    this.want = false;
    void this.release();
  }

  private async acquire(): Promise<void> {
    const api = wakeLockApi();
    if (!api || this.sentinel || document.visibilityState !== 'visible') return;
    try {
      const s = await api.request('screen');
      this.sentinel = s;
      s.addEventListener('release', () => {
        this.sentinel = null; // browser dropped it (e.g. tab hidden) — re-acquired on return
      });
    } catch {
      /* unsupported / rejected (not a secure context, no gesture) — fine */
    }
  }

  private async release(): Promise<void> {
    const s = this.sentinel;
    this.sentinel = null;
    try {
      await s?.release();
    } catch {
      /* ignore */
    }
  }
}
