// M6 host test: the host is immortal, host role is sticky (a 2nd ?host=1 joins as a
// player), and the server rejects sustained flight from survival players.
// Run a server first, then: npx tsx scripts/m4-host.ts

import { WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../src/shared/protocol';
import { PLAYER_HP } from '../src/shared/gameRules';
import { Block } from '../src/shared/registry';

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
  waitFor(pred: (m: ServerMessage) => boolean, ms = 5000, label = ''): Promise<ServerMessage> {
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
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
type Snap = Extract<ServerMessage, { t: 'snapshot' }>;

async function main(): Promise<void> {
  console.log('M6 host immortality / stickiness / anti-fly test…');

  const host = new Client('/?host=1&token=tok-h1');
  await host.opened();
  const hw = (await host.waitFor((m) => m.t === 'welcome')) as Extract<ServerMessage, { t: 'welcome' }>;
  check(hw.role === 'host', 'first ?host=1 connection is the host');
  const hostId = hw.playerId;

  // sticky role: a SECOND ?host=1 connection must join as a normal player
  const host2 = new Client('/?host=1&token=tok-h2');
  await host2.opened();
  const w2 = (await host2.waitFor((m) => m.t === 'welcome')) as Extract<ServerMessage, { t: 'welcome' }>;
  check(w2.role === 'player', 'a 2nd ?host=1 connection joins as a player (host role is sticky)');
  const playerId = w2.playerId;
  host2.send({ t: 'join', code: w2.code, name: 'Student', skin: 'classic' });
  await host.waitFor((m) => m.t === 'lobby' && m.players.some((p) => p.id === playerId), 4000, 'student in lobby');

  host.send({ t: 'host:start' });
  await host2.waitFor((m) => m.t === 'inventory', 4000, 'student inventory');
  await host2.waitFor((m) => m.t === 'snapshot' && m.phase === 'build', 4000, 'build');

  // ── anti-fly: a grounded player is fine; a hovering one gets rubber-banded ──
  for (let i = 0; i < 6; i++) {
    host2.send({ t: 'move', pos: [8.5, 41, 8.5], yaw: 0, pitch: 0, anim: '' }); // standing on the grass
    await sleep(80);
  }
  let groundedCorrected = false;
  try {
    await host2.waitFor((m) => m.t === 'correction', 600, 'no-correction-when-grounded');
    groundedCorrected = true;
  } catch {
    /* expected: grounded players are never corrected */
  }
  check(!groundedCorrected, 'a grounded survival player is not corrected');

  // host creative placement: any block, unlimited (server does NOT force a barricade)
  host.send({ t: 'place', x: 12, y: 41, z: 12, id: Block.Planks });
  const hostSet = (await host.waitFor(
    (m) => m.t === 'blockSet' && m.x === 12 && m.y === 41 && m.z === 12,
    4000,
    'host placed a block',
  )) as Extract<ServerMessage, { t: 'blockSet' }>;
  check(hostSet.id === Block.Planks, 'host places its selected block (creative, not forced to barricade)');

  // now teleport WAY above the arena wall (the old isSupported blind-spot) and hover
  let flyCorrected = false;
  const flyDeadline = Date.now() + 4000;
  const flyWatch = host2.waitFor((m) => m.t === 'correction', 4000, 'anti-fly correction').then(() => {
    flyCorrected = true;
  });
  while (Date.now() < flyDeadline && !flyCorrected) {
    host2.send({ t: 'move', pos: [8.5, 120, 8.5], yaw: 0, pitch: 0, anim: '' }); // above the wall — no client can do this legitimately
    await sleep(100);
  }
  await Promise.race([flyWatch, sleep(50)]);
  check(flyCorrected, 'a survival player flying above the wall is rubber-banded down (anti-fly)');

  // ── host immortality: drive a wave and assert the host's HP never drops ──
  host.send({ t: 'host:skip' }); // build → wave
  await host.waitFor((m) => m.t === 'snapshot' && m.phase === 'wave', 4000, 'wave');
  let hostMinHp = PLAYER_HP;
  const end = Date.now() + 3500;
  while (Date.now() < end) {
    const snap = (await host.waitFor((m) => m.t === 'snapshot', 4000, 'wave snapshot')) as Snap;
    const h = snap.players.find((p) => p.id === hostId);
    if (h) hostMinHp = Math.min(hostMinHp, h.hp);
  }
  check(hostMinHp === PLAYER_HP, `host HP never decreased during a wave (min seen = ${hostMinHp})`);

  // host:pause → the snapshot reflects it for everyone; resume clears it
  host.send({ t: 'host:pause' });
  const paused = (await host.waitFor((m) => m.t === 'snapshot' && m.paused === true, 4000, 'paused snapshot')) as Snap;
  check(paused.paused === true, 'host:pause sets snapshot.paused for all clients');

  // while paused the server must ignore world intents (a place must NOT take effect)
  host2.send({ t: 'place', x: 14, y: 41, z: 14, id: 0 });
  let placedWhilePaused = false;
  try {
    await host2.waitFor((m) => m.t === 'blockSet' && m.x === 14, 800, 'place while paused (should be ignored)');
    placedWhilePaused = true;
  } catch {
    /* expected: paused blocks the place */
  }
  check(!placedWhilePaused, 'a player cannot place blocks while the game is paused');

  host.send({ t: 'host:pause' });
  const resumed = (await host.waitFor((m) => m.t === 'snapshot' && m.paused === false, 4000, 'resumed snapshot')) as Snap;
  check(resumed.paused === false, 'host:pause again resumes');

  // host:kick → the kicked player is told and removed
  host.send({ t: 'host:kick', playerId });
  const kicked = (await host2.waitFor((m) => m.t === 'error' && m.reason === 'kicked', 4000, 'kick error')) as Extract<
    ServerMessage,
    { t: 'error' }
  >;
  check(kicked.reason === 'kicked', 'host:kick removes the targeted player');

  // the kicked token must NOT be able to auto-reconnect and reclaim the slot
  const rejoin = new Client('/?token=tok-h2');
  await rejoin.opened();
  const rejErr = (await rejoin.waitFor((m) => m.t === 'error' && m.reason === 'kicked', 4000, 'kicked-token rejected')) as Extract<
    ServerMessage,
    { t: 'error' }
  >;
  let gotWelcome = false;
  try {
    await rejoin.waitFor((m) => m.t === 'welcome', 600, 'no welcome for kicked token');
    gotWelcome = true;
  } catch {
    /* expected: no welcome — the reconnect is refused */
  }
  check(rejErr.reason === 'kicked' && !gotWelcome, 'a kicked token cannot reconnect (blocklist holds)');
  rejoin.close();

  host.close();
  host2.close();
  console.log(`\nResult: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('HOST TEST ERROR:', e.message);
  process.exit(1);
});
