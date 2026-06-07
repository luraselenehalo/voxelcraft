// Pass 1 combat-feedback test. Verifies the new server-side rules:
//  • a zombie hit emits a `playerHit` event with a knockback vector + new hp
//  • player snapshots now carry kills / qCorrect (for nametags)
//  • the `baseHit` "base under attack" alert is throttled (>= BASE_ALERT_COOLDOWN_SEC)
// Run a server (npm run server) first, then: npx tsx scripts/p1-feedback.ts

import { WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../src/shared/protocol';
import { PLAYER_HP, ZOMBIE, BASE_ALERT_COOLDOWN_SEC } from '../src/shared/gameRules';

const BASE = 'ws://localhost:8888';
let pass = 0;
let fail = 0;
function check(cond: boolean, label: string): void {
  if (cond) (pass++, console.log(`  ✓ ${label}`));
  else (fail++, console.log(`  ✗ ${label}`));
}

class Client {
  readonly ws: WebSocket;
  private readonly buf: ServerMessage[] = [];
  private waiter: { pred: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void } | null = null;
  constructor(query: string) {
    this.ws = new WebSocket(BASE + query);
    this.ws.on('message', (raw: Buffer) => {
      let m: ServerMessage;
      try {
        m = JSON.parse(raw.toString()) as ServerMessage;
      } catch {
        return;
      }
      if (this.waiter && this.waiter.pred(m)) {
        const w = this.waiter;
        this.waiter = null;
        w.resolve(m);
      } else this.buf.push(m);
    });
  }
  opened(): Promise<void> {
    return new Promise((res, rej) => {
      this.ws.once('open', () => res());
      this.ws.once('error', rej);
    });
  }
  send(msg: ClientMessage): void {
    this.ws.send(JSON.stringify(msg));
  }
  waitFor(pred: (m: ServerMessage) => boolean, ms = 6000, label = ''): Promise<ServerMessage> {
    const i = this.buf.findIndex(pred);
    if (i >= 0) return Promise.resolve(this.buf.splice(i, 1)[0]!);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        reject(new Error(`timeout waiting for ${label}`));
      }, ms);
      this.waiter = { pred, resolve: (m) => (clearTimeout(timer), resolve(m)) };
    });
  }
  close(): void {
    this.ws.close();
  }
}

type Snap = Extract<ServerMessage, { t: 'snapshot' }>;
type Ev = Extract<ServerMessage, { t: 'event' }>;

async function main(): Promise<void> {
  console.log('Pass 1 combat-feedback test…');
  const host = new Client('/?host=1&token=tok-pf-h');
  await host.opened();
  await host.waitFor((m) => m.t === 'welcome', 4000, 'host welcome');
  const player = new Client('/?token=tok-pf-p');
  await player.opened();
  const w = (await player.waitFor((m) => m.t === 'welcome')) as Extract<ServerMessage, { t: 'welcome' }>;
  const myId = w.playerId;
  player.send({ t: 'join', code: w.code, name: 'Tester', skin: 'classic' });
  await player.waitFor((m) => m.t === 'lobby' && m.players.some((p) => p.id === myId), 4000, 'lobby');

  host.send({ t: 'host:start' });
  await player.waitFor((m) => m.t === 'inventory', 4000, 'inventory');
  await player.waitFor((m) => m.t === 'snapshot' && m.phase === 'build', 4000, 'build');
  host.send({ t: 'host:skip' }); // build → wave
  const waveSnap = (await player.waitFor(
    (m) => m.t === 'snapshot' && m.phase === 'wave' && m.zombies.length > 0,
    8000,
    'a zombie',
  )) as Snap;

  // ── 1) knockback: stand JUST beside one zombie (+x offset) and STAY. The server runs
  //       with VOXEL_TEST_ALWAYS_CHASE, so it commits to us and melees from the −x side →
  //       knockback points +x. (Position once: hopping would "decide" zombies away.) ──
  const z0 = waveSnap.zombies[0]!;
  player.send({ t: 'move', pos: [z0.pos[0] + 1.2, z0.pos[1], z0.pos[2]], yaw: 0, pitch: 0, anim: '' });
  const hit = (await player.waitFor(
    (m) => m.t === 'event' && m.kind === 'playerHit' && (m.data as { id?: string }).id === myId,
    12000,
    'playerHit',
  )) as Ev;
  const hd = hit.data as { kx: number; kz: number; hp: number };
  const mag = Math.hypot(hd.kx, hd.kz);
  check(Number.isFinite(hd.kx) && Number.isFinite(hd.kz), 'playerHit carries a finite knockback vector');
  check(Math.abs(mag - ZOMBIE.knockbackToPlayer) < 0.6, `knockback magnitude ≈ ${ZOMBIE.knockbackToPlayer} (got ${mag.toFixed(2)})`);
  check(hd.kx > 1, 'knockback points away from the zombie (+x, since we stood at +x)');
  check(hd.hp < PLAYER_HP && hd.hp >= 0, `victim hp dropped to ${hd.hp}`);

  // ── 2) snapshot carries nametag stats ──
  const snap2 = (await player.waitFor((m) => m.t === 'snapshot', 4000, 'snapshot w/ stats')) as Snap;
  const me = snap2.players.find((p) => p.id === myId);
  check(!!me && typeof me.kills === 'number' && typeof me.qCorrect === 'number', 'player snapshot includes kills + qCorrect');

  // ── 3) base-under-attack alert is throttled. Die first so zombies retarget the base.
  //       Sit on one zombie and STAY (always-chase server melees us to death). ──
  const deadline = Date.now() + 30000;
  let becameGhost = false;
  while (Date.now() < deadline && !becameGhost) {
    const s = (await player.waitFor((m) => m.t === 'snapshot', 6000, 'dying snapshot')) as Snap;
    const meS = s.players.find((p) => p.id === myId);
    if (meS?.dead) becameGhost = true;
    else if (s.zombies.length > 0) {
      let zn = s.zombies[0]!;
      let best = Infinity;
      for (const z of s.zombies) {
        const d = (z.pos[0] - meS!.pos[0]) ** 2 + (z.pos[2] - meS!.pos[2]) ** 2;
        if (d < best) ((best = d), (zn = z));
      }
      player.send({ t: 'move', pos: zn.pos, yaw: 0, pitch: 0, anim: '' }); // glue to nearest → melee → death
    }
  }
  check(becameGhost, 'player died → ghost (zombies now go for the base)');

  // collect baseHit alert arrival times until we have a few, or the base falls / time runs out
  const stamps: number[] = [];
  const collectDeadline = Date.now() + 45000;
  let over = false;
  while (Date.now() < collectDeadline && stamps.length < 4 && !over) {
    try {
      const m = await player.waitFor((mm) => (mm.t === 'event' && mm.kind === 'baseHit') || mm.t === 'gameOver', 45000, 'baseHit/over');
      if (m.t === 'gameOver') over = true;
      else stamps.push(Date.now());
    } catch {
      break;
    }
  }
  check(stamps.length >= 1, `received base-under-attack alert(s) (${stamps.length})`);
  if (stamps.length >= 2) {
    let minGap = Infinity;
    for (let i = 1; i < stamps.length; i++) minGap = Math.min(minGap, (stamps[i]! - stamps[i - 1]!) / 1000);
    check(minGap >= BASE_ALERT_COOLDOWN_SEC - 0.6, `alerts throttled — min gap ${minGap.toFixed(2)}s ≥ ~${BASE_ALERT_COOLDOWN_SEC}s`);
  } else {
    console.log('  · (only one alert observed before the base fell — throttle gap not measured)');
  }

  host.close();
  player.close();
  console.log(`\nResult: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('FEEDBACK TEST ERROR:', e.message);
  process.exit(1);
});
