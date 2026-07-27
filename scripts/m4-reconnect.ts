// M4 reconnect test. Verifies that a player who drops mid-game and reconnects with
// the same token reclaims the SAME slot with inventory/identity preserved (a wifi
// blip must not wipe earned progress). Run a server first, then:
//   npx tsx scripts/m4-reconnect.ts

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
  ws: WebSocket;
  private readonly buf: ServerMessage[] = [];
  private waiter: { pred: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void } | null = null;
  constructor(private readonly query: string) {
    this.ws = new WebSocket(BASE + query);
    this.attach();
  }
  private attach(): void {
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
  /** Drop the socket and open a NEW one on the same URL (same token) — a reconnect. */
  async reconnect(): Promise<void> {
    this.ws.removeAllListeners();
    this.ws.close();
    await new Promise((r) => setTimeout(r, 700)); // let the server process leave()
    this.buf.length = 0;
    this.ws = new WebSocket(BASE + this.query);
    this.attach();
    await this.opened();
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

async function main(): Promise<void> {
  console.log('M4 reconnect test…');
  const host = new Client('/?host=1&token=tok-host');
  await host.opened();
  await host.waitFor((m) => m.t === 'welcome', 4000, 'host welcome');

  const player = new Client('/?token=tok-player');
  await player.opened();
  const w1 = (await player.waitFor((m) => m.t === 'welcome')) as Extract<ServerMessage, { t: 'welcome' }>;
  const originalId = w1.playerId;
  player.send({ t: 'join', code: w1.code, name: 'Reconnector', skin: 'classic' });
  await player.waitFor((m) => m.t === 'lobby' && m.players.some((p) => p.id === originalId), 4000, 'lobby');

  host.send({ t: 'host:start' });
  await player.waitFor((m) => m.t === 'inventory', 4000, 'starting inventory');
  // block edits are reach-checked server-side → place next to where we actually are
  const bsnap = (await player.waitFor(
    (m) => m.t === 'snapshot' && m.phase === 'build' && m.players.some((p) => p.id === originalId),
    4000,
    'build phase',
  )) as Extract<ServerMessage, { t: 'snapshot' }>;
  const mePos = bsnap.players.find((p) => p.id === originalId)!.pos;

  // change the inventory so we can prove it survives: place a barricade (24 -> 23)
  player.send({ t: 'place', x: Math.floor(mePos[0]) + 2, y: Math.floor(mePos[1]), z: Math.floor(mePos[2]), id: 0 });
  const inv1 = (await player.waitFor((m) => m.t === 'inventory', 4000, 'inventory after place')) as Extract<
    ServerMessage,
    { t: 'inventory' }
  >;
  const expected = STARTING_LOADOUT.barricades - 1;
  check(inv1.inv.barricades === expected, `placed a barricade → barricades = ${inv1.inv.barricades}`);

  // drop + reconnect with the SAME token
  await player.reconnect();
  const w2 = (await player.waitFor((m) => m.t === 'welcome', 4000, 'welcome after reconnect')) as Extract<
    ServerMessage,
    { t: 'welcome' }
  >;
  check(w2.playerId === originalId, `reconnect reclaims the same slot (id ${w2.playerId})`);
  // NetClient re-sends join on reconnect; mirror that
  player.send({ t: 'join', code: w2.code, name: 'Reconnector', skin: 'classic' });
  const inv2 = (await player.waitFor((m) => m.t === 'inventory', 4000, 'inventory after reconnect')) as Extract<
    ServerMessage,
    { t: 'inventory' }
  >;
  check(inv2.inv.barricades === expected, `inventory preserved across reconnect (barricades = ${inv2.inv.barricades})`);

  // a different token gets a fresh slot (sanity)
  const other = new Client('/?token=tok-other');
  await other.opened();
  const w3 = (await other.waitFor((m) => m.t === 'welcome')) as Extract<ServerMessage, { t: 'welcome' }>;
  check(w3.playerId !== originalId, 'a different token gets a brand-new slot');

  host.close();
  player.close();
  other.close();
  console.log(`\nResult: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('RECONNECT TEST ERROR:', e.message);
  process.exit(1);
});
