// Mid-wave question scheduling test. With auto-scheduling ON (the default), a team
// question must fire AUTOMATICALLY at some point DURING a wave (no separate question
// phase). The player perches on a pillar so it stays alive until the question fires.
// Run a server (npm run server) first, then: npx tsx scripts/p4-midwave.ts

import { WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../src/shared/protocol';
import { QUESTION_DELAY_MAX_SEC } from '../src/shared/gameRules';

const URL = 'ws://localhost:8888';
let pass = 0;
let fail = 0;
const check = (c: boolean, l: string): void => {
  if (c) (pass++, console.log(`  ✓ ${l}`));
  else (fail++, console.log(`  ✗ ${l}`));
};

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

async function main(): Promise<void> {
  console.log('Mid-wave question scheduling test…');
  const host = new Client('/?host=1&token=tok-mw-h');
  await host.opened();
  await host.waitFor((m) => m.t === 'welcome', 4000, 'host welcome');
  const player = new Client('/?token=tok-mw-p');
  await player.opened();
  const w = (await player.waitFor((m) => m.t === 'welcome')) as Extract<ServerMessage, { t: 'welcome' }>;
  const myId = w.playerId;
  player.send({ t: 'join', code: w.code, name: 'Solo', skin: 'classic' });
  await player.waitFor((m) => m.t === 'lobby' && m.players.some((p) => p.id === myId), 4000, 'lobby');

  host.send({ t: 'host:start' });
  const prep = (await player.waitFor((m) => m.t === 'snapshot' && m.phase === 'build', 4000, 'prep')) as Snap;

  // perch on a 3-tall pillar so the player can't be killed before the question fires
  const me = prep.players.find((p) => p.id === myId)!;
  const px = Math.floor(me.pos[0]);
  const pz = Math.floor(me.pos[2]);
  const y0 = Math.floor(me.pos[1]);
  for (const dy of [0, 1, 2]) {
    player.send({ t: 'place', x: px, y: y0 + dy, z: pz, id: 0 });
    await player.waitFor((m) => m.t === 'blockSet' && m.x === px && m.y === y0 + dy && m.z === pz, 3000, `pillar ${dy}`);
  }
  const perch = setInterval(() => player.send({ t: 'move', pos: [px + 0.5, y0 + 3, pz + 0.5], yaw: 0, pitch: 0, anim: '' }), 200);

  host.send({ t: 'host:skip' }); // build → wave (auto-scheduler arms 1–2 questions)
  await player.waitFor((m) => m.t === 'snapshot' && m.phase === 'wave', 5000, 'wave');

  // an automatic question must arrive within the scheduling window (no forcing)
  const offer = (await player.waitFor(
    (m) => m.t === 'questionOffer',
    (QUESTION_DELAY_MAX_SEC + 8) * 1000,
    'an automatic mid-wave question',
  )) as Extract<ServerMessage, { t: 'questionOffer' }>;
  check(offer.targetPlayerId === myId, 'a question fired automatically mid-wave and offered the alive player');

  const snap = (await player.waitFor((m) => m.t === 'snapshot', 4000, 'phase during question')) as Snap;
  check(snap.phase === 'wave', 'the question fired DURING the wave (no separate question phase)');

  clearInterval(perch);
  host.close();
  player.close();
  console.log(`\nResult: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('MIDWAVE TEST ERROR:', e.message);
  process.exit(1);
});
