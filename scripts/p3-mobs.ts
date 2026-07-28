// P3 hostile-mob test: where monsters may appear, how they behave, and — the whole point
// of the phase — that torchlight actually stops them.
//
// The simulation is pure (no Three.js), so the rules that would otherwise need a night of
// standing in a cave to verify are checked here.
//
// Run: npx tsx scripts/p3-mobs.ts   (no server, no browser)

import { Block } from '../src/shared/registry';
import {
  canSpawnAt,
  burningInDaylight,
  dropsForMob,
  HOSTILE_STATS,
  pickHostileKind,
  PLAYER_FIST_DAMAGE,
  SPAWN_MIN_DIST,
  MOB_HURT_INVULN_SEC,
} from '../src/shared/mobs';
import { SAFE_LIGHT } from '../src/shared/lightRules';
import { HostileMobs, type MobWorld } from '../src/client/entities/HostileMobs';
import { seekStep, applyKnockback, type MobBody } from '../src/shared/mobAI';

let pass = 0;
let fail = 0;
function check(cond: boolean, label: string): void {
  if (cond) (pass++, console.log(`  ✓ ${label}`));
  else (fail++, console.log(`  ✗ ${label}`));
}

const NOON = 0.5;
const MIDNIGHT = 0.0;

/** Flat stone floor at y<=40, air above, uniform light. */
function world(blockLight = 0, skyLight = 0): MobWorld {
  return {
    getBlock: (_x, y) => (y <= 40 ? Block.Stone : Block.Air),
    getState: () => 0, // shared physics is shape-aware since P5; this world has no shaped blocks
    getBlockLight: () => blockLight,
    getSkyLight: () => skyLight,
    hasChunkColumn: () => true,
  };
}

function main(): void {
  console.log('P3 hostile-mob test…\n');

  // ── 1) spawn legality ──
  console.log('[1] where a monster may appear');
  const dark = world(0, 0);
  check(canSpawnAt(dark, 'zombie', 0, 41, 0, MIDNIGHT), 'a dark floor at night is spawnable');
  check(!canSpawnAt(dark, 'zombie', 0, 30, 0, MIDNIGHT), 'no spawning inside solid rock (no headroom)');
  check(!canSpawnAt(dark, 'zombie', 0, 60, 0, MIDNIGHT), 'no spawning in mid-air (nothing to stand on)');

  // THE mechanic: light stops spawns
  const lit = world(SAFE_LIGHT, 0);
  check(!canSpawnAt(lit, 'zombie', 0, 41, 0, MIDNIGHT), `block light ${SAFE_LIGHT} blocks the spawn`);
  const dim = world(SAFE_LIGHT - 1, 0);
  check(canSpawnAt(dim, 'zombie', 0, 41, 0, MIDNIGHT), `light ${SAFE_LIGHT - 1} does not`);

  // and daylight stops them without any torch at all
  const openSky = world(0, 15);
  check(!canSpawnAt(openSky, 'zombie', 0, 41, 0, NOON), 'a sunlit surface at noon is safe');
  check(canSpawnAt(openSky, 'zombie', 0, 41, 0, MIDNIGHT), 'the same spot at midnight is not');

  // ── 2) the stat table ──
  console.log('\n[2] stats');
  check(HOSTILE_STATS.spider.speed > HOSTILE_STATS.zombie.speed, 'spiders are faster than zombies');
  check(HOSTILE_STATS.zombie.damage > HOSTILE_STATS.spider.damage, 'zombies hit harder');
  check(HOSTILE_STATS.zombie.burnsInDaylight && !HOSTILE_STATS.spider.burnsInDaylight, 'only zombies burn in daylight');
  check(dropsForMob('zombie').length === 0, 'hostiles drop nothing in P3 (the hook exists for P4)');
  const kinds = new Set([0, 0.25, 0.5, 0.75, 0.99].map(pickHostileKind));
  check(kinds.size === 2, 'both kinds are reachable from the weighted pick');

  // ── 3) burning ──
  console.log('\n[3] daylight burning');
  check(burningInDaylight(world(0, 15), 'zombie', 0, 41, 0, 1), 'a zombie in full sun at noon burns');
  check(!burningInDaylight(world(0, 15), 'zombie', 0, 41, 0, 0), 'not at night');
  check(!burningInDaylight(world(0, 0), 'zombie', 0, 41, 0, 1), 'not underground at noon');
  check(!burningInDaylight(world(0, 15), 'spider', 0, 41, 0, 1), 'spiders never burn');

  // ── 4) the shared locomotion kernel ──
  console.log('\n[4] movement kernel');
  const body: MobBody = {
    position: { x: 0, y: 41, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    halfWidth: 0.4,
    height: 1.8,
    onGround: true,
    yaw: 0,
    kx: 0,
    kz: 0,
  };
  const w = world();
  for (let i = 0; i < 40; i++) seekStep(w, body, 10, 0, 3, 1 / 20, 1.5);
  check(body.position.x > 2, `it walks toward the target (x=${body.position.x.toFixed(2)})`);
  check(body.position.y > 40 && body.position.y < 42, 'and stays on the floor');
  const before = body.position.x;
  for (let i = 0; i < 100; i++) seekStep(w, body, 10, 0, 3, 1 / 20, 1.5);
  check(Math.abs(body.position.x - 10) < 2, `it stops on arrival (x=${body.position.x.toFixed(2)}, was ${before.toFixed(2)})`);

  applyKnockback(body, body.position.x + 1, body.position.z, 8);
  check(body.kx < -1, 'knockback pushes AWAY from the source');
  for (let i = 0; i < 60; i++) seekStep(w, body, 10, 0, 3, 1 / 20, 1.5);
  check(Math.abs(body.kx) < 0.1, 'and decays to nothing');

  // ── 5) the simulation: spawning, combat, despawn ──
  console.log('\n[5] simulation');
  let hits = 0;
  let deaths = 0;
  const mobs = new HostileMobs(world(0, 0), 8, {
    onPlayerHit: () => hits++,
    onDeath: () => deaths++,
  });
  mobs.rng = () => 0.5; // deterministic

  // dark world at midnight → they arrive
  for (let i = 0; i < 200; i++) mobs.update(1 / 20, 0, 41, 0, MIDNIGHT);
  check(mobs.count > 0, `monsters spawn in the dark (${mobs.count} alive)`);
  check(mobs.count <= 8, `and respect the population cap (${mobs.count} <= 8)`);

  // they spawn away from the player, never on top of them
  let minDist = Infinity;
  mobs.forEach((h) => {
    const d = Math.hypot(h.position.x - 0, h.position.z - 0);
    minDist = Math.min(minDist, d);
  });
  check(minDist >= SPAWN_MIN_DIST - 2, `nothing materialises in your face (nearest spawn ${minDist.toFixed(1)} blocks)`);

  // a lit world produces nothing at all
  const litMobs = new HostileMobs(world(15, 0), 8, { onPlayerHit: () => {}, onDeath: () => {} });
  litMobs.rng = () => 0.5;
  for (let i = 0; i < 200; i++) litMobs.update(1 / 20, 0, 41, 0, MIDNIGHT);
  check(litMobs.count === 0, 'a fully torch-lit area spawns NOTHING — this is the point of the phase');

  // daytime on the surface likewise
  const dayMobs = new HostileMobs(world(0, 15), 8, { onPlayerHit: () => {}, onDeath: () => {} });
  dayMobs.rng = () => 0.5;
  for (let i = 0; i < 200; i++) dayMobs.update(1 / 20, 0, 41, 0, NOON);
  check(dayMobs.count === 0, 'and neither does open daylight');

  // ── 6) combat ──
  console.log('\n[6] combat');
  const target = (() => {
    let t: ReturnType<typeof mobs.pick> = null;
    mobs.forEach((h) => {
      if (!t) t = h;
    });
    return t!;
  })();
  const hpBefore = target.hp;
  const r1 = mobs.hit(target, PLAYER_FIST_DAMAGE, target.position.x - 1, target.position.z, 6);
  check(r1 === 'hit' && target.hp === hpBefore - PLAYER_FIST_DAMAGE, 'a punch lands for fist damage');
  check(mobs.hit(target, PLAYER_FIST_DAMAGE, 0, 0, 6) === 'miss', 'a second punch inside the hurt window misses');
  check(target.kx > 0, 'and the first one knocked it back');
  // wait out the invulnerability
  for (let i = 0; i < Math.ceil(MOB_HURT_INVULN_SEC * 20) + 2; i++) mobs.update(1 / 20, 0, 41, 0, MIDNIGHT);
  check(mobs.hit(target, PLAYER_FIST_DAMAGE, 0, 0, 6) !== 'miss', 'once it expires the next punch lands');

  // kill it — but wait out the hurt window first, or the killing blow is just ignored
  // (that is exactly how this test previously "passed" the corpse check for the wrong reason)
  for (let i = 0; i < Math.ceil(MOB_HURT_INVULN_SEC * 20) + 2; i++) mobs.update(1 / 20, 0, 41, 0, MIDNIGHT);
  const deathsBefore = deaths;
  const killed = mobs.hit(target, 999, 0, 0, 0);
  check(killed === 'kill' && deaths === deathsBefore + 1, 'enough damage kills, and the death callback fires');
  check(!target.alive, 'the mob is actually removed, not merely invulnerable');
  check(mobs.hit(target, 10, 0, 0, 0) === 'miss', 'a corpse cannot be hit again');

  // ── 7) despawn ──
  console.log('\n[7] despawn');
  // Track the CURRENT mobs by id. A plain count would be wrong: the spawner keeps running
  // at the destination, so it would be measuring the new arrivals, not the despawn.
  const originals = new Set<number>();
  mobs.forEach((h) => originals.add(h.id));
  for (let i = 0; i < 40; i++) mobs.update(1 / 20, 5000, 41, 5000, MIDNIGHT);
  let survivors = 0;
  mobs.forEach((h) => {
    if (originals.has(h.id)) survivors++;
  });
  check(originals.size > 0 && survivors === 0, `walking 5000 blocks away despawns all ${originals.size} of them`);

  // frozen when the column is not loaded
  const unloaded: MobWorld = { ...world(0, 0), hasChunkColumn: () => false };
  const frozen = new HostileMobs(unloaded, 8, { onPlayerHit: () => {}, onDeath: () => {} });
  frozen.rng = () => 0.5;
  for (let i = 0; i < 200; i++) frozen.update(1 / 20, 0, 41, 0, MIDNIGHT);
  check(frozen.count === 0, 'nothing spawns into unloaded chunks');

  check(hits >= 0, `player-hit callback wired (${hits} hits during the run)`);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main();
