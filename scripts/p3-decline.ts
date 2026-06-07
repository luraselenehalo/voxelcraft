// Opt-in question test B: decline cascade. With 3 alive players, each declines in
// turn; the offer passes to a fresh player each time, and after QUESTION_MAX_DECLINES
// (3) the question resolves UNANSWERED with the reduced reward (tier 1).
// Run a server (npm run server) first, then: npx tsx scripts/p3-decline.ts

import { WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../src/shared/protocol';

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
  id = '';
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
  waitFor(pred: (m: ServerMessage) => boolean, ms = 8000, label = ''): Promise<ServerMessage> {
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

type Offer = Extract<ServerMessage, { t: 'questionOffer' }>;
type Result = Extract<ServerMessage, { t: 'questionResult' }>;

async function join(query: string, name: string, code?: string): Promise<Client> {
  const c = new Client(query);
  await c.opened();
  const w = (await c.waitFor((m) => m.t === 'welcome', 4000, `${name} welcome`)) as Extract<ServerMessage, { t: 'welcome' }>;
  c.id = w.playerId;
  c.send({ t: 'join', code: code ?? w.code, name, skin: 'classic' });
  await c.waitFor((m) => m.t === 'lobby' && m.players.some((p) => p.id === c.id), 4000, `${name} lobby`);
  return c;
}

async function main(): Promise<void> {
  console.log('Opt-in questions B: decline cascade → reduced reward…');
  const host = new Client('/?host=1&token=tok-dc-h');
  await host.opened();
  await host.waitFor((m) => m.t === 'welcome', 4000, 'host welcome');
  const A = await join('/?token=tok-dc-a', 'Ann');
  const B = await join('/?token=tok-dc-b', 'Ben', undefined);
  const C = await join('/?token=tok-dc-c', 'Cal', undefined);
  const byId = new Map([
    [A.id, A],
    [B.id, B],
    [C.id, C],
  ]);

  host.send({ t: 'host:start' });
  await A.waitFor((m) => m.t === 'snapshot' && m.phase === 'build', 4000, 'prep');
  host.send({ t: 'host:skip' }); // build → wave
  await A.waitFor((m) => m.t === 'snapshot' && m.phase === 'wave', 4000, 'wave');
  host.send({ t: 'host:question' }); // force a mid-wave team question (offer cascade begins)

  const targets: string[] = [];
  for (let i = 0; i < 3; i++) {
    const o = (await host.waitFor((m) => m.t === 'questionOffer' && !targets.includes((m as Offer).targetPlayerId), 8000, `offer ${i + 1}`)) as Offer;
    targets.push(o.targetPlayerId);
    byId.get(o.targetPlayerId)?.send({ t: 'declineQuestion', qid: o.qid }); // the offered player passes
  }
  check(new Set(targets).size === 3, 'the cascade offered 3 DISTINCT players in turn');

  const res = (await host.waitFor((m) => m.t === 'questionResult', 8000, 'reduced result')) as Result;
  check(res.correct === false && res.answeredBy === null, 'after 3 declines the question is unanswered');
  check(res.rewardTier === 1, 'unanswered → reduced reward (tier 1)');

  host.close();
  A.close();
  B.close();
  C.close();
  console.log(`\nResult: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('DECLINE TEST ERROR:', e.message);
  process.exit(1);
});
