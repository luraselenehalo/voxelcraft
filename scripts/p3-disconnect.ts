// Opt-in question test C: disconnected target is skipped IMMEDIATELY (no 10s wait).
// Two alive players; the offered one disconnects → the offer passes to the other
// within a fraction of a second (well under the QUESTION_DECIDE_SEC window).
// Run a server (npm run server) first, then: npx tsx scripts/p3-disconnect.ts

import { WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../src/shared/protocol';
import { QUESTION_DECIDE_SEC } from '../src/shared/gameRules';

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
  console.log('Opt-in questions C: disconnected target skipped immediately…');
  const host = new Client('/?host=1&token=tok-dx-h');
  await host.opened();
  await host.waitFor((m) => m.t === 'welcome', 4000, 'host welcome');
  const A = await join('/?token=tok-dx-a', 'Aria');
  const B = await join('/?token=tok-dx-b', 'Bo', undefined);
  const byId = new Map([
    [A.id, A],
    [B.id, B],
  ]);

  host.send({ t: 'host:start' });
  await host.waitFor((m) => m.t === 'snapshot' && m.phase === 'build', 4000, 'prep');
  host.send({ t: 'host:skip' }); // build → wave
  await host.waitFor((m) => m.t === 'snapshot' && m.phase === 'wave', 4000, 'wave');
  host.send({ t: 'host:question' }); // force a mid-wave team question

  const o1 = (await host.waitFor((m) => m.t === 'questionOffer', 6000, 'first offer')) as Offer;
  const firstTarget = o1.targetPlayerId;
  const otherId = firstTarget === A.id ? B.id : A.id;

  // the offered player drops mid-decision → the server must pass to the other immediately
  const t1 = Date.now();
  byId.get(firstTarget)?.close();
  const o2 = (await host.waitFor((m) => m.t === 'questionOffer' && (m as Offer).targetPlayerId === otherId, 8000, 'skip to next')) as Offer;
  const elapsed = (Date.now() - t1) / 1000;

  check(o2.targetPlayerId === otherId, 'the offer passed to the other player');
  check(elapsed < 3, `skip was immediate — ${elapsed.toFixed(2)}s, well under the ${QUESTION_DECIDE_SEC}s decide window`);

  host.close();
  byId.get(otherId)?.close();
  console.log(`\nResult: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('DISCONNECT TEST ERROR:', e.message);
  process.exit(1);
});
