// Single source of truth for all gameplay numbers (PLAN_MULTIPLAYER §5 + §6).
// Pure data/logic — NO Three.js / DOM. Server decides every gameplay outcome
// from these; client only reads them for display. Tune here, nowhere else.

import type { Difficulty, ItemKind, PlayerInventory, PowerupKind, WeaponInst, WeaponType } from './protocol';
import { Block } from './registry';

// ── base / players / combat ──
export const BASE_HP = 500;
export const PLAYER_HP = 20;

export const SWORD = {
  damage: 6,
  cooldownSec: 0.5,
  knockback: 6,
  reach: 4,
} as const;

export const ZOMBIE = {
  damageToPlayer: 4,
  damageToBase: 5,
  attackIntervalSec: 1.5,
  knockbackToPlayer: 5, // horizontal impulse (blocks/sec) shoved into the victim away from the zombie
} as const;

// How often everyone gets the "base under attack" alert (banner + sound + bar flash),
// regardless of how many zombies are actually chewing on it. Throttled server-side.
export const BASE_ALERT_COOLDOWN_SEC = 4;

// M3 zombie simulation (pre-wave; M4 scales these per wave via waveConfig).
export const ZOMBIE_SIM = {
  speed: 2.6, // blocks/sec toward the target
  hp: 20,
  aggroRange: 22, // SIGHT range: a player this close triggers the targeting roll (once)
  chaseRange: 64, // give up chasing a player past this distance → head back to the base
  attackRange: 1.5, // melee reach vs a player
  baseAttackRange: 5, // distance from the centre at which it starts hitting the base
  maxAlive: 8, // cap on simultaneous zombies (M3 has no waves yet)
  spawnIntervalSec: 3,
  halfWidth: 0.4,
  height: 1.8,
} as const;

// ── death / ghost / respawn (M5) ──
// HP 0 → ghost spectator (free-fly, can't interact, zombies ignore). Ghosts answer
// solo bonus questions that slightly repair the base, and respawn when the wave ends
// with only the starting loadout (death has a real cost).
export const GHOST_BASE_REPAIR = 15; // base HP restored by a correct ghost bonus answer
export const GHOST_QUESTION_COOLDOWN_SEC = 8; // gap between a ghost's bonus questions
export const GHOST_ANSWER_TIME_SEC = 15; // time a ghost has to answer a bonus question

// ── anti-cheat: reject sustained flight from survival (non-host) players ──
export const FLY_GRACE_SEC = 1.6; // how long a player may stay unsupported before we check
export const FLY_MAX_RISE = 3; // blocks above the last grounded Y that counts as flying

// ── waves ──
// The between-wave "prep" phase (Pass 2): long enough to shop + rebuild. Players can
// end it early with a unanimous skip vote (see Room); the host can force-skip too.
export const PREP_PHASE_SEC = 300;
export const MAX_WAVE = 10;

export type QuestionLevel = 'easy' | 'medium' | 'hard' | 'hardest';

export interface WaveConfig {
  count: number;
  hp: number;
  speed: number;
  answerTimeSec: number;
  level: QuestionLevel;
  modifier?: 'tough' | 'miniboss';
}

const WAVE_BANDS: ReadonlyArray<{ upTo: number } & WaveConfig> = [
  { upTo: 2, count: 6, hp: 20, speed: 2.4, answerTimeSec: 30, level: 'easy' },
  { upTo: 5, count: 10, hp: 30, speed: 2.8, answerTimeSec: 20, level: 'medium' },
  { upTo: 8, count: 14, hp: 45, speed: 3.2, answerTimeSec: 15, level: 'hard', modifier: 'tough' },
  { upTo: 10, count: 18, hp: 60, speed: 3.6, answerTimeSec: 10, level: 'hardest', modifier: 'miniboss' },
];

const DIFFICULTY_MULT: Record<Difficulty, { count: number; speed: number }> = {
  easy: { count: 0.7, speed: 0.9 },
  normal: { count: 1.0, speed: 1.0 },
  hard: { count: 1.3, speed: 1.1 },
};

/** Returns the tuned wave config for a 1-based wave number. */
export function waveConfig(wave: number, difficulty: Difficulty = 'normal'): WaveConfig {
  const band = WAVE_BANDS.find((b) => wave <= b.upTo) ?? WAVE_BANDS[WAVE_BANDS.length - 1]!;
  const mult = DIFFICULTY_MULT[difficulty];
  return {
    count: Math.max(1, Math.round(band.count * mult.count)),
    hp: band.hp,
    speed: +(band.speed * mult.speed).toFixed(2),
    answerTimeSec: band.answerTimeSec,
    level: band.level,
    modifier: band.modifier,
  };
}

// ── question rewards (§0): full / reduced / none ──
export type RewardTier = 0 | 1 | 2;
export const REWARD_FRACTION: Record<RewardTier, number> = { 0: 0, 1: 0.5, 2: 1 };

// ── survival item economy (M4 + Pass 2) ──
// Players are NOT in creative: they start with a basic sword + a barricade stash and
// a melee fist fallback, and earn coins (by killing zombies) to spend in the shop.
export const STARTING_LOADOUT: PlayerInventory = {
  // paid: 0 — the starting sword was never bought, so selling it must refund nothing
  weapons: [{ type: 'sword', level: 1, paid: 0 }],
  activeWeapon: 0,
  potions: 1,
  repairKits: 0,
  barricades: 24,
  armorTier: 0,
  speedTier: 0,
  maxHpTier: 0,
  magnet: false,
};

/** A fresh, independent copy of the starting loadout (deep — never share the weapons array). */
export function cloneLoadout(): PlayerInventory {
  return { ...STARTING_LOADOUT, weapons: STARTING_LOADOUT.weapons.map((w) => ({ ...w })) };
}

export const POTION_HEAL = 12; // player HP restored per potion (capped at the player's max HP)
export const REPAIR_KIT_HP = 100; // base HP restored per kit (capped at BASE_HP)
export const BARRICADE_PER_DROP = 16; // barricades granted by one airdrop crate
export const BARRICADE_BLOCK: number = Block.StoneBricks; // the block a barricade places

// ── coins (Pass 2) ──
export const COIN_KILL_BASE = 5; // coins for a kill on wave 1
export const COIN_KILL_PER_WAVE = 2; // +this per wave thereafter
export function coinsForKill(wave: number): number {
  return COIN_KILL_BASE + Math.max(0, wave - 1) * COIN_KILL_PER_WAVE;
}

// ── weapons (Pass 2 shop) ──
export const MAX_WEAPON_SLOTS = 2;
export interface WeaponTier {
  damage: number;
  knockback: number;
  cooldownSec: number;
  reach: number;
  price: number; // coins: tier[0].price buys it at level 1; tier[L].price upgrades to level L+1
}
export interface WeaponDef {
  name: string;
  icon: string;
  tiers: WeaponTier[]; // index = level-1
}
export const WEAPONS: Record<WeaponType, WeaponDef> = {
  sword: {
    name: 'Sword',
    icon: '🗡️',
    tiers: [
      { damage: 6, knockback: 6, cooldownSec: 0.5, reach: 4, price: 25 },
      { damage: 9, knockback: 7, cooldownSec: 0.5, reach: 4, price: 40 },
      { damage: 13, knockback: 8, cooldownSec: 0.5, reach: 4, price: 90 },
    ],
  },
  axe: {
    name: 'Axe',
    icon: '🪓',
    tiers: [
      { damage: 11, knockback: 9, cooldownSec: 0.8, reach: 3.5, price: 55 },
      { damage: 16, knockback: 10, cooldownSec: 0.8, reach: 3.5, price: 110 },
      { damage: 22, knockback: 11, cooldownSec: 0.8, reach: 3.5, price: 180 },
    ],
  },
  spear: {
    name: 'Spear',
    icon: '🔱',
    tiers: [
      { damage: 7, knockback: 5, cooldownSec: 0.55, reach: 5.5, price: 50 },
      { damage: 10, knockback: 6, cooldownSec: 0.55, reach: 5.5, price: 100 },
      { damage: 14, knockback: 7, cooldownSec: 0.55, reach: 6, price: 160 },
    ],
  },
};
/** Bare-fist fallback when a player owns no weapon (e.g. sold/dropped both). */
export const FISTS: WeaponTier = { damage: 3, knockback: 3, cooldownSec: 0.6, reach: 3, price: 0 };
export const SELL_REFUND_FRACTION = 0.5; // fraction of the coins invested refunded on sell

/** Is this a well-formed weapon instance? Guards every boundary a client value can
 *  reach a weapon through (shop slots, dropped crates, pickups) — an object that fails
 *  this must never enter an inventory, or the next swing throws and kills the server. */
export function isWeaponInst(w: unknown): w is WeaponInst {
  if (!w || typeof w !== 'object') return false;
  const c = w as { type?: unknown; level?: unknown };
  if (typeof c.type !== 'string' || !Object.prototype.hasOwnProperty.call(WEAPONS, c.type)) return false;
  return Number.isInteger(c.level) && (c.level as number) >= 1 && (c.level as number) <= weaponMaxLevel(c.type as WeaponType);
}

export function weaponMaxLevel(type: WeaponType): number {
  return WEAPONS[type]?.tiers.length ?? 0;
}
/** Never throws: an unknown type or a junk level falls back to fists / the nearest tier. */
export function weaponTier(w: WeaponInst): WeaponTier {
  const def = WEAPONS[w?.type];
  if (!def) return FISTS;
  const t = def.tiers;
  const lvl = Number.isFinite(w.level) ? w.level : 1;
  return t[Math.max(0, Math.min(t.length - 1, lvl - 1))]!;
}
export function weaponBuyCost(type: WeaponType): number {
  return WEAPONS[type]?.tiers[0]?.price ?? -1;
}
/** Coins to upgrade this weapon one level, or -1 if already maxed / unknown. */
export function weaponUpgradeCost(w: WeaponInst): number {
  const def = WEAPONS[w?.type];
  if (!def || w.level >= weaponMaxLevel(w.type)) return -1;
  return def.tiers[w.level]?.price ?? -1; // tier index `level` is the next level's tier
}
/** Coins refunded for selling this weapon: a fraction of what was actually SPENT on it.
 *  Levels gained for free (airdrop crates) refund nothing — otherwise a free upgrade
 *  could be sold back at the catalog price and print coins. Falls back to the catalog
 *  for instances minted before spend tracking (the starting loadout). */
export function weaponSellRefund(w: WeaponInst): number {
  if (!WEAPONS[w?.type]) return 0;
  // Every mint site stamps `paid` (buy, upgrade, the starting loadout, grantItem's
  // fallback), so a missing value means the instance was never paid for — refund nothing.
  // Falling back to the catalog price here is exactly how a free airdrop level, or the
  // free starting sword, could be sold back for coins that were never spent.
  return Math.floor(Math.max(0, w.paid ?? 0) * SELL_REFUND_FRACTION);
}

/** Stats of the player's currently-equipped weapon (or fists if none). */
export function activeWeaponStats(inv: PlayerInventory): WeaponTier {
  const w = inv.weapons[inv.activeWeapon] ?? inv.weapons[0];
  return w ? weaponTier(w) : FISTS;
}

// ── armor (Pass 2 shop): incoming-damage reduction ──
export const ARMOR_TIERS: ReadonlyArray<{ name: string; reduction: number; price: number }> = [
  { name: 'None', reduction: 0, price: 0 },
  { name: 'Leather', reduction: 0.15, price: 50 },
  { name: 'Iron', reduction: 0.3, price: 120 },
  { name: 'Diamond', reduction: 0.45, price: 220 },
];
export function armorUpgradeCost(tier: number): number {
  if (tier >= ARMOR_TIERS.length - 1) return -1;
  return ARMOR_TIERS[tier + 1]!.price;
}
export function armorReduction(tier: number): number {
  return ARMOR_TIERS[Math.max(0, Math.min(ARMOR_TIERS.length - 1, tier))]!.reduction;
}

// ── magic power-ups (Pass 2 shop) ──
export const POWERUPS: Record<PowerupKind, { name: string; icon: string; price: number; max: number }> = {
  speed: { name: 'Swift Boots', icon: '🥾', price: 80, max: 2 },
  maxhp: { name: 'Vitality', icon: '❤️', price: 70, max: 3 },
  magnet: { name: 'Coin Magnet', icon: '🧲', price: 90, max: 1 },
};
export const SPEED_PER_TIER = 0.18; // +18% move speed per tier (applied client-side)
export const MAXHP_PER_TIER = 6; // +6 max HP per tier
export const MAGNET_PICKUP_RADIUS = 5; // airdrop pickup radius when the magnet is owned
export function maxHpFor(inv: PlayerInventory): number {
  return PLAYER_HP + inv.maxHpTier * MAXHP_PER_TIER;
}
export function pickupRadiusFor(inv: PlayerInventory): number {
  return inv.magnet ? MAGNET_PICKUP_RADIUS : PICKUP_RADIUS;
}
export function powerupTier(inv: PlayerInventory, k: PowerupKind): number {
  return k === 'speed' ? inv.speedTier : k === 'maxhp' ? inv.maxHpTier : inv.magnet ? 1 : 0;
}
/** Coins to buy the next tier of a power-up, or -1 if maxed. */
export function powerupCost(inv: PlayerInventory, k: PowerupKind): number {
  return powerupTier(inv, k) >= POWERUPS[k].max ? -1 : POWERUPS[k].price;
}

// ── consumables (Pass 2 shop) ──
export const BARRICADE_BUNDLE = 8; // barricades per shop purchase
export const SHOP_CONSUMABLES = {
  potion: { price: 20, icon: '🧪' },
  repairKit: { price: 45, icon: '🧰' },
  barricade: { price: 16, icon: '🧱' }, // price for a bundle of BARRICADE_BUNDLE
} as const;

/** How a freshly-granted airdrop item changes an inventory (mutates in place). */
export function grantItem(inv: PlayerInventory, kind: ItemKind): void {
  switch (kind) {
    case 'sword': {
      // upgrade the active weapon a level (or hand out a sword if somehow weaponless)
      const w = inv.weapons[inv.activeWeapon] ?? inv.weapons[0];
      // free from a crate → paid stays where it was, so the sell refund never grows
      if (!w) inv.weapons.push({ type: 'sword', level: 1, paid: 0 });
      else if (w.level < weaponMaxLevel(w.type)) w.level += 1;
      break;
    }
    case 'potion':
      inv.potions += 1;
      break;
    case 'repairKit':
      inv.repairKits += 1;
      break;
    case 'barricade':
      inv.barricades += BARRICADE_PER_DROP;
      break;
  }
}

/** Add a weapon to the loadout if there's a free slot. Returns false if full — or if the
 *  instance is malformed, so a poisoned crate can never enter someone else's inventory. */
export function addWeapon(inv: PlayerInventory, w: WeaponInst): boolean {
  if (!isWeaponInst(w)) return false;
  if (inv.weapons.length >= MAX_WEAPON_SLOTS) return false;
  inv.weapons.push({ ...w });
  return true;
}

// ── airdrops ──
export const PICKUP_RADIUS = 1.8; // distance at which a player collects a crate
/** Relative odds an airdrop crate contains each item kind. */
export const DROP_WEIGHTS: ReadonlyArray<{ kind: ItemKind; weight: number }> = [
  { kind: 'barricade', weight: 4 },
  { kind: 'potion', weight: 3 },
  { kind: 'repairKit', weight: 2 },
  { kind: 'sword', weight: 1 },
];

/** Crates dropped for a reward tier, given how many players are in the room. */
export function cratesForTier(tier: RewardTier, players: number): number {
  if (tier >= 2) return Math.max(2, players); // full: ~one each
  if (tier === 1) return Math.max(1, Math.ceil(players / 2)); // reduced
  return 0;
}

// ── zombie targeting (this milestone) ──
// Zombies default to attacking the BASE. The FIRST time a survival player enters a
// zombie's sight, it rolls once: this chance = switch to chasing that player; otherwise
// ignore them and keep heading for the base (and never re-roll on that same player).
export const ZOMBIE_TARGET_CHANCE = 0.5;

// ── anti-tower griefing (Pass 2) ──
// When a zombie can't reach its player target (e.g. someone pillared up on placed
// blocks), it smashes the player-placed block in its way instead. It NEVER breaks
// terrain or the base — only blocks players placed this match.
export const ZOMBIE_STUCK_SEC = 0.7; // time pushing fruitlessly toward a target before it turns on blocks
export const ZOMBIE_BLOCK_BREAK_SEC = 1.6; // time to chew through one placed block (the "short delay")
// Progressive crack stages a block passes through while being chewed (Minecraft-style).
// The server quantises breakProgress/ZOMBIE_BLOCK_BREAK_SEC into 1..N and only emits a
// blockCrack event when the stage advances; the client renders N crack textures.
export const BLOCK_CRACK_STAGES = 8;

// ── damage aggro (this milestone) ──
// A zombie heading for the base that gets HIT by a player immediately retargets that
// attacker, overriding any prior per-player "ignore" roll. A damage-forced target is
// leashed to the (halved) SIGHT range, not chaseRange: if the attacker leaves sight the
// zombie gives up and returns to the base (re-aggros only on another hit).

// ── question flow ──
export const QUESTION_DISCONNECT_SKIP_SEC = 5; // re-pick if the called-on player drops

// ── mid-wave question scheduling (this milestone) ──
// The team question now fires DURING a wave at random moments (the between-wave
// question phase is gone). Each wave schedules 1–2 questions; each fires after a
// random delay within the window below (also the gap between questions in a wave).
export const QUESTIONS_PER_WAVE_MIN = 1;
export const QUESTIONS_PER_WAVE_MAX = 2;
export const QUESTION_DELAY_MIN_SEC = 8;
export const QUESTION_DELAY_MAX_SEC = 22;

// ── opt-in question accept flow (this milestone) ──
// When the rotation picks a player they first get an ACCEPT prompt (not the question).
// Accept within QUESTION_DECIDE_SEC → the real question opens; decline / time out →
// pass to the next player. After QUESTION_MAX_DECLINES in a row, resolve unanswered.
export const QUESTION_DECIDE_SEC = 10; // seconds to accept the prompt
export const QUESTION_MAX_DECLINES = 3; // consecutive declines/timeouts → reduced reward, move on
export const QUESTION_ACCEPT_BONUS = 15; // personal coins for accepting AND answering correctly

// ── reconnect ──
// A player who drops mid-game keeps their slot (hp/inventory/position) this long,
// so a wifi blip + auto-reconnect resumes the same identity instead of resetting.
export const RECONNECT_GRACE_SEC = 45;

// ── networking / sim cadence (§0) ──
export const SERVER_TICK_HZ = 20;
export const SNAPSHOT_HZ = 12;
export const CLIENT_INPUT_HZ = 20;
export const INTERP_DELAY_MS = 100;
export const MAX_PLAYERS = 40;

// ── P0 hardening: server-side trust limits ──
// The threat model is a student with devtools: any message, any order, any rate, any
// payload. Everything below is a server-enforced ceiling — never a client-side hint.
export const MAX_WS_PAYLOAD_BYTES = 64 * 1024; // ws frame cap (no real message is near this)
export const MAX_SOCKETS_PER_ADDRESS = 8; // concurrent sockets from one machine
export const MAX_MSGS_PER_SEC = 90; // per-client message rate (move alone is 20/s)
export const MAX_EDITS_PER_SEC = 12; // per-client break/place rate
export const CHAT_MIN_INTERVAL_SEC = 0.6; // per-client gap between chat messages
export const MAX_SKIN_ID_LEN = 32; // skin ids are re-broadcast to everyone — cap the amplification

/** Camera height above the player's feet. Shared so the SERVER measures interaction
 *  reach from the same origin the client raycasts from — a mismatch here shows up as
 *  randomly-dropped block edits at the far end of the crosshair. */
export const PLAYER_EYE_HEIGHT = 1.62;

/** Max distance from a player's eye to the CENTRE of a block they may break or place.
 *  The client raycasts to REACH = 6 measured to the block's entry FACE, so a legitimate
 *  target centre can be 6 + √3/2 ≈ 6.87 away, plus up to ~0.6 blocks of travel since the
 *  last move packet (20 Hz × 12 blocks/sec sprinting). 8 clears that; the exploit this
 *  blocks is building across the 128-block arena. */
export const MAX_EDIT_REACH = 8;
/** Hard ceiling on accepted HORIZONTAL client movement (blocks/sec). Walk 5.2 × sprint
 *  1.7 × maxed Swift Boots (1 + 2×0.18) = 12.02 — anything past this is a teleport.
 *  Ghosts fly far faster (14 × 2.2) and are exempted in acceptMove instead. */
export const MAX_MOVE_SPEED = 16;
/** Ceiling on accepted DOWNWARD movement. Falling is capped at TERMINAL = 55 blocks/sec
 *  in the client controller, so the vertical budget MUST be generous or a legitimate fall
 *  through a lag spike gets rubber-banded back up. Upward movement is held to
 *  MAX_MOVE_SPEED instead (jump is 8.6), so a teleport upward is still caught. */
export const MAX_FALL_SPEED = 60;
/** Extra travel allowed per move packet, absorbing lag spikes and knockback impulses. */
export const MOVE_TOLERANCE_BLOCKS = 4;
/** After a server-issued correction (respawn/teleport) skip the continuity check briefly. */
export const MOVE_GRACE_SEC = 1.5;

/** Bonus questions a ghost may be offered per death — stops a dead student farming
 *  base repair (which can stall a wave forever) and the stats CSV. */
export const MAX_GHOST_QUESTIONS_PER_DEATH = 3;
/** LAST-RESORT unstick for a wave with no living survival players.
 *
 *  A team wipe is supposed to end in DEFEAT: ghosts can't kill, so the zombies grind the
 *  base down and `endGame(false)` fires. That path is guaranteed to terminate now that
 *  ghost repair is capped (MAX_GHOST_QUESTIONS_PER_DEATH × GHOST_BASE_REPAIR is finite,
 *  while zombie damage is not) — so this timeout must be LONG enough never to pre-empt it,
 *  or dying as a team would carry no cost at all. It only catches the pathological case
 *  where nothing can damage the base either. */
export const NO_SURVIVOR_WAVE_TIMEOUT_SEC = 240;
/** A disconnected host is considered abandoned after this long: the room auto-unpauses
 *  and the host slot can be reclaimed, so a teacher's dead laptop can't freeze the room. */
export const HOST_ABANDON_SEC = 20;
