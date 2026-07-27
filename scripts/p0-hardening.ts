// P0 multiplayer hardening test. Every case here corresponds to a confirmed exploit
// from the 2026-07-27 security audit (see docs/superpowers/specs/…-roadmap-design.md §4).
//
// The headline: a student with devtools could kill the host process for the whole class
// with one line. This asserts the server survives that and every other malformed payload.
//
// Run a server WITHOUT the test escape hatches, then this script:
//   npm run server
//   npx tsx scripts/p0-hardening.ts
// (The movement-continuity check must be LIVE, so do NOT set VOXEL_TEST_NO_SPEED_CHECK.)

import { WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../src/shared/protocol';
import { ServerWorld } from '../src/server/ServerWorld';
import { ZombieAI } from '../src/server/ZombieAI';
import { MAX_MSGS_PER_SEC, MOVE_GRACE_SEC, CHAT_MIN_INTERVAL_SEC } from '../src/shared/gameRules';

const URL = 'ws://localhost:8888';
let pass = 0;
let fail = 0;
function check(cond: boolean, label: string): void {
  if (cond) (pass++, console.log(`  ✓ ${label}`));
  else (fail++, console.log(`  ✗ ${label}`));
}

type Snap = Extract<ServerMessage, { t: 'snapshot' }>;
type Welcome = Extract<ServerMessage, { t: 'welcome' }>;
type Inv = Extract<ServerMessage, { t: 'inventory' }>;

class Client {
  readonly ws: WebSocket;
  private readonly buf: ServerMessage[] = [];
  private waiter: { pred: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void } | null = null;
  constructor(query: string) {
    this.ws = new WebSocket(URL + query);
    this.ws.on('error', () => {
      /* a deliberately-closed socket must not reject the run */
    });
    this.ws.on('message', (data: Buffer) => {
      let m: ServerMessage;
      try {
        m = JSON.parse(data.toString()) as ServerMessage;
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
  /** Send a raw frame — the whole point is payloads the type system forbids. */
  raw(s: string): void {
    try {
      this.ws.send(s);
    } catch {
      /* ignore */
    }
  }
  count(pred: (m: ServerMessage) => boolean): number {
    return this.buf.filter(pred).length;
  }
  drain(): void {
    this.buf.length = 0;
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
  /** True when `pred` does NOT arrive within `ms` (the assertion is "this was rejected"). */
  async rejected(pred: (m: ServerMessage) => boolean, ms = 700): Promise<boolean> {
    try {
      await this.waitFor(pred, ms, 'rejection');
      return false;
    } catch {
      return true;
    }
  }
  close(): void {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Is the server still alive? A crash shows up as a dead ping. */
async function alive(c: Client, label: string): Promise<void> {
  const ts = Date.now();
  c.send({ t: 'ping', ts });
  try {
    await c.waitFor((m) => m.t === 'pong', 2500, 'pong');
    check(true, `server still alive after ${label}`);
  } catch {
    check(false, `server still alive after ${label}`);
  }
}

// ── unit: melee must be symmetric (a player on a pillar can't hit down either) ──
function testVerticalReach(): void {
  const world = new ServerWorld();
  const ai = new ZombieAI(world);
  ai.rng = () => 0;
  ai.beginWave(1, 100, 0);
  // spawning is trickled (spawnTimer starts at 0.5s) — step until one is actually in
  for (let i = 0; i < 60 && ai.count === 0; i++) ai.step(0.05, [], i * 0.05, () => {}, () => {}, () => {}, () => {});
  const z = ai.snapshot()[0];
  if (!z) {
    check(false, 'vertical reach: a zombie spawned to test against');
    return;
  }
  const [zx, zy, zz] = z.pos;
  // same height, in range → hits
  check(ai.attack(z.id, zx, zy, zz, 1, 0, 4) !== 'miss', 'melee lands on a zombie at the same height');
  // 6 blocks overhead (pillared) → must miss, exactly as the zombie cannot hit up
  check(ai.attack(z.id, zx, zy + 6, zz, 1, 0, 4) === 'miss', 'melee from a 6-block pillar MISSES (symmetric reach)');
}

async function main(): Promise<void> {
  console.log('P0 hardening test…');

  console.log(' [unit] combat reach');
  testVerticalReach();

  // ── connect: host + two survival players ──
  console.log(' [ws] connecting');
  const host = new Client('/?host=1');
  await host.opened();
  const hw = (await host.waitFor((m) => m.t === 'welcome', 4000, 'host welcome')) as Welcome;
  check(hw.role === 'host', 'first ?host=1 socket gets the host role');

  const A = new Client('/?token=p0-a');
  await A.opened();
  const aw = (await A.waitFor((m) => m.t === 'welcome', 4000, 'A welcome')) as Welcome;
  A.send({ t: 'join', code: aw.code, name: 'Alice', skin: 'classic' });
  await A.waitFor((m) => m.t === 'lobby' && m.players.some((p) => p.id === aw.playerId), 4000, 'A in lobby');

  const B = new Client('/?token=p0-b');
  await B.opened();
  const bw = (await B.waitFor((m) => m.t === 'welcome', 4000, 'B welcome')) as Welcome;
  B.send({ t: 'join', code: bw.code, name: 'Bob', skin: 'classic' });
  await B.waitFor((m) => m.t === 'lobby' && m.players.some((p) => p.id === bw.playerId), 4000, 'B in lobby');

  // ── 1) crash payloads: every one of these used to end the process for everyone ──
  console.log(' [1] malformed payload barrage');
  const barrage = [
    'null', // JSON.parse succeeds → msg.t threw
    '42',
    '"a string"',
    '[]',
    '[1,2,3]',
    '{}', // no `t`
    '{"t":null}',
    '{"t":123}',
    '{"t":"shop"}', // the headline crash: action undefined → action.kind threw
    '{"t":"shop","action":null}',
    '{"t":"shop","action":42}',
    '{"t":"shop","action":{}}', // no kind
    '{"t":"shop","action":{"kind":"dropWeapon","slot":"length"}}', // poison-crate path
    '{"t":"shop","action":{"kind":"dropWeapon","slot":"__proto__"}}',
    '{"t":"shop","action":{"kind":"sellWeapon","slot":-1}}',
    '{"t":"shop","action":{"kind":"upgradeWeapon","slot":9999}}',
    '{"t":"shop","action":{"kind":"setActiveWeapon","slot":"0"}}',
    '{"t":"shop","action":{"kind":"buyWeapon","weapon":"__proto__"}}',
    '{"t":"move"}',
    '{"t":"move","pos":null,"yaw":0,"pitch":0}',
    '{"t":"move","pos":[1,2],"yaw":0,"pitch":0}',
    '{"t":"move","pos":["a","b","c"],"yaw":0,"pitch":0}',
    '{"t":"break"}',
    '{"t":"place"}',
    '{"t":"place","x":null,"y":null,"z":null,"id":null}',
    '{"t":"useItem"}',
    '{"t":"useItem","item":42}',
    '{"t":"useItem","item":"nonsense"}',
    '{"t":"attack","targetId":"NaN"}',
    '{"t":"pickupDrop","dropId":"x"}',
    '{"t":"answer","questionId":"x","choice":{}}',
    '{"t":"acceptQuestion","qid":null}',
    '{"t":"chat","text":123}',
    '{"t":"chat"}',
    '{"t":"host:kick","playerId":null}',
    '{"t":"voteSkip"}',
    '{"t":"unknown-message-type"}',
    'not json at all',
    '',
  ];
  for (const p of barrage) A.raw(p);
  await sleep(400);
  await alive(A, 'the malformed payload barrage');
  await alive(host, 'the barrage (host socket)');

  // ── 1b) chat must keep working in the LOBBY (the throttle used the frozen sim clock,
  //        which never advances outside a running wave → one message per client, ever) ──
  console.log(' [1b] chat throttle uses wall-clock time');
  A.drain();
  for (let i = 0; i < 4; i++) {
    A.send({ t: 'chat', text: `lobby hello ${i}` });
    await sleep(CHAT_MIN_INTERVAL_SEC * 1000 + 150);
  }
  check(A.count((m) => m.t === 'chat') >= 3, 'chat keeps working in the lobby (not one message per client, ever)');

  // ── 2) start a game; block edits are reach-limited now ──
  console.log(' [2] edit reach + integer coords');
  host.send({ t: 'host:start' });
  await A.waitFor((m) => m.t === 'inventory', 4000, 'A starting inventory');
  const snap0 = (await A.waitFor(
    (m) => m.t === 'snapshot' && m.phase === 'build' && m.players.some((p) => p.id === aw.playerId),
    6000,
    'build phase',
  )) as Snap;
  const pos = snap0.players.find((p) => p.id === aw.playerId)!.pos;
  const px = Math.floor(pos[0]);
  const py = Math.floor(pos[1]);
  const pz = Math.floor(pos[2]);

  // far away: previously anyone could build/dig anywhere in the 128×128 arena from anywhere
  A.drain();
  A.send({ t: 'place', x: px + 40, y: py, z: pz + 40, id: 0 });
  check(await A.rejected((m) => m.t === 'blockSet' && m.x === px + 40), 'place 56 blocks away is REJECTED (reach)');

  A.send({ t: 'break', x: px + 40, y: py - 1, z: pz + 40 });
  check(await A.rejected((m) => m.t === 'blockSet' && m.x === px + 40), 'break 56 blocks away is REJECTED (reach)');

  // fractional coords used to mint permanent phantom edits replayed to every joiner
  A.send({ t: 'place', x: px + 1.5, y: py, z: pz, id: 0 });
  check(await A.rejected((m) => m.t === 'blockSet' && m.x === px + 1.5), 'fractional place coords are REJECTED');

  A.send({ t: 'place', x: px + 100000, y: py, z: pz, id: 0 });
  check(await A.rejected((m) => m.t === 'blockSet' && m.x === px + 100000), 'far out-of-arena place is REJECTED');

  // …and a normal, in-reach placement still works
  A.send({ t: 'place', x: px + 2, y: py, z: pz, id: 0 });
  const ok = (await A.waitFor(
    (m) => m.t === 'blockSet' && m.x === px + 2 && m.y === py && m.z === pz,
    4000,
    'in-reach place',
  )) as Extract<ServerMessage, { t: 'blockSet' }>;
  check(ok.id !== 0, 'an in-reach place still works (barricade placed)');

  // ── 3) no poison weapon crate reached the world from the bogus dropWeapon payloads ──
  console.log(' [3] weapon crate integrity');
  const dropSnap = (await A.waitFor((m) => m.t === 'snapshot', 4000, 'snapshot')) as Snap;
  const badCrate = dropSnap.drops.some(
    (d) => d.kind === 'weapon' && (typeof d.wType !== 'string' || !Number.isInteger(d.wLevel)),
  );
  check(!badCrate, 'no malformed weapon crate exists in the world (bogus dropWeapon slots spawned nothing)');

  // ── 3b) the free starting weapon must refund nothing (it was never bought) ──
  console.log(' [3b] sell refund tracks actual spend');
  A.drain();
  A.send({ t: 'shop', action: { kind: 'sellWeapon', slot: 0 } });
  const sold = (await A.waitFor((m) => m.t === 'inventory', 4000, 'inventory after selling the starter')) as Inv;
  check(sold.coins === 0, `selling the free starting sword refunds nothing (coins ${sold.coins})`);

  // ── 4) replaying `join` must not wipe the prep skip-vote tally ──
  console.log(' [4] skip-vote integrity');
  A.send({ t: 'voteSkip', ready: true });
  const voted = (await A.waitFor((m) => m.t === 'snapshot' && m.skipVotes >= 1, 4000, 'vote registered')) as Snap;
  check(voted.skipVotes === 1 && voted.skipNeeded === 2, `vote tally is ${voted.skipVotes}/${voted.skipNeeded}`);
  B.send({ t: 'join', code: bw.code, name: 'Bob', skin: 'classic' }); // replay
  await sleep(300);
  A.drain(); // only a snapshot produced AFTER the replay proves anything
  const afterRejoin = (await A.waitFor((m) => m.t === 'snapshot', 4000, 'snapshot after join replay')) as Snap;
  check(afterRejoin.skipVotes === 1, 'replaying join does NOT clear everyone\'s skip vote');
  check(afterRejoin.phase === 'build', 'still in prep (the vote was not unanimous)');

  // ── 5) pause must block EVERY game-advancing intent, not just the old block-list ──
  console.log(' [5] pause guard');
  host.send({ t: 'host:pause' });
  await A.waitFor((m) => m.t === 'snapshot' && m.paused === true, 4000, 'paused');
  A.drain(); // discard everything that predates the pause
  B.send({ t: 'voteSkip', ready: true }); // would now be unanimous → used to start the wave
  A.send({ t: 'shop', action: { kind: 'buyConsumable', item: 'barricade' } });
  check(await A.rejected((m) => m.t === 'inventory', 800), 'shop while paused is ignored');
  const pausedSnap = (await A.waitFor((m) => m.t === 'snapshot', 4000, 'snapshot while paused')) as Snap;
  check(pausedSnap.phase === 'build', 'voteSkip while paused does NOT start the wave');
  host.send({ t: 'host:pause' }); // resume
  await A.waitFor((m) => m.t === 'snapshot' && m.paused === false, 4000, 'resumed');
  B.send({ t: 'voteSkip', ready: false }); // stand down so prep continues

  // ── 6) movement is no longer trusted verbatim ──
  console.log(' [6] movement continuity');
  A.drain();
  const before = (await A.waitFor((m) => m.t === 'snapshot', 4000, 'pre-teleport snapshot')) as Snap;
  const p0 = before.players.find((p) => p.id === aw.playerId)!.pos;
  A.send({ t: 'move', pos: [p0[0] + 55, p0[1], p0[2] + 55], yaw: 0, pitch: 0, anim: '' });
  let corrected = false;
  try {
    await A.waitFor((m) => m.t === 'correction', 2000, 'teleport correction');
    corrected = true;
  } catch {
    /* recorded below */
  }
  check(corrected, 'a 78-block teleport is rubber-banded (correction sent)');
  const after = (await A.waitFor((m) => m.t === 'snapshot', 4000, 'post-teleport snapshot')) as Snap;
  const p1 = after.players.find((p) => p.id === aw.playerId)!.pos;
  check(Math.hypot(p1[0] - p0[0], p1[2] - p0[2]) < 10, 'the teleported position was NOT applied');

  // A correction opens a MOVE_GRACE_SEC window during which the continuity check is
  // skipped (so the client can resync). Wait it out, or every assertion below would pass
  // for the wrong reason.
  await sleep(MOVE_GRACE_SEC * 1000 + 300);

  // walking normally still works
  A.drain(); // the grace wait above filled the buffer with pre-walk snapshots
  A.send({ t: 'move', pos: [p0[0] + 1, p0[1], p0[2]], yaw: 0, pitch: 0, anim: '' });
  await sleep(400);
  const walked = (await A.waitFor((m) => m.t === 'snapshot', 4000, 'walk snapshot')) as Snap;
  const p2 = walked.players.find((p) => p.id === aw.playerId)!.pos;
  check(Math.abs(p2[0] - (p0[0] + 1)) < 0.001, 'a normal 1-block step is still accepted');

  // …and so does FALLING. The client caps falls at 55 blocks/sec, so a 250 ms lag spike
  // mid-fall covers ~13 blocks — a single combined-axis speed budget would have rubber-
  // banded that legitimate player back up into the air.
  A.drain();
  await sleep(250);
  A.send({ t: 'move', pos: [p2[0], p2[1] - 12, p2[2]], yaw: 0, pitch: 0, anim: '' });
  check(await A.rejected((m) => m.t === 'correction', 700), 'a fast FALL during a lag spike is NOT rubber-banded');
  A.drain(); // snapshots buffered during the wait may predate the move being applied
  const fell = (await A.waitFor((m) => m.t === 'snapshot', 4000, 'fall snapshot')) as Snap;
  const p3 = fell.players.find((p) => p.id === aw.playerId)!.pos;
  check(Math.abs(p3[1] - (p2[1] - 12)) < 0.001, 'the fallen position was applied');

  // a teleport straight UP is still caught — the generous budget is DOWNWARD only.
  // Send a no-op move first so the travel budget is measured from ~now (it grows with the
  // gap since the last accepted move, so an unpaced test would be flaky).
  A.drain();
  A.send({ t: 'move', pos: [p3[0], p3[1], p3[2]], yaw: 0, pitch: 0, anim: '' });
  A.send({ t: 'move', pos: [p3[0], p3[1] + 30, p3[2]], yaw: 0, pitch: 0, anim: '' });
  let upCorrected = false;
  try {
    await A.waitFor((m) => m.t === 'correction', 1500, 'upward teleport correction');
    upCorrected = true;
  } catch {
    /* recorded below */
  }
  check(upCorrected, 'a 30-block teleport UPWARD is still rubber-banded');

  // A rejected move must NOT buy amnesty. The correction grace exists for teleports the
  // SERVER performs; arming it on rejection made the whole check self-disarming — send one
  // bad move, then any position at all was accepted for the next 1.5 s.
  A.drain();
  const anchor = (await A.waitFor((m) => m.t === 'snapshot', 4000, 'anchor snapshot')) as Snap;
  const pa = anchor.players.find((p) => p.id === aw.playerId)!.pos;
  A.send({ t: 'move', pos: [99999, pa[1], pa[2]], yaw: 0, pitch: 0, anim: '' }); // out of arena → rejected
  A.send({ t: 'move', pos: [pa[0] + 50, pa[1], pa[2] + 50], yaw: 0, pitch: 0, anim: '' }); // must ALSO be rejected
  await sleep(500);
  A.drain();
  const afterAmnesty = (await A.waitFor((m) => m.t === 'snapshot', 4000, 'post-amnesty snapshot')) as Snap;
  const pb = afterAmnesty.players.find((p) => p.id === aw.playerId)!.pos;
  check(
    Math.hypot(pb[0] - pa[0], pb[2] - pa[2]) < 10,
    'a rejected move does NOT open a free-teleport window for the next one',
  );

  // ── 7) message flood is throttled, and the server stays up ──
  console.log(' [7] rate limiting');
  A.drain();
  const blast = MAX_MSGS_PER_SEC * 4;
  for (let i = 0; i < blast; i++) A.send({ t: 'ping', ts: i });
  await sleep(1200);
  const pongs = A.count((m) => m.t === 'pong');
  check(pongs < blast, `flood of ${blast} messages was throttled (${pongs} answered)`);
  await alive(A, 'the message flood');

  // ── 8) chat is throttled and type-checked ──
  console.log(' [8] chat');
  A.drain();
  for (let i = 0; i < 20; i++) A.send({ t: 'chat', text: `spam ${i}` });
  await sleep(800);
  const chats = A.count((m) => m.t === 'chat');
  check(chats > 0 && chats < 20, `chat flood throttled (${chats}/20 broadcast)`);

  // ── 9) the room enforces its player cap / per-machine socket cap ──
  console.log(' [9] connection caps');
  const extras: Client[] = [];
  let refused = 0;
  for (let i = 0; i < 12; i++) {
    const c = new Client(`/?token=p0-flood-${i}`);
    extras.push(c);
    try {
      await c.opened();
      const got = await Promise.race([
        c.waitFor((m) => m.t === 'welcome' || m.t === 'error', 1500, 'welcome/error'),
        sleep(1600).then(() => null),
      ]);
      if (!got || got.t === 'error') refused++;
    } catch {
      refused++;
    }
  }
  check(refused > 0, `opening 12 extra sockets from one machine was capped (${refused} refused)`);
  for (const c of extras) c.close();

  // ── 10) losing must leave a room the host can restart ──
  console.log(' [10] defeat → restartable');
  host.drain();
  host.send({ t: 'host:end' });
  const over = await host.waitFor((m) => m.t === 'gameOver', 6000, 'gameOver');
  check(over.t === 'gameOver', 'host:end produces gameOver');
  const endedLobby = (await host.waitFor((m) => m.t === 'lobby', 4000, 'post-end lobby')) as Extract<
    ServerMessage,
    { t: 'lobby' }
  >;
  check(endedLobby.phase === 'ended', 'the room reports the ended phase after a loss');
  // and it must STAY ended — the bug was stepPhase running endWave→enterBuild underneath
  // endGame, resurrecting a dead room whose Start button no longer worked
  host.drain();
  await sleep(1200);
  check(
    host.count((m) => (m.t === 'snapshot' || m.t === 'lobby') && m.phase === 'build') === 0,
    'the room does NOT silently re-enter build after the game ends',
  );
  host.send({ t: 'host:start' });
  const restarted = (await host.waitFor((m) => m.t === 'snapshot' && m.phase === 'build', 6000, 'restart')) as Snap;
  check(restarted.phase === 'build', 'the host can start a new game after a defeat');
  check(restarted.paused === false, 'a fresh game is never born paused');

  // ── 11) after everything, the process is still serving ──
  await alive(host, 'the whole run');
  const finalInv = (await A.waitFor((m) => m.t === 'inventory', 6000, 'inventory after restart')) as Inv;
  check(finalInv.inv.weapons.length >= 1, 'players still receive a valid starting loadout');

  // ── 12) a wifi drop reconnects to the SAME slot even while the old socket looks alive ──
  // There is no ws heartbeat, so a dead-but-not-closed socket still reports `connected`.
  // Refusing the reattach in that window silently handed the student a fresh identity
  // (0 coins, starting loadout) and left a phantom slot blocking the prep skip vote.
  console.log(' [12] reconnect over a half-open socket');
  const A2 = new Client('/?token=p0-a'); // same token, A is still open
  await A2.opened();
  const aw2 = (await A2.waitFor((m) => m.t === 'welcome', 4000, 'reconnect welcome')) as Welcome;
  check(aw2.playerId === aw.playerId, `reconnect reclaims the same slot (${aw2.playerId} === ${aw.playerId})`);

  // ── 13) the host role must not be stealable during a blip ──
  console.log(' [13] host role is not stealable');
  host.close();
  await sleep(600); // well inside HOST_ABANDON_SEC
  const thief = new Client('/?host=1&token=p0-thief');
  await thief.opened();
  const tw = (await thief.waitFor((m) => m.t === 'welcome', 4000, 'thief welcome')) as Welcome;
  check(tw.role === 'player', `a new ?host=1 socket during a host blip gets '${tw.role}', not host`);
  thief.close();

  await sleep(300);
  A.close();
  A2.close();
  B.close();

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('FATAL:', (e as Error).message);
  process.exit(1);
});
