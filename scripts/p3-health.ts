// P3 health test: fall damage, drowning, suffocation, the void, invulnerability and
// regeneration. All of it is pure, so the numbers are checked here against real Minecraft
// values rather than by jumping off cliffs and squinting at hearts.
//
// Run: npx tsx scripts/p3-health.ts   (no server, no browser)

import {
  applyDamage,
  createHealth,
  DROWN_INTERVAL_TICKS,
  fallDamageFor,
  heal,
  INVULN_TICKS,
  MAX_AIR,
  MAX_HEALTH,
  REGEN_DELAY_TICKS,
  REGEN_INTERVAL_TICKS,
  respawnHealth,
  tickHealth,
  VOID_Y,
  type HealthEnv,
  type HealthState,
} from '../src/shared/health';

let pass = 0;
let fail = 0;
function check(cond: boolean, label: string): void {
  if (cond) (pass++, console.log(`  ✓ ${label}`));
  else (fail++, console.log(`  ✗ ${label}`));
}

const IDLE: HealthEnv = { onGround: true, dy: 0, headInWater: false, headInSolid: false, feetY: 64, noFall: false };
const env = (over: Partial<HealthEnv> = {}): HealthEnv => ({ ...IDLE, ...over });

/** Run `n` ticks in one environment, returning every hit that landed. */
function run(s: HealthState, n: number, e: HealthEnv) {
  const hits: { cause: string; amount: number }[] = [];
  let healed = 0;
  for (let i = 0; i < n; i++) {
    const r = tickHealth(s, e);
    hits.push(...r.hits);
    healed += r.healed;
  }
  return { hits, healed };
}

/** Fall `blocks` at 20 ticks of descent, then land. */
function fall(s: HealthState, blocks: number) {
  const perTick = blocks / 20;
  run(s, 20, env({ onGround: false, dy: -perTick }));
  return run(s, 1, env({ onGround: true, dy: 0 }));
}

function main(): void {
  console.log('P3 health test…\n');

  // ── 1) the fall-damage formula ──
  console.log('[1] fall damage formula');
  check(fallDamageFor(3) === 0, '3 blocks is free');
  check(fallDamageFor(3.5) === 1, 'a fractional fall past the safe distance rounds UP (ceil, not floor)');
  check(fallDamageFor(4) === 1, '4 blocks = 1 half-heart');
  check(fallDamageFor(10) === 7, '10 blocks = 7');
  check(fallDamageFor(23) === MAX_HEALTH, `23 blocks = ${MAX_HEALTH} — fatal from full health`);
  check(fallDamageFor(0) === 0 && fallDamageFor(-5) === 0, 'no fall, no damage');

  // ── 2) fall distance accumulation ──
  console.log('\n[2] fall distance');
  let s = createHealth();
  fall(s, 3);
  check(s.health === MAX_HEALTH, 'a 3-block fall does nothing');
  check(s.fallDistance === 0, 'landing resets the accumulator');

  s = createHealth();
  fall(s, 10);
  check(s.health === MAX_HEALTH - 7, `a 10-block fall costs 7 (health ${s.health})`);

  // going UP must not refund fall distance
  s = createHealth();
  run(s, 10, env({ onGround: false, dy: -1 })); // descend 10
  run(s, 5, env({ onGround: false, dy: +1 })); // rise 5
  check(Math.abs(s.fallDistance - 10) < 1e-9, `climbing does not shrink fall distance (${s.fallDistance})`);

  // water / flight cancel it
  s = createHealth();
  run(s, 20, env({ onGround: false, dy: -1 }));
  run(s, 1, env({ noFall: true }));
  check(s.fallDistance === 0, 'noFall (flying, swimming, unloaded chunk) zeroes the accumulator');
  run(s, 1, env({ onGround: true }));
  check(s.health === MAX_HEALTH, 'and so nothing is charged on landing');

  // ── 3) invulnerability ──
  console.log('\n[3] invulnerability frames');
  s = createHealth();
  check(applyDamage(s, 4, 'mob') === 4, 'the first hit lands in full');
  check(applyDamage(s, 4, 'mob') === 0, 'an equal hit during the window is ignored');
  check(applyDamage(s, 6, 'mob') === 2, 'a BIGGER hit lands its excess only (6 after 4 → 2)');
  check(s.health === MAX_HEALTH - 6, `total taken is 6, not 14 (health ${s.health})`);
  // after the window's first half, a fresh hit lands in full
  run(s, INVULN_TICKS / 2 + 1, env());
  check(applyDamage(s, 3, 'mob') === 3, 'past the half-window a new hit lands in full');

  // the void ignores all of it
  s = createHealth();
  applyDamage(s, 10, 'mob');
  check(applyDamage(s, 4, 'void') === 4, 'void damage bypasses invulnerability');

  // ── 4) drowning ──
  console.log('\n[4] drowning');
  s = createHealth();
  run(s, MAX_AIR, env({ headInWater: true }));
  check(s.health === MAX_HEALTH, `${MAX_AIR} ticks (15 s) underwater is still safe`);
  check(s.air <= 0, 'but the lungs are empty');
  const firstHit = run(s, DROWN_INTERVAL_TICKS, env({ headInWater: true }));
  check(firstHit.hits.some((h) => h.cause === 'drown'), 'the first drowning hit lands one second later');
  const more = run(s, DROWN_INTERVAL_TICKS * 3, env({ headInWater: true }));
  check(more.hits.filter((h) => h.cause === 'drown').length === 3, 'then 2 damage every second');
  check(s.health === MAX_HEALTH - 8, `4 hits × 2 damage (health ${s.health})`);

  // surfacing refills at +4/tick → a full 300 takes 75 ticks (3.75 s), not instantly
  const airBefore = s.air;
  run(s, 20, env());
  check(s.air === airBefore + 80 && s.air < MAX_AIR, `air refills at 4/tick (${airBefore} → ${s.air})`);
  run(s, 60, env());
  check(s.air === MAX_AIR, 'and is full again after 75 ticks total');

  // ── 5) suffocation ──
  console.log('\n[5] suffocation');
  s = createHealth();
  const suff = run(s, 100, env({ headInSolid: true })); // 5 seconds
  const landed = suff.hits.filter((h) => h.cause === 'suffocate').length;
  // 1 damage attempted every tick, throttled by the i-frames to one per 10 ticks
  check(landed >= 9 && landed <= 11, `stuck in a block for 5 s lands ~10 hits (got ${landed})`);
  check(s.health === MAX_HEALTH - landed, 'each landed hit is 1 half-heart');

  // ── 6) the void ──
  console.log('\n[6] void');
  s = createHealth();
  const voidRes = run(s, 60, env({ feetY: VOID_Y - 1 }));
  check(voidRes.hits.every((h) => h.cause === 'void'), 'below the void line only void damage applies');
  check(s.dead, 'the void kills a full-health player within 3 seconds');

  // ── 7) regeneration ──
  console.log('\n[7] regeneration');
  s = createHealth();
  applyDamage(s, 6, 'mob');
  const healthAfterHit = s.health;
  run(s, REGEN_DELAY_TICKS - 5, env());
  check(s.health === healthAfterHit, 'no regeneration inside the 5 s damage cooldown');
  const regen = run(s, REGEN_INTERVAL_TICKS + 10, env());
  check(regen.healed === 1 && s.health === healthAfterHit + 1, 'then +1 half-heart per 4 s');
  // taking a hit restarts the wait
  applyDamage(s, 1, 'mob');
  const after = run(s, REGEN_INTERVAL_TICKS, env());
  check(after.healed === 0, 'a fresh hit restarts the regeneration delay');
  // full health never over-heals
  s = createHealth();
  check(heal(s, 5) === 0 && s.health === MAX_HEALTH, 'healing at full health does nothing');

  // ── 8) death and respawn ──
  console.log('\n[8] death and respawn');
  s = createHealth();
  const killed = applyDamage(s, 100, 'mob');
  check(killed === MAX_HEALTH, `a huge hit only ever removes the ${MAX_HEALTH} you had`);
  check(s.dead && s.health === 0, 'and kills');
  check(applyDamage(s, 5, 'mob') === 0, 'a corpse takes no further damage');
  check(run(s, 200, env()).healed === 0, 'and does not regenerate');
  respawnHealth(s);
  check(s.health === MAX_HEALTH && s.air === MAX_AIR && !s.dead && s.fallDistance === 0, 'respawn restores everything');

  // `died` fires exactly once
  s = createHealth();
  let deathTicks = 0;
  for (let i = 0; i < 200; i++) if (tickHealth(s, env({ feetY: VOID_Y - 1 })).died) deathTicks++;
  check(deathTicks === 1, `the death event fires exactly once (got ${deathTicks})`);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main();
