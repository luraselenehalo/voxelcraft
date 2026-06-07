// Zombie targeting unit test (no WebSocket — drives ZombieAI directly with a flat
// fake world and a deterministic RNG). Verifies the base-priority rules:
//   1. default / no player in sight → head for the BASE (target null)
//   2. a player in sight triggers exactly ONE roll
//   3. an 'ignore' roll never re-rolls the same player; a DIFFERENT player does
//   4. a 'chase' target that dies/ghosts (gone) or flees past chaseRange → back to base
// Run:  npx tsx scripts/p4-zombie-ai.ts

import { ZombieAI, type ZTarget } from '../src/server/ZombieAI';
import type { ServerWorld } from '../src/server/ServerWorld';
import { ARENA } from '../src/shared/arena';
import { Block } from '../src/shared/registry';
import { ZOMBIE_SIM } from '../src/shared/gameRules';

let pass = 0;
let fail = 0;
const check = (c: boolean, l: string): void => {
  if (c) (pass++, console.log(`  ✓ ${l}`));
  else (fail++, console.log(`  ✗ ${l}`));
};

// flat ground: solid up to groundY, air above (so zombies stand + walk freely)
const world = {
  getBlock: (_x: number, y: number, _z: number) => (y <= ARENA.groundY ? Block.Stone : Block.Air),
  isPlaced: () => false,
} as unknown as ServerWorld;

const GY = ARENA.groundY + 1;
const noop = (): void => {};
function stepN(ai: ZombieAI, players: ZTarget[], n: number, dt = 1 / 20): void {
  for (let i = 0; i < n; i++) ai.step(dt, players, i * dt, noop, noop, noop);
}
function spawnOne(ai: ZombieAI): { id: number; x: number; z: number; target: string | null } {
  ai.beginWave(1, 20, 3);
  stepN(ai, [], 16); // ~0.8s → first zombie trickles in
  return ai.debugList()[0]!;
}
const dC = (p: { x: number; z: number }): number => Math.hypot(p.x, p.z);

function main(): void {
  console.log('Zombie targeting (base-priority) unit test…');

  // 1) fresh zombie, no players → heads to the base
  {
    const ai = new ZombieAI(world);
    const z0 = spawnOne(ai);
    check(!!z0, 'a zombie spawned');
    const d0 = dC(z0);
    stepN(ai, [], 80); // 4s, nobody around
    const z = ai.debugList()[0]!;
    check(z.target === null, 'no player in sight → target is the base (null)');
    check(dC(z) < d0 - 2, `fresh zombie walked toward the base centre (${d0.toFixed(1)} → ${dC(z).toFixed(1)})`);
  }

  // 2/3) ignore roll → never re-rolls the same player; a different player re-rolls
  {
    const ai = new ZombieAI(world);
    let rolls = 0;
    ai.rng = () => {
      rolls++;
      return 0.99; // > ZOMBIE_TARGET_CHANCE → always "ignore"
    };
    const z0 = spawnOne(ai);
    const A: ZTarget = { id: 'A', x: z0.x + 8, y: GY, z: z0.z }; // within sight (44)
    stepN(ai, [A], 30);
    check(rolls === 1, 'a player entering sight triggers exactly ONE roll');
    check(ai.debugList()[0]!.target === null, 'an "ignore" roll keeps the zombie on the base (not chasing A)');
    stepN(ai, [A], 80); // A lingers in sight
    check(rolls === 1, 'the "ignore" decision is never re-rolled on the same player');
    const z1 = ai.debugList()[0]!;
    const B: ZTarget = { id: 'B', x: z1.x + 6, y: GY, z: z1.z }; // a DIFFERENT player in sight
    stepN(ai, [A, B], 20);
    check(rolls === 2, 'a different player entering sight triggers a NEW roll');
  }

  // 4) chase roll → targets the player; then the target leaves / dies → back to base
  {
    const ai = new ZombieAI(world);
    ai.rng = () => 0.0; // < ZOMBIE_TARGET_CHANCE → always "chase"
    const z0 = spawnOne(ai);
    const P: ZTarget = { id: 'P', x: z0.x + 8, y: GY, z: z0.z };
    stepN(ai, [P], 12);
    check(ai.debugList()[0]!.target === 'P', 'a "chase" roll commits the zombie to the player');

    const cur = ai.debugList()[0]!;
    const far: ZTarget = { id: 'P', x: cur.x + ZOMBIE_SIM.chaseRange + 20, y: GY, z: cur.z };
    stepN(ai, [far], 6);
    check(ai.debugList()[0]!.target === null, 'target fleeing past chaseRange → fall back to the base');

    // re-acquire by chasing again, then the target "dies" (removed from players)
    const ai2 = new ZombieAI(world);
    ai2.rng = () => 0.0;
    const z2 = spawnOne(ai2);
    const Q: ZTarget = { id: 'Q', x: z2.x + 8, y: GY, z: z2.z };
    stepN(ai2, [Q], 12);
    check(ai2.debugList()[0]!.target === 'Q', 'chase commits to Q');
    stepN(ai2, [], 4); // Q gone (died → ghost → excluded from the alive list)
    check(ai2.debugList()[0]!.target === null, 'target that dies/ghosts (gone) → fall back to the base');
  }

  console.log(`\nResult: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main();
