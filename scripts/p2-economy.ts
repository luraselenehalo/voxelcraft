// Pass 2 economy / shop / block-rules test. Verifies the new server rules:
//  • coins awarded per kill (scaled by wave), kept across death
//  • shop: buy weapon, 2-slot limit, upgrade, sell (refund), drop (→ weapon crate),
//    consumable buy, armor affordability guard
//  • survival players can break ONLY player-placed blocks (never terrain); host can break terrain
// Run a server (npm run server) first, then: npx tsx scripts/p2-economy.ts

import { WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../src/shared/protocol';
import { coinsForKill, weaponBuyCost, weaponSellRefund, SHOP_CONSUMABLES, ARMOR_TIERS, MAX_WEAPON_SLOTS } from '../src/shared/gameRules';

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
  drain(pred: (m: ServerMessage) => boolean): ServerMessage | null {
    const i = this.buf.findIndex(pred);
    return i >= 0 ? this.buf.splice(i, 1)[0]! : null;
  }
  waitFor(pred: (m: ServerMessage) => boolean, ms = 5000, label = ''): Promise<ServerMessage> {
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
type Inv = Extract<ServerMessage, { t: 'inventory' }>;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  console.log('Pass 2 economy / shop / block-rules test…');
  const host = new Client('/?host=1&token=tok-e-h');
  await host.opened();
  await host.waitFor((m) => m.t === 'welcome', 4000, 'host welcome');
  const player = new Client('/?token=tok-e-p');
  await player.opened();
  const w = (await player.waitFor((m) => m.t === 'welcome')) as Extract<ServerMessage, { t: 'welcome' }>;
  const myId = w.playerId;
  player.send({ t: 'join', code: w.code, name: 'Buyer', skin: 'classic' });
  await player.waitFor((m) => m.t === 'lobby' && m.players.some((p) => p.id === myId), 4000, 'lobby');

  host.send({ t: 'host:start' });
  await player.waitFor((m) => m.t === 'inventory', 4000, 'starting inventory');
  await player.waitFor((m) => m.t === 'snapshot' && m.phase === 'build', 4000, 'prep');

  const meIn = (s: Snap) => s.players.find((p) => p.id === myId);

  // ── 1) coins: kill one zombie in wave 1 → exactly coinsForKill(1) ──
  host.send({ t: 'host:skip' }); // prep → wave
  await player.waitFor((m) => m.t === 'snapshot' && m.phase === 'wave', 5000, 'wave 1');
  let lastAtk = 0;
  let killed = false;
  const killDeadline = Date.now() + 20000;
  while (!killed && Date.now() < killDeadline) {
    const s = (await player.waitFor((m) => m.t === 'snapshot', 5000, 'wave snap')) as Snap;
    const z = s.zombies[0];
    if (z) {
      player.send({ t: 'move', pos: [z.pos[0] + 1.5, z.pos[1], z.pos[2]], yaw: 0, pitch: 0, anim: '' });
      const now = Date.now();
      if (now - lastAtk > 520) {
        player.send({ t: 'attack', targetId: z.id });
        lastAtk = now;
      }
    }
    if (player.drain((m) => m.t === 'event' && m.kind === 'kill' && (m.data as { by?: string }).by === myId)) killed = true;
  }
  check(killed, 'killed a zombie in wave 1');
  const afterKill = (await player.waitFor((m) => m.t === 'snapshot' && (meIn(m as Snap)?.coins ?? 0) > 0, 5000, 'coins after kill')) as Snap;
  check(meIn(afterKill)!.coins === coinsForKill(1), `kill awarded coinsForKill(1) = ${coinsForKill(1)} (got ${meIn(afterKill)!.coins})`);

  // ── grind (autoplay) to a prep phase with enough coins to exercise the shop ──
  const TARGET = 100;
  const coins = await reachPrepWithCoins(host, player, myId, TARGET);
  check(coins >= TARGET, `accumulated ≥ ${TARGET} coins by a prep phase (got ${coins})`);

  // ── 2) shop (during prep). Use deltas vs the live inventory message. ──
  while (player.drain((m) => m.t === 'inventory')) { /* discard stale inventory buffered during the grind */ }

  // hardening: malformed / prototype-chain catalog keys must be rejected (no server
  // crash, no NaN-coin corruption). Send a burst, then confirm coins are intact + alive.
  const bad = (action: unknown): void => player.send({ t: 'shop', action } as ClientMessage);
  bad({ kind: 'buyWeapon', weapon: '__proto__' });
  bad({ kind: 'buyConsumable', item: '__proto__' });
  bad({ kind: 'buyPowerup', powerup: 'constructor' });
  bad({ kind: 'buyWeapon', weapon: 'constructor' });
  await sleep(300);
  const intact = (await player.waitFor((m) => m.t === 'snapshot' && m.phase === 'build', 4000, 'alive after bad shop')) as Snap;
  const cNow = meIn(intact)?.coins ?? -1;
  check(cNow === coins && Number.isFinite(cNow), 'malformed shop keys rejected — server alive, coins unchanged (no NaN)');

  const buy = async (action: ClientMessage, label: string): Promise<Inv | null> => {
    player.send(action);
    try {
      return (await player.waitFor((m) => m.t === 'inventory', 1500, label)) as Inv;
    } catch {
      return null; // no inventory change (rejected)
    }
  };

  const i0 = await buy({ t: 'shop', action: { kind: 'buyWeapon', weapon: 'spear' } }, 'buy spear');
  check(!!i0 && i0.inv.weapons.length === 2 && i0.inv.weapons.some((x) => x.type === 'spear'), 'buy weapon → 2nd slot filled (spear)');
  check(!!i0 && i0.coins === coins - weaponBuyCost('spear'), 'buying a weapon deducts its price');

  // slots full → buying a 3rd is denied (no inventory change, slots stay at 2)
  const denied = new Promise<boolean>((res) => {
    player.waitFor((m) => m.t === 'event' && m.kind === 'shopDenied', 1500, 'slots-full deny')
      .then((m) => res((m as Extract<ServerMessage, { t: 'event' }>).kind === 'shopDenied'))
      .catch(() => res(false));
  });
  player.send({ t: 'shop', action: { kind: 'buyWeapon', weapon: 'axe' } });
  check(await denied, '3rd weapon buy denied (2-slot limit)');

  const coinsBeforeUp = i0!.coins;
  const i1 = await buy({ t: 'shop', action: { kind: 'upgradeWeapon', slot: 0 } }, 'upgrade sword');
  check(!!i1 && i1.inv.weapons[0]!.level === 2, 'upgrade weapon raises its level');
  check(!!i1 && i1.coins < coinsBeforeUp, 'upgrading deducts coins');

  const coinsBeforeSell = i1!.coins;
  const i2 = await buy({ t: 'shop', action: { kind: 'sellWeapon', slot: 1 } }, 'sell spear');
  check(!!i2 && i2.inv.weapons.length === 1, 'sell weapon frees a slot');
  // the refund is a fraction of what was actually SPENT (the server stamps `paid` on buy)
  check(
    !!i2 && i2.coins === coinsBeforeSell + weaponSellRefund({ type: 'spear', level: 1, paid: weaponBuyCost('spear') }),
    'selling refunds a fraction',
  );

  const i3 = await buy({ t: 'shop', action: { kind: 'buyConsumable', item: 'potion' } }, 'buy potion');
  check(!!i3 && i3.inv.potions === i2!.inv.potions + 1 && i3.coins === i2!.coins - SHOP_CONSUMABLES.potion.price, 'buy a consumable (potion)');

  // affordability guard: if armor is unaffordable, the buy is denied and armorTier is unchanged
  if (i3!.coins < ARMOR_TIERS[1]!.price) {
    const armorDenied = new Promise<boolean>((res) => {
      player.waitFor((m) => m.t === 'event' && m.kind === 'shopDenied', 1500, 'armor deny').then(() => res(true)).catch(() => res(false));
    });
    player.send({ t: 'shop', action: { kind: 'buyArmor' } });
    check(await armorDenied, 'unaffordable armor purchase is denied');
  } else {
    const ia = await buy({ t: 'shop', action: { kind: 'buyArmor' } }, 'buy armor');
    check(!!ia && ia.inv.armorTier === 1, 'buy armor raises armor tier');
  }

  // drop the remaining weapon → inventory empties a slot AND a weapon crate appears
  const i4 = await buy({ t: 'shop', action: { kind: 'dropWeapon', slot: 0 } }, 'drop weapon');
  check(!!i4 && i4.inv.weapons.length === 0, 'drop weapon removes it from the loadout');
  const crateSnap = (await player.waitFor((m) => m.t === 'snapshot' && (m as Snap).drops.some((d) => d.kind === 'weapon'), 4000, 'weapon crate')) as Snap;
  check(crateSnap.drops.some((d) => d.kind === 'weapon'), 'dropped weapon becomes a pickup crate');

  // ── 3) block rules: survival breaks only player-placed blocks ──
  const psnap = (await player.waitFor((m) => m.t === 'snapshot' && m.phase === 'build', 4000, 'prep for break test')) as Snap;
  const me = meIn(psnap)!;
  const gx = Math.floor(me.pos[0]);
  const gz = Math.floor(me.pos[2]);
  const groundY = Math.floor(me.pos[1]) - 1; // solid terrain under the feet

  // (a) survival break on terrain → rejected (no blockSet echoes back)
  player.send({ t: 'break', x: gx, y: groundY, z: gz });
  let terrainBroke = false;
  try {
    await player.waitFor((m) => m.t === 'blockSet' && m.x === gx && m.y === groundY && m.z === gz, 800, 'terrain break');
    terrainBroke = true;
  } catch {
    /* expected: rejected */
  }
  check(!terrainBroke, 'survival player CANNOT break terrain');

  // (b) place a barricade, then break it → allowed
  const bx = gx + 2;
  const by = Math.floor(me.pos[1]);
  const bz = gz;
  player.send({ t: 'place', x: bx, y: by, z: bz, id: 0 });
  await player.waitFor((m) => m.t === 'blockSet' && m.x === bx && m.y === by && m.z === bz, 3000, 'place barricade');
  player.send({ t: 'break', x: bx, y: by, z: bz });
  const broke = (await player.waitFor(
    (m) => m.t === 'blockSet' && m.x === bx && m.y === by && m.z === bz && m.id === 0,
    3000,
    'break placed',
  )) as Extract<ServerMessage, { t: 'blockSet' }>;
  check(broke.id === 0, 'survival player CAN break a player-placed block');

  // (c) host (creative) can break terrain
  host.send({ t: 'break', x: gx, y: groundY, z: gz });
  const hostBroke = (await host.waitFor(
    (m) => m.t === 'blockSet' && m.x === gx && m.y === groundY && m.z === gz && m.id === 0,
    3000,
    'host terrain break',
  )) as Extract<ServerMessage, { t: 'blockSet' }>;
  check(hostBroke.id === 0, 'host (creative) CAN break terrain');

  void sleep;
  host.close();
  player.close();
  console.log(`\nResult: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

/** Autoplay (kill / answer / advance) until a prep phase with coins ≥ target. */
async function reachPrepWithCoins(host: Client, player: Client, myId: string, target: number): Promise<number> {
  const deadline = Date.now() + 120000;
  let lastAtk = 0;
  while (Date.now() < deadline) {
    const s = (await player.waitFor((m) => m.t === 'snapshot', 6000, 'autoplay snap')) as Snap;
    const me = s.players.find((p) => p.id === myId);
    if (!me) continue;

    // mid-wave questions can fire any time now — accept then answer ours so they don't dangle
    const offer = player.drain((m) => m.t === 'questionOffer' && (m as Extract<ServerMessage, { t: 'questionOffer' }>).targetPlayerId === myId);
    if (offer) player.send({ t: 'acceptQuestion', qid: (offer as Extract<ServerMessage, { t: 'questionOffer' }>).qid });
    const q = player.drain((m) => m.t === 'question' && (m as Extract<ServerMessage, { t: 'question' }>).targetPlayerId === myId);
    if (q) player.send({ t: 'answer', questionId: (q as Extract<ServerMessage, { t: 'question' }>).id, choice: 0 });

    if (s.phase === 'build') {
      if (me.coins >= target) return me.coins;
      host.send({ t: 'host:skip' }); // start the wave
      continue;
    }
    // wave
    if (me.dead) {
      host.send({ t: 'host:skip' }); // end the wave → respawn (coins are kept across death)
      continue;
    }
    if (s.zombies.length > 0) {
      // kite: sit ~3 blocks from the nearest zombie (in sword reach, out of its melee)
      let zn = s.zombies[0]!;
      let best = Infinity;
      for (const z of s.zombies) {
        const d = (z.pos[0] - me.pos[0]) ** 2 + (z.pos[2] - me.pos[2]) ** 2;
        if (d < best) ((best = d), (zn = z));
      }
      player.send({ t: 'move', pos: [zn.pos[0] + 3, zn.pos[1], zn.pos[2]], yaw: 0, pitch: 0, anim: '' });
      const now = Date.now();
      if (now - lastAtk > 520) {
        player.send({ t: 'attack', targetId: zn.id });
        lastAtk = now;
      }
    }
  }
  return -1;
}

main().catch((e) => {
  console.error('ECONOMY TEST ERROR:', e.message);
  process.exit(1);
});
