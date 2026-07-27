// Zombie tuning unit tests (no WebSocket — drives ZombieAI directly with a fake world and
// a deterministic RNG). Covers this milestone's changes:
//   1. SIGHT range is halved (acquire at 21, NOT at 24 — both were inside the old 44)
//   2. aggro-on-damage: a HIT overrides a prior "ignore" roll and commits the attacker
//   3. de-aggro: a damage-forced target that leaves the halved sight range → back to base
//      (and re-aggros on another hit)
//   4. gradual break: a placed block breaks only after the FULL duration, emitting
//      progressive crack stages (1..N) along the way
// Run:  npx tsx scripts/p5-zombie.ts

import { ZombieAI, type ZTarget } from '../src/server/ZombieAI';
import type { ServerWorld } from '../src/server/ServerWorld';
import { ARENA, ARENA_HALF } from '../src/shared/arena';
import { Block } from '../src/shared/registry';
import { ZOMBIE_SIM, ZOMBIE_STUCK_SEC, ZOMBIE_BLOCK_BREAK_SEC, BLOCK_CRACK_STAGES } from '../src/shared/gameRules';

let pass = 0;
let fail = 0;
const check = (c: boolean, l: string): void => {
  if (c) (pass++, console.log(`  ✓ ${l}`));
  else (fail++, console.log(`  ✗ ${l}`));
};

// flat ground: solid up to groundY, air above
const flat = {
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

function main(): void {
  console.log('Zombie tuning unit tests…');

  // 1) sight range is halved (22): a player at 21 is acquired; at 24 (inside old 44) is NOT
  console.log('\n[1] halved sight range');
  check(ZOMBIE_SIM.aggroRange === 22, `aggroRange is 22 (was 44) — got ${ZOMBIE_SIM.aggroRange}`);
  {
    const ai = new ZombieAI(flat);
    ai.rng = () => 0; // always chase if a roll happens
    const z0 = spawnOne(ai);
    const near: ZTarget = { id: 'N', x: z0.x + 21, y: GY, z: z0.z }; // dist 21 < 22
    stepN(ai, [near], 3);
    check(ai.debugList()[0]!.target === 'N', 'player at distance 21 is within sight → acquired');
  }
  {
    const ai = new ZombieAI(flat);
    ai.rng = () => 0;
    const z0 = spawnOne(ai);
    const far: ZTarget = { id: 'F', x: z0.x + 24, y: GY, z: z0.z }; // dist 24 > 22 (but < old 44)
    stepN(ai, [far], 3);
    check(ai.debugList()[0]!.target === null, 'player at distance 24 is OUT of the halved sight → not acquired');
  }

  // 2/3) aggro-on-damage overrides ignore; de-aggro at halved sight; re-aggro on another hit
  console.log('\n[2] aggro-on-damage overrides ignore  [3] de-aggro at halved sight');
  {
    const ai = new ZombieAI(flat);
    ai.rng = () => 0.99; // > 0.5 → always IGNORE on the roll
    const z0 = spawnOne(ai);
    const id = z0.id;
    const A: ZTarget = { id: 'A', x: z0.x + 10, y: GY, z: z0.z }; // in sight (10 < 22)
    stepN(ai, [A], 5);
    check(ai.debugList()[0]!.target === null, 'A rolled "ignore" → zombie stays on the base');

    // A hits the zombie → must override the ignore and commit to A
    const r = ai.attack(id, A.x, A.y, A.z, 1, 0, 100, 'A'); // big reach so it lands; dmg 1 (survives)
    check(r === 'hit', 'the hit lands (non-fatal)');
    check(ai.debugList()[0]!.target === 'A', 'aggro-on-damage OVERRIDES the ignore roll → targets the attacker');

    // A flees past the halved sight (30 > 22 but < chaseRange 64) → forced target dropped → base
    const cur = ai.debugList()[0]!;
    const Afar: ZTarget = { id: 'A', x: cur.x + 30, y: GY, z: cur.z };
    stepN(ai, [Afar], 4);
    check(
      ai.debugList()[0]!.target === null,
      `damage-forced target leaving halved sight (dist 30 < chaseRange ${ZOMBIE_SIM.chaseRange}) → back to base`,
    );

    // another hit re-aggros even after returning to base
    const back = ai.debugList()[0]!;
    ai.attack(id, back.x + 1, back.y, back.z, 1, 0, 100, 'A');
    check(ai.debugList()[0]!.target === 'A', 'a second hit re-aggros onto the attacker');
  }

  // 4) gradual break: breaks only after the full duration; emits progressive crack stages
  console.log('\n[4] gradual block break + crack stages');
  {
    const realRandom = Math.random;
    Math.random = () => 0; // deterministic spawn at the (-HALF,-HALF) corner
    try {
      const cornerX = -ARENA_HALF + 0.5;
      const cornerZ = -ARENA_HALF + 0.5;
      const CX = Math.floor(cornerX) + 1; // the placed cell just ahead (+x) of the zombie
      const CZ = Math.floor(cornerZ);
      const CY1 = ARENA.groundY + 1;
      const CY2 = ARENA.groundY + 2;
      const world = {
        getBlock: (x: number, y: number, z: number) => {
          if (y <= ARENA.groundY) return Block.Stone;
          if (x === CX && (y === CY1 || y === CY2) && z === CZ) return Block.Stone;
          return Block.Air;
        },
        isPlaced: (x: number, y: number, z: number) => x === CX && (y === CY1 || y === CY2) && z === CZ,
      } as unknown as ServerWorld;

      const ai = new ZombieAI(world);
      ai.rng = () => 0; // chase
      ai.beginWave(1, 20, 3);
      // pillared player: overhead (so it can't be meleed) and offset +x so the break cell = CX
      const P: ZTarget = { id: 'P', x: cornerX + 1.0, y: ARENA.groundY + 5, z: cornerZ };

      let breaks = 0;
      let breakCell: [number, number, number] | null = null;
      const stages: number[] = [];
      const onBreak = (x: number, y: number, z: number): void => {
        breaks++;
        breakCell = [x, y, z];
      };
      const onCrack = (_x: number, _y: number, _z: number, stage: number): void => {
        stages.push(stage);
      };
      const step = (n: number): void => {
        for (let i = 0; i < n; i++) ai.step(1 / 20, [P], i * (1 / 20), noop, noop, onBreak, onCrack);
      };

      // before the full stuck+break duration elapses, the block must NOT be gone yet
      step(50); // ~2.5s: spawn (~0.5s) + stuck (0.7s) + part of the 1.6s break
      const breaksMidway = breaks;
      check(breaksMidway === 0, `block has NOT broken before the full duration (${ZOMBIE_STUCK_SEC}s + ${ZOMBIE_BLOCK_BREAK_SEC}s)`);
      check(stages.length > 0 && stages[0] === 1, 'crack FX starts at stage 1 while chewing');

      step(25); // push past the full break duration
      check(breaks === 1, 'block breaks exactly once, after the full duration');
      check(!!breakCell && breakCell[0] === CX && breakCell[1] === CY1 && breakCell[2] === CZ, 'the correct placed cell broke');
      const maxStage = Math.max(...stages);
      check(maxStage === BLOCK_CRACK_STAGES, `crack progressed through to the final stage ${BLOCK_CRACK_STAGES} (got max ${maxStage})`);
      const increasing = stages.every((s, i) => i === 0 || s >= stages[i - 1]!);
      check(increasing, 'crack stages are monotonically non-decreasing (1 → N)');
    } finally {
      Math.random = realRandom;
    }
  }

  // 5) killing a zombie mid-chew clears its crack overlay immediately (server emits stage 0)
  console.log('\n[5] kill mid-chew clears the crack overlay');
  {
    const realRandom = Math.random;
    Math.random = () => 0;
    try {
      const cornerX = -ARENA_HALF + 0.5;
      const cornerZ = -ARENA_HALF + 0.5;
      const CX = Math.floor(cornerX) + 1;
      const CZ = Math.floor(cornerZ);
      const CY1 = ARENA.groundY + 1;
      const CY2 = ARENA.groundY + 2;
      const world = {
        getBlock: (x: number, y: number, z: number) =>
          y <= ARENA.groundY ? Block.Stone : x === CX && (y === CY1 || y === CY2) && z === CZ ? Block.Stone : Block.Air,
        isPlaced: (x: number, y: number, z: number) => x === CX && (y === CY1 || y === CY2) && z === CZ,
      } as unknown as ServerWorld;
      const ai = new ZombieAI(world);
      ai.rng = () => 0;
      ai.beginWave(1, 20, 3);
      const P: ZTarget = { id: 'P', x: cornerX + 1.0, y: ARENA.groundY + 5, z: cornerZ };
      const stages: number[] = [];
      const onCrack = (_x: number, _y: number, _z: number, stage: number): void => void stages.push(stage);
      for (let i = 0; i < 45; i++) ai.step(1 / 20, [P], i * (1 / 20), noop, noop, noop, onCrack); // chew partway
      check(stages.length > 0 && stages[stages.length - 1]! > 0, 'a crack is showing mid-chew');
      const zid = ai.debugList()[0]!.id;
      const zpos = ai.debugList()[0]!;
      const res = ai.attack(zid, cornerX + 1.0, zpos.y, cornerZ, 999, 0, 100, undefined, onCrack); // lethal hit
      check(res === 'kill', 'the chewing zombie is killed');
      check(stages[stages.length - 1] === 0, 'killing mid-chew emits a stage-0 crack clear (no TTL wait)');
    } finally {
      Math.random = realRandom;
    }
  }

  console.log(`\nResult: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main();
