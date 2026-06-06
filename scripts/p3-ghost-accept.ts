// Opt-in question test A: ghost exclusion + accept flow + coin bonus.
//  • A player who is a ghost is NEVER offered/targeted by the team question.
//  • A ghost's answer to the team question is rejected server-side.
//  • An alive player gets an ACCEPT offer; on accept the question opens; a correct
//    answer awards the personal coin bonus (shown in the result + added to coins).
// Run a server (npm run server) first, then: npx tsx scripts/p3-ghost-accept.ts

import { readFileSync } from 'node:fs';
import { WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../src/shared/protocol';
import { QUESTION_ACCEPT_BONUS } from '../src/shared/gameRules';

const URL = 'ws://localhost:8888';
let pass = 0;
let fail = 0;
function check(cond: boolean, label: string): void {
  if (cond) (pass++, console.log(`  ✓ ${label}`));
  else (fail++, console.log(`  ✗ ${label}`));
}

// map question text → correct choice index, parsed from the same CSV the server uses
function correctMap(): Map<string, number> {
  const m = new Map<string, number>();
  const txt = readFileSync('src/server/questions.sample.csv', 'utf8');
  for (const line of txt.split(/\r?\n/).slice(1)) {
    if (!line.trim()) continue;
    const f = line.split(',');
    if (f.length < 6) continue;
    const idx = { A: 0, B: 1, C: 2, D: 3 }[(f[5] ?? '').trim().toUpperCase()];
    if (idx !== undefined) m.set((f[0] ?? '').trim(), idx);
  }
  return m;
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
  drain(pred: (m: ServerMessage) => boolean): ServerMessage | null {
    const i = this.buf.findIndex(pred);
    return i >= 0 ? this.buf.splice(i, 1)[0]! : null;
  }
  waitFor(pred: (m: ServerMessage) => boolean, ms = 6000, label = ''): Promise<ServerMessage> {
    const hit = this.drain(pred);
    if (hit) return Promise.resolve(hit);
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
  console.log('Opt-in questions A: ghost exclusion + accept + coin bonus…');
  const answers = correctMap();
  const host = new Client('/?host=1&token=tok-ga-h');
  await host.opened();
  await host.waitFor((m) => m.t === 'welcome', 4000, 'host welcome');
  const A = await join('/?token=tok-ga-a', 'Alpha');
  const B = await join('/?token=tok-ga-b', 'Bravo', undefined);

  host.send({ t: 'host:start' });
  const prep = (await A.waitFor((m) => m.t === 'snapshot' && m.phase === 'build', 4000, 'prep')) as Snap;

  // A builds a 3-tall pillar and perches → permanently unreachable, so A survives the wave
  const me = prep.players.find((p) => p.id === A.id)!;
  const px = Math.floor(me.pos[0]);
  const pz = Math.floor(me.pos[2]);
  const y0 = Math.floor(me.pos[1]);
  for (const dy of [0, 1, 2]) {
    A.send({ t: 'place', x: px, y: y0 + dy, z: pz, id: 0 });
    await A.waitFor((m) => m.t === 'blockSet' && m.x === px && m.y === y0 + dy && m.z === pz, 3000, `pillar ${dy}`);
  }
  const perch = (): void => A.send({ t: 'move', pos: [px + 0.5, y0 + 3, pz + 0.5], yaw: 0, pitch: 0, anim: '' });
  perch();

  host.send({ t: 'host:skip' }); // build → wave
  await A.waitFor((m) => m.t === 'snapshot' && m.phase === 'wave', 5000, 'wave');

  // B hugs zombies until it dies → ghost (A stays perched & safe)
  const deadline = Date.now() + 30000;
  let bGhost = false;
  while (Date.now() < deadline && !bGhost) {
    perch();
    const s = (await A.waitFor((m) => m.t === 'snapshot', 5000, 'wave snap')) as Snap;
    if (s.players.find((p) => p.id === B.id)?.dead) bGhost = true;
    else if (s.zombies.length > 0) B.send({ t: 'move', pos: s.zombies[0]!.pos, yaw: 0, pitch: 0, anim: '' });
  }
  check(bGhost, 'Bravo died → ghost');

  // wave ends → team question. Ghost (Bravo) must be excluded; only Alpha is offered.
  host.send({ t: 'host:skip' }); // wave → question
  const offer = (await A.waitFor((m) => m.t === 'questionOffer', 6000, 'offer')) as Extract<ServerMessage, { t: 'questionOffer' }>;
  check(offer.targetPlayerId === A.id, 'the alive player (Alpha) is offered the question');
  check(offer.targetPlayerId !== B.id, 'the ghost (Bravo) is NOT offered the question');

  // while the host has paused, accepting must be ignored (can't drive the round forward)
  host.send({ t: 'host:pause' });
  await A.waitFor((m) => m.t === 'snapshot' && (m as Snap).paused, 4000, 'paused');
  A.send({ t: 'acceptQuestion', qid: offer.qid });
  let openedWhilePaused = false;
  try {
    await A.waitFor((m) => m.t === 'question' && m.id === offer.qid, 800, 'accept-while-paused');
    openedWhilePaused = true;
  } catch {
    /* expected: ignored while paused */
  }
  check(!openedWhilePaused, 'accepting is ignored while the host has paused');
  host.send({ t: 'host:pause' }); // unpause
  await A.waitFor((m) => m.t === 'snapshot' && !(m as Snap).paused, 4000, 'unpaused');

  perch();
  A.send({ t: 'acceptQuestion', qid: offer.qid });
  const q = (await A.waitFor((m) => m.t === 'question' && m.id === offer.qid, 4000, 'question opens')) as Extract<
    ServerMessage,
    { t: 'question' }
  >;
  check(q.targetPlayerId === A.id, 'after accept, Alpha may answer');

  // the ghost (Bravo) tries to answer the team question with the CORRECT choice → rejected
  const correct = answers.get(q.text);
  check(correct !== undefined, `found the correct answer for "${q.text.slice(0, 24)}…"`);
  B.send({ t: 'answer', questionId: q.id, choice: correct ?? 0 });
  let ghostAnswered = false;
  try {
    await A.waitFor((m) => m.t === 'questionResult', 1200, 'ghost answer (should be ignored)');
    ghostAnswered = true;
  } catch {
    /* expected: the ghost's answer is rejected, the question stays open */
  }
  check(!ghostAnswered, "a ghost's team-question answer is rejected server-side");

  // Alpha answers correctly → personal coin bonus
  A.send({ t: 'answer', questionId: q.id, choice: correct ?? 0 });
  const res = (await A.waitFor((m) => m.t === 'questionResult', 4000, 'result')) as Extract<ServerMessage, { t: 'questionResult' }>;
  check(res.correct === true, 'Alpha answered correctly');
  check(res.answeredBy === 'Alpha', 'result credits the accepter');
  check(res.coinBonus === QUESTION_ACCEPT_BONUS, `correct answer reveals the +${QUESTION_ACCEPT_BONUS}🪙 accept bonus (got ${res.coinBonus})`);
  const afterCoins = (await A.waitFor(
    (m) => m.t === 'snapshot' && (m as Snap).players.find((p) => p.id === A.id)?.coins === QUESTION_ACCEPT_BONUS,
    4000,
    'coins credited',
  )) as Snap;
  check(afterCoins.players.find((p) => p.id === A.id)?.coins === QUESTION_ACCEPT_BONUS, 'the accept bonus is added to the accepter coins');

  host.close();
  A.close();
  B.close();
  console.log(`\nResult: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('GHOST-ACCEPT TEST ERROR:', e.message);
  process.exit(1);
});
