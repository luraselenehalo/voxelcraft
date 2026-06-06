// Pass 2 anti-tower test. A player pillars up on placed blocks (out of melee reach);
// a zombie that can't reach them smashes a PLAYER-PLACED block (FX event + blockSet).
// Confirms zombies break placed blocks (not terrain): the broken cell is a pillar cell.
// Run a server (npm run server) first, then: npx tsx scripts/p2-zombie-break.ts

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

async function main(): Promise<void> {
  console.log('Pass 2 anti-tower (zombie breaks placed blocks) test…');
  const host = new Client('/?host=1&token=tok-zb-h');
  await host.opened();
  await host.waitFor((m) => m.t === 'welcome', 4000, 'host welcome');
  const player = new Client('/?token=tok-zb-p');
  await player.opened();
  const w = (await player.waitFor((m) => m.t === 'welcome')) as Extract<ServerMessage, { t: 'welcome' }>;
  const myId = w.playerId;
  player.send({ t: 'join', code: w.code, name: 'Pillar', skin: 'classic' });
  await player.waitFor((m) => m.t === 'lobby' && m.players.some((p) => p.id === myId), 4000, 'lobby');

  host.send({ t: 'host:start' });
  await player.waitFor((m) => m.t === 'inventory', 4000, 'inventory');
  const prep = (await player.waitFor((m) => m.t === 'snapshot' && m.phase === 'build', 4000, 'prep')) as Snap;
  const me = prep.players.find((p) => p.id === myId)!;
  const px = Math.floor(me.pos[0]);
  const pz = Math.floor(me.pos[2]);
  const y0 = Math.floor(me.pos[1]); // air cell at the feet

  // build a 2-tall pillar of placed blocks and perch on top (feet 2 blocks above ground)
  const pillarCells = [
    { x: px, y: y0, z: pz },
    { x: px, y: y0 + 1, z: pz },
  ];
  for (const c of pillarCells) {
    player.send({ t: 'place', x: c.x, y: c.y, z: c.z, id: 0 });
    await player.waitFor((m) => m.t === 'blockSet' && m.x === c.x && m.y === c.y && m.z === c.z, 3000, `place ${c.y}`);
  }
  const standY = y0 + 2; // on top of the upper pillar block
  const perch = (): void => player.send({ t: 'move', pos: [px + 0.5, standY, pz + 0.5], yaw: 0, pitch: 0, anim: '' });
  perch();

  host.send({ t: 'host:skip' }); // prep → wave (zombies spawn and path to the pillared player)
  await player.waitFor((m) => m.t === 'snapshot' && m.phase === 'wave', 5000, 'wave');

  // keep perched; wait for a zombie to smash one of the pillar (placed) blocks
  const deadline = Date.now() + 60000;
  let broken: { x: number; y: number; z: number } | null = null;
  let sawBlockSet = false;
  while (Date.now() < deadline && !broken) {
    perch(); // hold position (supported on the pillar → no anti-fly)
    const m = await player
      .waitFor(
        (mm) =>
          (mm.t === 'event' && mm.kind === 'blockBreak') ||
          (mm.t === 'blockSet' && mm.id === 0 && pillarCells.some((c) => c.x === mm.x && c.y === mm.y && c.z === mm.z)),
        4000,
        'blockBreak/blockSet',
      )
      .catch(() => null);
    if (!m) continue;
    if (m.t === 'blockSet') {
      sawBlockSet = true;
    } else if (m.t === 'event') {
      const d = (m as Extract<ServerMessage, { t: 'event' }>).data as { x: number; y: number; z: number };
      if (pillarCells.some((c) => c.x === d.x && c.y === d.y && c.z === d.z)) broken = d;
    }
  }

  check(!!broken, 'a zombie smashed a player-placed pillar block (blockBreak FX event)');
  check(sawBlockSet, 'the smashed block was cleared to air for everyone (blockSet)');

  void sleep;
  host.close();
  player.close();
  console.log(`\nResult: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('ZOMBIE-BREAK TEST ERROR:', e.message);
  process.exit(1);
});
