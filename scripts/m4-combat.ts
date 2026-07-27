// M4 combat / placement / defeat smoke test. Verifies sword hits land on zombies,
// placing a barricade consumes an inventory block, and host:end ends in defeat.
// Run a server (npm run server) first, then: npx tsx scripts/m4-combat.ts

import { WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../src/shared/protocol';
import { BARRICADE_BLOCK, SWORD } from '../src/shared/gameRules';

const URL = 'ws://localhost:8888';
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
    this.ws = new WebSocket(URL + query);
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
  waitFor(pred: (m: ServerMessage) => boolean, ms = 4000, label = ''): Promise<ServerMessage> {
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

async function main(): Promise<void> {
  console.log('M4 combat/placement/defeat test…');
  const host = new Client('/?host=1');
  await host.opened();
  await host.waitFor((m) => m.t === 'welcome', 4000, 'host welcome');
  const player = new Client('/');
  await player.opened();
  const pw = (await player.waitFor((m) => m.t === 'welcome')) as Extract<ServerMessage, { t: 'welcome' }>;
  player.send({ t: 'join', code: pw.code, name: 'Fighter', skin: 'classic' });
  await player.waitFor((m) => m.t === 'lobby' && m.players.some((p) => p.id === pw.playerId), 4000, 'lobby');

  host.send({ t: 'host:start' });
  const inv0 = (await player.waitFor((m) => m.t === 'inventory')) as Extract<ServerMessage, { t: 'inventory' }>;
  // capture our own position: block edits are reach-checked server-side, so place next to us
  const bsnap = (await player.waitFor(
    (m) => m.t === 'snapshot' && m.phase === 'build' && m.players.some((p) => p.id === pw.playerId),
    4000,
    'build',
  )) as Extract<ServerMessage, { t: 'snapshot' }>;
  const me = bsnap.players.find((p) => p.id === pw.playerId)!;
  const bx = Math.floor(me.pos[0]) + 2;
  const by = Math.floor(me.pos[1]);
  const bz = Math.floor(me.pos[2]);

  // ── place a barricade: consumes one block, broadcasts the forced barricade block ──
  player.send({ t: 'place', x: bx, y: by, z: bz, id: 99 /* server ignores + forces barricade */ });
  const set = (await player.waitFor(
    (m) => m.t === 'blockSet' && m.x === bx && m.y === by && m.z === bz,
    4000,
    'barricade blockSet',
  )) as Extract<ServerMessage, { t: 'blockSet' }>;
  check(set.id === BARRICADE_BLOCK, `placing forces the barricade block (id ${set.id})`);
  const inv1 = (await player.waitFor((m) => m.t === 'inventory', 4000, 'inv after place')) as Extract<
    ServerMessage,
    { t: 'inventory' }
  >;
  check(inv1.inv.barricades === inv0.inv.barricades - 1, 'placing consumes one barricade');

  // ── attack a zombie: the swing must land (hit or kill) ──
  host.send({ t: 'host:skip' }); // build → wave
  const snap = (await player.waitFor(
    (m) => m.t === 'snapshot' && m.phase === 'wave' && m.zombies.length > 0,
    6000,
    'a zombie to fight',
  )) as Extract<ServerMessage, { t: 'snapshot' }>;
  const z = snap.zombies[0]!;
  player.send({ t: 'move', pos: z.pos, yaw: 0, pitch: 0, anim: '' }); // stand on the zombie
  await sleep(80);
  player.send({ t: 'attack', targetId: z.id });
  const ev = (await player.waitFor(
    (m) => m.t === 'event' && (m.kind === 'hit' || m.kind === 'kill'),
    4000,
    'sword hit event',
  )) as Extract<ServerMessage, { t: 'event' }>;
  check(ev.kind === 'hit' || ev.kind === 'kill', `sword landed a ${ev.kind} (dmg ${SWORD.damage})`);

  // attacking again immediately is rejected by the cooldown (no event within 200ms)
  player.send({ t: 'attack', targetId: z.id });
  let spamBlocked = true;
  try {
    await player.waitFor((m) => m.t === 'event' && (m.kind === 'hit' || m.kind === 'kill'), 200, 'spam');
    spamBlocked = false;
  } catch {
    /* expected timeout */
  }
  check(spamBlocked, 'sword cooldown blocks spam-clicking');

  // ── host ends the game → defeat ──
  host.send({ t: 'host:end' });
  const over = (await host.waitFor((m) => m.t === 'gameOver', 4000, 'gameOver')) as Extract<
    ServerMessage,
    { t: 'gameOver' }
  >;
  check(over.stats.victory === false, 'host:end → defeat (victory false)');

  host.close();
  player.close();
  console.log(`\nResult: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('COMBAT TEST ERROR:', e.message);
  process.exit(1);
});
