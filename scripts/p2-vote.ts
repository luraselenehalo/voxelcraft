// Pass 2 prep-phase unanimous skip-vote test. Verifies:
//  • skipNeeded counts only connected survival players (host NOT counted)
//  • partial votes do NOT skip; unanimous votes DO skip prep → wave
//  • a new player joining mid-prep RESETS the tally
// Run a server (npm run server) first, then: npx tsx scripts/p2-vote.ts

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

type Snap = Extract<ServerMessage, { t: 'snapshot' }>;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function join(query: string, name: string, code?: string): Promise<{ c: Client; id: string; code: string }> {
  const c = new Client(query);
  await c.opened();
  const w = (await c.waitFor((m) => m.t === 'welcome', 4000, `${name} welcome`)) as Extract<ServerMessage, { t: 'welcome' }>;
  c.send({ t: 'join', code: code ?? w.code, name, skin: 'classic' });
  await c.waitFor((m) => m.t === 'lobby' && m.players.some((p) => p.id === w.playerId), 4000, `${name} lobby`);
  return { c, id: w.playerId, code: w.code };
}

async function main(): Promise<void> {
  console.log('Pass 2 prep skip-vote test…');
  const hostC = new Client('/?host=1&token=tok-v-h');
  await hostC.opened();
  await hostC.waitFor((m) => m.t === 'welcome', 4000, 'host welcome');
  const p1 = await join('/?token=tok-v-1', 'Alice');
  const p2 = await join('/?token=tok-v-2', 'Bob', p1.code);

  hostC.send({ t: 'host:start' });
  const prep = (await p1.c.waitFor((m) => m.t === 'snapshot' && m.phase === 'build', 5000, 'prep')) as Snap;
  check(prep.skipNeeded === 2, `skipNeeded counts the 2 survival players, not the host (got ${prep.skipNeeded})`);

  // p1 votes → 1/2, must NOT skip
  p1.c.send({ t: 'voteSkip', ready: true });
  const partial = (await p1.c.waitFor((m) => m.t === 'snapshot' && (m as Snap).skipVotes === 1, 4000, '1 vote')) as Snap;
  check(partial.phase === 'build' && partial.skipVotes === 1 && partial.skipNeeded === 2, 'one vote shows 1/2 and does NOT skip');
  // confirm it stays in prep for a moment (not a unanimous skip)
  await sleep(400);
  const still = (await p1.c.waitFor((m) => m.t === 'snapshot', 4000, 'still prep')) as Snap;
  check(still.phase === 'build', 'prep continues with a partial vote');

  // a new player joins mid-prep → tally resets (0/3)
  const p3 = await join('/?token=tok-v-3', 'Carol', p1.code);
  const reset = (await p3.c.waitFor((m) => m.t === 'snapshot' && (m as Snap).skipNeeded === 3, 5000, 'reset 0/3')) as Snap;
  check(reset.phase === 'build' && reset.skipVotes === 0 && reset.skipNeeded === 3, 'a new joiner resets the vote tally (0/3)');

  // all three vote → unanimous → wave starts
  p1.c.send({ t: 'voteSkip', ready: true });
  p2.c.send({ t: 'voteSkip', ready: true });
  p3.c.send({ t: 'voteSkip', ready: true });
  const wave = (await p1.c.waitFor((m) => m.t === 'snapshot' && m.phase === 'wave', 6000, 'unanimous skip → wave')) as Snap;
  check(wave.phase === 'wave', 'unanimous skip ends prep early (→ wave)');

  hostC.close();
  p1.c.close();
  p2.c.close();
  p3.c.close();
  console.log(`\nResult: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('VOTE TEST ERROR:', e.message);
  process.exit(1);
});
