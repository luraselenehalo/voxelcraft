// Headless M4 integration smoke test. Connects a host + a player over real
// WebSockets to a running server (npm run server on :8888), fast-forwards every
// phase with host:skip, answers each quiz, collects an airdrop, and asserts the
// full build→wave→question loop reaches victory. Run: npx tsx scripts/m4-smoke.ts

import { WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../src/shared/protocol';
import { MAX_WAVE } from '../src/shared/gameRules';

const URL = 'ws://localhost:8888';
let pass = 0;
let fail = 0;
function check(cond: boolean, label: string): void {
  if (cond) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    console.log(`  ✗ ${label}`);
  }
}

// A WS wrapper that buffers every message from the moment the socket is created,
// so messages sent immediately on connect (e.g. `welcome`) are never missed.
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
      } else {
        this.buf.push(m);
      }
    });
  }

  opened(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
  }

  send(msg: ClientMessage): void {
    this.ws.send(JSON.stringify(msg));
  }

  waitFor(pred: (m: ServerMessage) => boolean, ms = 4000, label = ''): Promise<ServerMessage> {
    const i = this.buf.findIndex(pred); // already buffered?
    if (i >= 0) return Promise.resolve(this.buf.splice(i, 1)[0]!);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        reject(new Error(`timeout waiting for ${label}`));
      }, ms);
      this.waiter = {
        pred,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
      };
    });
  }

  close(): void {
    this.ws.close();
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  console.log('M4 smoke test — connecting host + player…');
  // host (teacher) connects first, as in the real flow, before any student joins
  const host = new Client('/?host=1');
  await host.opened();
  const hostWelcome = (await host.waitFor((m) => m.t === 'welcome', 4000, 'host welcome')) as Extract<
    ServerMessage,
    { t: 'welcome' }
  >;
  const player = new Client('/');
  await player.opened();
  const playerWelcome = (await player.waitFor((m) => m.t === 'welcome', 4000, 'player welcome')) as Extract<
    ServerMessage,
    { t: 'welcome' }
  >;
  check(hostWelcome.role === 'host', 'host gets host role');
  check(playerWelcome.role === 'player', 'second connection is a player');
  const code = playerWelcome.code;
  const myId = playerWelcome.playerId;

  player.send({ t: 'join', code, name: 'Tester', skin: 'classic' });
  await player.waitFor((m) => m.t === 'lobby' && m.players.some((p) => p.id === myId), 4000, 'player in lobby');

  // start the game
  host.send({ t: 'host:start' });
  const startInv = (await player.waitFor((m) => m.t === 'inventory', 4000, 'starting inventory')) as Extract<
    ServerMessage,
    { t: 'inventory' }
  >;
  check(startInv.inv.barricades > 0, `starts with ${startInv.inv.barricades} barricades`);
  check(
    startInv.inv.weapons.length === 1 && startInv.inv.weapons[0]!.type === 'sword' && startInv.inv.weapons[0]!.level === 1,
    'starts with a level-1 sword',
  );
  check(startInv.coins === 0, 'starts with 0 coins');
  await player.waitFor((m) => m.t === 'snapshot' && m.phase === 'build' && m.wave === 1, 4000, 'build phase');
  check(true, 'host:start → build phase (wave 1)');

  let pickupTested = false;

  // play all waves: skip build→wave, skip wave→question, answer, collect reward
  for (let wave = 1; wave <= MAX_WAVE; wave++) {
    host.send({ t: 'host:skip' }); // build → wave
    await player.waitFor((m) => m.t === 'snapshot' && m.phase === 'wave' && m.wave === wave, 4000, `wave ${wave}`);
    host.send({ t: 'host:skip' }); // wave → question (opt-in: an accept prompt comes first)
    const offer = (await player.waitFor((m) => m.t === 'questionOffer', 4000, `wave ${wave} offer`)) as Extract<
      ServerMessage,
      { t: 'questionOffer' }
    >;
    if (wave === 1) check(offer.targetPlayerId === myId, 'the only player is offered the question');
    player.send({ t: 'acceptQuestion', qid: offer.qid }); // accept → the real question opens
    const q = (await player.waitFor((m) => m.t === 'question' && m.id === offer.qid, 4000, `wave ${wave} question`)) as Extract<
      ServerMessage,
      { t: 'question' }
    >;
    if (wave === 1) {
      check(q.targetPlayerId === myId, 'the accepter answers');
      check(q.choices.length === 4, 'question has 4 choices');
    }
    player.send({ t: 'answer', questionId: q.id, choice: 0 });
    const res = (await player.waitFor((m) => m.t === 'questionResult', 4000, `wave ${wave} result`)) as Extract<
      ServerMessage,
      { t: 'questionResult' }
    >;
    if (wave === 1) check(res.rewardTier >= 1, 'an answer yields a reward tier');

    // first reward: prove airdrop pickup grows the inventory
    if (!pickupTested) {
      const snap = (await player.waitFor(
        (m) => m.t === 'snapshot' && m.drops.length > 0,
        4000,
        'airdrop crates spawned',
      )) as Extract<ServerMessage, { t: 'snapshot' }>;
      check(snap.drops.length > 0, `${snap.drops.length} airdrop crate(s) dropped`);
      const drop = snap.drops[0]!;
      player.send({ t: 'move', pos: drop.pos, yaw: 0, pitch: 0, anim: '' }); // walk onto it
      await sleep(60);
      player.send({ t: 'pickupDrop', dropId: drop.id });
      const inv2 = (await player.waitFor((m) => m.t === 'inventory', 4000, 'inventory after pickup')) as Extract<
        ServerMessage,
        { t: 'inventory' }
      >;
      const before = startInv.inv;
      const a = inv2.inv;
      const wlvl = (inv: typeof a): number => inv.weapons.reduce((s, w) => s + w.level, 0);
      const grew =
        a.barricades > before.barricades ||
        a.potions > before.potions ||
        a.repairKits > before.repairKits ||
        wlvl(a) > wlvl(before);
      check(grew, `collecting the ${drop.kind} crate grants an item`);
      pickupTested = true;
    }

    if (wave < MAX_WAVE) {
      await player.waitFor(
        (m) => m.t === 'snapshot' && m.phase === 'build' && m.wave === wave + 1,
        5000,
        `wave ${wave + 1} build`,
      );
    }
  }

  // after the last wave's question, the team wins
  const over = (await host.waitFor((m) => m.t === 'gameOver', 5000, 'game over')) as Extract<
    ServerMessage,
    { t: 'gameOver' }
  >;
  check(over.stats.victory === true, 'clearing all waves → victory');

  host.close();
  player.close();
  console.log(`\nResult: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('SMOKE TEST ERROR:', e.message);
  process.exit(1);
});
