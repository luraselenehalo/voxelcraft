// M5 death/ghost test. A player who reaches 0 HP becomes a ghost (dead=true), gets
// solo bonus questions while dead, and respawns with only the starting loadout when
// the wave ends. Run a server first, then: npx tsx scripts/m4-death.ts

import { WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../src/shared/protocol';
import { STARTING_LOADOUT } from '../src/shared/gameRules';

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
  /** Most recent buffered message matching pred (without consuming), else null. */
  peekLast<T extends ServerMessage>(pred: (m: ServerMessage) => boolean): T | null {
    for (let i = this.buf.length - 1; i >= 0; i--) if (pred(this.buf[i]!)) return this.buf[i] as T;
    return null;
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
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

type Snap = Extract<ServerMessage, { t: 'snapshot' }>;

async function main(): Promise<void> {
  console.log('M4/M5 death → ghost → respawn test…');
  const host = new Client('/?host=1&token=tok-dh');
  await host.opened();
  await host.waitFor((m) => m.t === 'welcome', 4000, 'host welcome');
  const player = new Client('/?token=tok-dp');
  await player.opened();
  const w = (await player.waitFor((m) => m.t === 'welcome')) as Extract<ServerMessage, { t: 'welcome' }>;
  const myId = w.playerId;
  player.send({ t: 'join', code: w.code, name: 'Victim', skin: 'classic' });
  await player.waitFor((m) => m.t === 'lobby' && m.players.some((p) => p.id === myId), 4000, 'lobby');

  host.send({ t: 'host:start' });
  const inv0 = (await player.waitFor((m) => m.t === 'inventory')) as Extract<ServerMessage, { t: 'inventory' }>;
  // block edits are reach-checked server-side → place next to where we actually are
  const bsnap = (await player.waitFor(
    (m) => m.t === 'snapshot' && m.phase === 'build' && m.players.some((p) => p.id === myId),
    4000,
    'build',
  )) as Extract<ServerMessage, { t: 'snapshot' }>;
  const mePos = bsnap.players.find((p) => p.id === myId)!.pos;

  // change inventory before death (place a barricade: 24 → 23) to prove respawn resets it
  player.send({ t: 'place', x: Math.floor(mePos[0]) + 2, y: Math.floor(mePos[1]), z: Math.floor(mePos[2]), id: 0 });
  await player.waitFor((m) => m.t === 'inventory', 4000, 'inv after place');

  // stand on a zombie until it kills us. Require seeing the player ALIVE first, so a
  // stale buffered "dead" snapshot (from a previous death) can't false-positive — this
  // guarantees a REAL death transition (and an accurate death count for the CSV).
  // Glue onto the NEAREST zombie each tick (server runs with VOXEL_TEST_ALWAYS_CHASE so
  // whatever we sit on commits to us and melees us to death). Staying glued keeps us in
  // its chase range, so it never reverts to the base.
  const killSelf = async (): Promise<boolean> => {
    let sawAlive = false;
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const snap = (await player.waitFor((m) => m.t === 'snapshot', 6000, 'snapshot while dying')) as Snap;
      const me = snap.players.find((p) => p.id === myId);
      if (!me) continue;
      if (!me.dead) sawAlive = true;
      else if (sawAlive) return true; // died for real, after being observed alive
      if (snap.zombies.length > 0) {
        let zn = snap.zombies[0]!;
        let best = Infinity;
        for (const z of snap.zombies) {
          const d = (z.pos[0] - me.pos[0]) ** 2 + (z.pos[2] - me.pos[2]) ** 2;
          if (d < best) ((best = d), (zn = z));
        }
        player.send({ t: 'move', pos: zn.pos, yaw: 0, pitch: 0, anim: '' }); // hug the nearest; it melees us
      }
    }
    return false;
  };

  host.send({ t: 'host:skip' }); // build → wave (zombies spawn)
  await player.waitFor((m) => m.t === 'snapshot' && m.phase === 'wave', 4000, 'wave');
  check(await killSelf(), 'player HP reached 0 → became a ghost (dead=true)');

  // ghost gets a solo bonus question
  const bonusQ = (await player.waitFor((m) => m.t === 'question' && m.bonus === true, 12000, 'ghost bonus question')) as Extract<
    ServerMessage,
    { t: 'question' }
  >;
  check(bonusQ.bonus === true && bonusQ.targetPlayerId === myId, 'ghost is offered a bonus question');
  player.send({ t: 'answer', questionId: bonusQ.id, choice: bonusQ.choices.findIndex(() => true) });
  const bonusRes = (await player.waitFor((m) => m.t === 'questionResult' && m.bonus === true, 4000, 'bonus result')) as Extract<
    ServerMessage,
    { t: 'questionResult' }
  >;
  check(bonusRes.bonus === true, 'ghost bonus question resolves (repairs base when correct)');

  // a ghost cannot interact (place is rejected → no new inventory message arrives)
  player.send({ t: 'place', x: 6, y: 41, z: 6, id: 0 });
  let ghostBlocked = true;
  try {
    await player.waitFor((m) => m.t === 'inventory', 800, 'ghost place (should be rejected)');
    ghostBlocked = false;
  } catch {
    /* expected: no inventory change */
  }
  check(ghostBlocked, 'ghost cannot place blocks');

  // wave ends → the dead player respawns at the NEXT prep (the question phase is skipped
  // here because the only player is a ghost, so there's nobody alive to ask)
  host.send({ t: 'host:skip' }); // wave → (no-one alive to ask) → next prep, respawn
  const invR = (await player.waitFor((m) => m.t === 'inventory', 4000, 'inventory on respawn')) as Extract<
    ServerMessage,
    { t: 'inventory' }
  >;
  check(invR.inv.barricades === STARTING_LOADOUT.barricades, 'respawn restores the starting loadout (barricades reset)');
  const aliveSnap = (await player.waitFor(
    (m) => m.t === 'snapshot' && m.phase === 'build' && !!m.players.find((p) => p.id === myId && !p.dead),
    5000,
    'alive again at next prep',
  )) as Snap;
  check(!aliveSnap.players.find((p) => p.id === myId)?.dead, 'player respawns for the next prep (death cost = the played wave)');

  // ── fix A: die again, lose the game while a ghost, then replay → must NOT stay a ghost ──
  // (we're already in the wave-2 prep after respawning above)
  host.send({ t: 'host:skip' }); // build → wave 2
  await player.waitFor((m) => m.t === 'snapshot' && m.phase === 'wave', 4000, 'wave 2');
  check(await killSelf(), 'player died again (ghost) during wave 2');
  host.send({ t: 'host:end' }); // base lost while we are a ghost
  await player.waitFor((m) => m.t === 'gameOver', 4000, 'game over (defeat)');
  host.send({ t: 'host:start' }); // play again
  const replayAlive = (await player.waitFor(
    (m) => m.t === 'snapshot' && m.phase === 'build' && !!m.players.find((p) => p.id === myId),
    5000,
    'replay build',
  )) as Snap;
  check(!replayAlive.players.find((p) => p.id === myId)?.dead, 'replaying after a loss does NOT leave the player stuck as a ghost');
  void inv0;

  host.close();
  player.close();
  console.log(`\nResult: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('DEATH TEST ERROR:', e.message);
  process.exit(1);
});
