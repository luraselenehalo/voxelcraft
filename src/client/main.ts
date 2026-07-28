import * as THREE from 'three';
import './style.css';
import './ui/crosshair.css';
import './ui/menu.css';

import { Engine } from './core/Engine';
import { Input } from './core/Input';
import { Audio } from './core/Audio';
import { Atmosphere } from './core/Atmosphere';
import { Sky } from './core/Sky';
import { CandleLights } from './core/CandleLights';
import { Particles } from './core/Particles';
import { detectQuality, isMobile } from './core/DeviceProfile';
import { WakeLock } from './core/WakeLock';
import { TouchControls } from './ui/TouchControls';
import type { Settings } from './core/Settings';

import { World } from './world/World';
import { Generator, SEA_LEVEL } from './world/Generator';
import { ChunkManager } from './world/ChunkManager';
import { WORLD_HEIGHT } from './world/coords';

import { MesherPool } from './mesh/MesherPool';
import { buildAtlas } from './mesh/TextureAtlas';

import { Player, EYE_HEIGHT } from './player/Player';
import { Controller } from './player/Controller';
import { raycastVoxel, type RayHit } from './player/Raycaster';
import { hasFullTopFace, selectionBoxesForKind } from '../shared/blockShapes';
import { resolvePlacement, isShaped } from '../shared/placement';
import { overlapsBlock, type BlockSource } from '../shared/physics';
import { buildFirstPersonArm, buildTexturedArm, skinTextureFromDataURL } from './player/PlayerModel';
import { buildHeldItem } from './player/HeldItem';
import { Mining } from './player/Mining';
import { Avatar } from './player/Avatar';
import { EntityManager } from './entities/EntityManager';
import { ItemDropManager } from './entities/ItemDrops';
import { DropRenderer } from './entities/DropRenderer';
import { HostileMobs } from './entities/HostileMobs';
import { HostileRenderer } from './entities/HostileRenderer';
import { HOSTILE_CAP_DESKTOP, HOSTILE_CAP_MOBILE, PLAYER_ATTACK_COOLDOWN_SEC, PLAYER_ATTACK_REACH, PLAYER_FIST_DAMAGE, PLAYER_KNOCKBACK, dropsForMob } from '../shared/mobs';
import { dropsFor } from '../shared/items';
import { addItem, addStack, consumeSelected, deserializeInventory, heldStack, serializeInventory, takeFromSlot } from '../shared/inventory';
import { createCrafting } from '../shared/crafting';
import { blockForItem, damageStack, isDamageable, itemIdByName, itemName, makeStack, type ItemId, type ItemStack } from '../shared/items';
import { attackDamage, durabilityForBreak, durabilityForHit } from '../shared/tools';
import { lightLevelText, needsSupport } from '../shared/lightRules';
import { breakTimeWith } from '../shared/mining';
import { SurvivalInventory } from './ui/SurvivalInventory';
import { HealthHUD } from './ui/HealthHUD';
import { DeathScreen } from './ui/DeathScreen';
import { Health } from './player/Health';

import { Block, BLOCKS, buildBlockTables, isSolid, SHAPE_KIND_BY_ID } from './blocks/registry';
import { Hotbar } from './ui/Hotbar';
import { DebugHUD } from './ui/DebugHUD';
import { Inventory } from './ui/Inventory';
import { MainMenu } from './ui/MainMenu';
import { PauseMenu } from './ui/PauseMenu';
import { SettingsScreen } from './ui/SettingsScreen';
import { SkinScreen } from './ui/SkinScreen';
import { Chat } from './ui/Chat';
import { MultiplayerFlow } from './ui/mp/MultiplayerFlow';
import { BaseHPBar } from './ui/mp/BaseHPBar';
import { WaveBanner } from './ui/mp/WaveBanner';
import { InventoryHUD } from './ui/mp/InventoryHUD';
import { QuestionOverlay } from './ui/mp/QuestionOverlay';
import { GameOverScreen } from './ui/mp/GameOverScreen';
import { HostPanel } from './ui/mp/HostPanel';
import { ShopScreen } from './ui/mp/ShopScreen';
import { SurvivalHotbar } from './ui/mp/SurvivalHotbar';
import { Toasts } from './ui/mp/Toasts';
import { DamageNumbers } from './net/DamageNumbers';
import { BlockCracks } from './net/BlockCracks';
import { buildWeaponModel } from './player/WeaponModel';
import { NetClient, type JoinInfo, type NetUI } from './net/NetClient';
import type { Connection } from './net/Connection';
import type { LobbyPlayer, PlayerInventory } from '../shared/protocol';
import { BASE_HP, BARRICADE_BLOCK, SPEED_PER_TIER, maxHpFor, WEAPONS, ARMOR_TIERS, POWERUPS } from '../shared/gameRules';
import { SaveManager } from './persistence/SaveManager';

const REACH = 6;

type Screen = 'menu' | 'playing';
type Panel = 'none' | 'pause' | 'settings' | 'skins' | 'inventory' | 'dead';

async function main(): Promise<void> {
  const app = document.getElementById('app') as HTMLElement;

  // --- persistence first (gives us the world seed + settings) ---
  const save = new SaveManager();
  await save.open();
  // first launch: pick a graphics preset that fits this device (the player can
  // still change everything in Settings; their choices persist from then on)
  if (save.isFirstRun()) {
    const q = detectQuality();
    save.saveSettings({ fancy: q.fancy, renderDistance: q.renderDistance, resolution: q.resolution });
  }
  const settings = save.getSettings();

  // --- core systems ---
  const atlas = buildAtlas();
  const engine = new Engine(app);
  const input = new Input(engine.domElement);
  const mobile = isMobile();
  input.touch = mobile;
  if (mobile) document.body.classList.add('mobile');
  const wakeLock = new WakeLock(); // keep the screen on during play (mobile especially)
  const audio = new Audio();
  const atmosphere = new Atmosphere();
  const sky = new Sky(engine.scene);

  const world = new World();
  const generator = new Generator(save.getSeed());
  const tables = buildBlockTables();
  const pool = new MesherPool(tables, atlas.info);
  const chunks = new ChunkManager(world, generator, pool, engine.scene, atlas, save, tables);

  const player = new Player();
  // what makes slabs and stairs walkable: without a step-up they are decoration you have
  // to jump onto. Opt-in per body, so mobs (which auto-hop already) and item drops
  // (which must not climb walls) are unaffected — see shared/physics.ts.
  player.stepHeight = 0.55;
  const controller = new Controller(player, world, input);
  const entities = new EntityManager(engine.scene, world, generator, chunks);
  const candleLights = new CandleLights(engine.scene, world);
  const particles = new Particles(engine.scene, world, atlas);
  // ground items (single-player survival). The simulation is pure; the renderer batches
  // every drop of one type into a single instanced draw call.
  const itemDrops = new ItemDropManager(world);
  const dropRenderer = new DropRenderer(engine.scene, atlas);
  // night monsters (single-player survival). Simulation is pure; the renderer pools models.
  const hostiles = new HostileMobs(world, mobile ? HOSTILE_CAP_MOBILE : HOSTILE_CAP_DESKTOP, {
    onPlayerHit: (damage, fx, fz) => {
      const landed = health.damage(damage, 'mob');
      if (landed > 0) {
        // the client owns movement, so knockback is applied straight to our velocity
        const dx = player.position.x - fx;
        const dz = player.position.z - fz;
        const d = Math.hypot(dx, dz) || 1;
        player.velocity.x += (dx / d) * 5;
        player.velocity.z += (dz / d) * 5;
        player.velocity.y = Math.max(player.velocity.y, 4);
      }
    },
    onDeath: (kind, x, y, z) => {
      particles.burst(x, y + 0.5, z, Block.Poppy, 5); // a small red puff
      for (const stack of dropsForMob(kind)) itemDrops.spawn(x, y + 0.5, z, { ...stack });
    },
  });
  const hostileRenderer = new HostileRenderer(engine.scene);
  let attackCooldown = 0;

  /** Survival slots (9 hotbar + 27 main), restored from the last session. */
  const survivalInv = deserializeInventory(save.getStoredInventory());
  const avatar = new Avatar(engine.scene); // third-person body

  // --- pick a dry spawn near origin and pre-generate around it ---
  const spawn = findSpawn(generator);
  player.position.set(spawn.x, spawn.y, spawn.z);
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      chunks.ensureColumnNow(Math.floor(spawn.x / 16) + dx, Math.floor(spawn.z / 16) + dz);
    }
  }
  chunks.settleInitialLight(); // fully light the spawn area before the first frame
  entities.seedAround(player.position);

  // --- block highlight box ---
  // Outlines the block's REAL shape, so aiming at a slab does not draw a full cube around
  // half a block of air. Geometry is cached per (id, state): the frame loop only rebuilds
  // when the thing under the crosshair actually changes shape.
  const highlight = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.5 }),
  );
  highlight.visible = false;
  engine.scene.add(highlight);
  const outlineCache = new Map<number, THREE.BufferGeometry>();
  let outlineKey = -1;

  const outlineFor = (id: number, state: number): THREE.BufferGeometry => {
    const key = (id << 8) | state;
    let geo = outlineCache.get(key);
    if (geo) return geo;
    const boxes = selectionBoxesForKind(SHAPE_KIND_BY_ID[id] ?? 0, state);
    const pts: number[] = [];
    const E = 0.002; // nudge outward so the line is not co-planar with the surface
    for (const b of boxes) {
      const xs = [b.minX - E, b.maxX + E];
      const ys = [b.minY - E, b.maxY + E];
      const zs = [b.minZ - E, b.maxZ + E];
      const c = (i: number, j: number, k: number): [number, number, number] => [xs[i]!, ys[j]!, zs[k]!];
      const edges: [number[], number[]][] = [];
      for (let a = 0; a < 2; a++)
        for (let bb = 0; bb < 2; bb++) {
          edges.push([c(0, a, bb), c(1, a, bb)]);
          edges.push([c(a, 0, bb), c(a, 1, bb)]);
          edges.push([c(a, bb, 0), c(a, bb, 1)]);
        }
      for (const [p0, p1] of edges) pts.push(...p0, ...p1);
    }
    geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    outlineCache.set(key, geo);
    return geo;
  };

  // --- crosshair (shown only while playing) ---
  const crosshair = document.createElement('div');
  crosshair.id = 'crosshair';
  crosshair.style.display = 'none';
  app.appendChild(crosshair);

  // --- first-person hand (viewmodel) ---
  // handRoot: places the arm in the bottom-right corner, angled toward centre.
  // swingPivot (child): rotated about the shoulder for the punch animation.
  const HAND_BASE = new THREE.Vector3(0.7, -0.62, -1.0);
  const handRoot = new THREE.Group();
  handRoot.position.copy(HAND_BASE);
  handRoot.rotation.set(-0.15, 0.2, 0.6);
  handRoot.scale.setScalar(0.5);
  const swingPivot = new THREE.Group();
  handRoot.add(swingPivot);
  let armObj: THREE.Object3D | null = null;
  const rebuildHand = (): void => {
    if (armObj) swingPivot.remove(armObj);
    const s = save.getSettings();
    if (s.skinId === 'custom' && s.customSkin) {
      armObj = buildTexturedArm(skinTextureFromDataURL(s.customSkin), s.slim);
    } else {
      armObj = buildFirstPersonArm(s.skinId);
    }
    swingPivot.add(armObj);
  };
  rebuildHand();
  avatar.rebuild(settings);
  let viewMode = 0; // 0 first-person, 1 third-back, 2 third-front
  // held item, gripped by the fist, swings with the arm
  const heldPivot = new THREE.Group();
  // sits clear above the fist (arm box tops out at y≈0.95) so the block never
  // intersects the arm — no z-fighting / flicker while walking
  heldPivot.position.set(0.0, 1.34, 0.18);
  heldPivot.rotation.set(0.42, 0.62, 0.0);
  heldPivot.scale.setScalar(0.4);
  swingPivot.add(heldPivot);
  let heldKey = ''; // what the hand currently holds (block id, or weapon type) — rebuild on change
  const refreshHeld = (): void => {
    while (heldPivot.children.length) heldPivot.remove(heldPivot.children[0]!);
    let m: THREE.Object3D | null = null;
    if (net && net.role !== 'host') {
      // survival: hold the selected weapon's model (slots 0/1), or the barricade block (slot 2)
      const w = survivalSlot <= 1 ? net.inv.weapons[survivalSlot] : undefined;
      m = w ? buildWeaponModel(w.type) : buildHeldItem(atlas, BARRICADE_BLOCK);
    } else {
      m = buildHeldItem(atlas, player.selected);
    }
    if (m) heldPivot.add(m);
  };
  engine.setViewmodel(handRoot);
  // single walk-bob: phase advances; amplitude EASES with speed (0 when idle → no
  // idle/walk overlap, no abrupt switching).
  let bobPhase = 0;
  let bobAmp = 0;
  let swingT = 0; // 0 = idle; runs 0→1 over one swing
  const triggerSwing = (): void => {
    if (swingT <= 0) swingT = 0.0001;
  };

  // --- HUD + hotbar ---
  const hud = new DebugHUD(app);
  hud.setVisible(false);
  const hotbar = new Hotbar(
    app,
    settings.hotbar as Block[],
    atlas,
    (b) => (player.selected = b),
    (slots) => save.saveSettings({ hotbar: slots }),
  );
  player.selected = hotbar.selected;

  // --- settings application ---
  // Fast mode caps the heavy levers (it doesn't overwrite the user's sliders).
  const FAST_RD_CAP = 6;
  const FAST_RES_CAP = 0.85;
  const SUN_SHADOW_STRENGTH = 0.45;
  let dayLength = settings.dayLengthSeconds;
  const applyFog = (): void => {
    const far = chunks.getRenderDistance() * 16 * 0.95;
    engine.setFog(far * 0.5, far);
  };
  const applySettings = (s: Settings): void => {
    const fancy = s.fancy && !mobile; // mobile is forced to the Fast preset (weak GPUs)
    // graphics quality
    chunks.setSmoothLighting(fancy);
    engine.setSunShadows(fancy);
    chunks.terrainUniforms.uSunShadowStrength.value = fancy ? SUN_SHADOW_STRENGTH : 0;
    engine.setGodRays(fancy); // screen-space sun shafts, Fancy only
    sky.setSimple(!fancy);
    // Fast caps render distance + resolution for FPS
    chunks.setRenderDistance(fancy ? s.renderDistance : Math.min(s.renderDistance, FAST_RD_CAP));
    engine.setResolution(fancy ? s.resolution : Math.min(s.resolution, FAST_RES_CAP));
    engine.setAutoResolution(s.autoPerformance); // dynamic scaling toward smooth FPS
    applyFog();
    engine.setFov(s.fov);
    controller.setSensitivity(s.mouseSensitivity);
    controller.invertY = s.invertY;
    audio.setVolume(s.volume);
    dayLength = s.dayLengthSeconds;
  };
  const changeSettings = (partial: Partial<Settings>): void => applySettings(save.saveSettings(partial));
  applySettings(settings);

  // --- placeable blocks for the creative inventory ---
  const PLACEABLE = (Object.values(Block).filter((v) => typeof v === 'number') as Block[]).filter(
    (b) => b !== Block.Air && b !== Block.Bedrock,
  );

  // ---------------- screen / panel state machine ----------------
  let screen: Screen = 'menu';
  let panel: Panel = 'none';
  let settingsReturn: 'menu' | 'pause' = 'menu';
  let skinsReturn: 'menu' | 'pause' = 'menu';

  const hideAllPanels = (): void => {
    pauseMenu.hide();
    settingsScreen.hide();
    skinScreen.hide();
    inventory.setOpen(false);
    survivalInventory.setOpen(false);
  };

  const enterPlay = (): void => {
    mainMenu.hide();
    hideAllPanels();
    screen = 'playing';
    panel = 'none';
    applyModeUi(save.getSettings().gamemode); // survival restores its stacks + counts
    hud.setVisible(true);
    input.requestLock();
    audio.resume();
    wakeLock.enable();
  };

  const backToTitle = (): void => {
    wakeLock.disable();
    // leaving a co-op session: the arena replaced the single-player world and a live
    // NetClient is still streaming — a full reload is the clean, safe teardown (the
    // game-over path does the same). Without it, single-player afterward stays in co-op mode.
    if (net) {
      location.reload();
      return;
    }
    hideAllPanels();
    panel = 'none';
    screen = 'menu';
    hud.setVisible(false);
    mainMenu.show();
  };

  const resumeGame = (): void => {
    pauseMenu.hide();
    panel = 'none';
    input.requestLock();
  };

  const openSettings = (from: 'menu' | 'pause'): void => {
    settingsReturn = from;
    if (from === 'menu') mainMenu.hide();
    else pauseMenu.hide();
    settingsScreen.show();
    panel = 'settings';
  };
  const closeSettings = (): void => {
    settingsScreen.hide();
    if (settingsReturn === 'menu') {
      mainMenu.show();
      panel = 'none';
    } else {
      pauseMenu.show();
      panel = 'pause';
    }
  };

  const openSkins = (from: 'menu' | 'pause'): void => {
    skinsReturn = from;
    if (from === 'menu') mainMenu.hide();
    else pauseMenu.hide();
    skinScreen.show();
    panel = 'skins';
  };
  const closeSkins = (): void => {
    skinScreen.hide();
    if (skinsReturn === 'menu') {
      mainMenu.show();
      panel = 'none';
    } else {
      pauseMenu.show();
      panel = 'pause';
    }
  };

  const toggleInventory = (): void => {
    if (screen !== 'playing') return;
    if (net && net.role !== 'host') return; // survival players use the item strip; the host gets the creative inventory
    // survival has real stacks, so E opens the 36-slot screen rather than the block palette
    const screenToOpen = survivalLocal() ? survivalInventory : inventory;
    if (panel === 'inventory') {
      inventory.setOpen(false);
      survivalInventory.setOpen(false);
      panel = 'none';
      input.requestLock();
    } else if (panel === 'none') {
      screenToOpen.setOpen(true);
      panel = 'inventory';
      document.exitPointerLock();
    }
  };

  // --- multiplayer co-op flow (Phase 8): lobby/join (M1) → arena world (M2) ---
  const mp = new MultiplayerFlow(app, {
    onExit: () => mainMenu.show(),
    onStarted: (conn, _role, players, joinInfo) => startMultiplayer(conn, players, joinInfo),
  });

  // --- screens ---
  const mainMenu = new MainMenu(app, atlas, {
    onPlay: enterPlay,
    onMultiplayer: () => {
      mainMenu.hide();
      mp.openJoin();
    },
    onSkins: () => openSkins('menu'),
    onSettings: () => openSettings('menu'),
    onNewWorld: () => {
      void save.reset().then(() => location.reload());
    },
  });
  const pauseMenu = new PauseMenu(app, {
    onResume: resumeGame,
    onSettings: () => openSettings('pause'),
    onSkins: () => openSkins('pause'),
    onQuit: backToTitle,
  });
  const settingsScreen = new SettingsScreen(
    app,
    settings,
    (partial) => {
      // a gamemode change has side effects (stop mining, drop creative flight), so route
      // it through the one handler instead of letting it slip in as a plain setting
      if (partial.gamemode && partial.gamemode !== save.getSettings().gamemode) setGamemode(partial.gamemode);
      else changeSettings(partial);
    },
    closeSettings,
  );
  const skinScreen = new SkinScreen(
    app,
    settings.skinId,
    settings.customSkin,
    settings.slim,
    {
      onSelectPreset: (id) => {
        save.saveSettings({ skinId: id });
        rebuildHand();
        avatar.rebuild(save.getSettings());
      },
      onUpload: (dataURL) => {
        save.saveSettings({ skinId: 'custom', customSkin: dataURL });
        rebuildHand();
        avatar.rebuild(save.getSettings());
      },
      onSlim: (slim) => {
        save.saveSettings({ slim });
        rebuildHand();
        avatar.rebuild(save.getSettings());
      },
    },
    closeSkins,
  );
  const inventory = new Inventory(app, atlas, hotbar, PLACEABLE);

  // ── survival inventory (9 hotbar + 27 main) ─────────────────────────────────────────
  const persistInventory = (): void => save.saveInventory(serializeInventory(survivalInv));
  /** Mirror the survival slots onto the bottom bar, counts and all. */
  const syncSurvivalHotbar = (): void => {
    for (let i = 0; i < 9; i++) {
      const s = survivalInv.slots[i];
      // setStack cannot show a tool (it takes a Block); setSurvivalStack draws the item
      hotbar.setStack(i, (s ? blockForItem(s.item) : null) ?? Block.Air, s?.count ?? 0);
      hotbar.setSurvivalStack(i, s ?? null);
    }
  };
  /** Throw a stack into the world in front of the player's eyes. */
  const dropStack = (stack: ItemStack): void => {
    if (stack.count <= 0) return;
    itemDrops.spawn(eye.x + dir.x * 0.6, eye.y - 0.2, eye.z + dir.z * 0.6, { ...stack }, { x: dir.x, y: dir.y * 0.4, z: dir.z });
  };
  /** The 2x2 crafting grid. Transient: never persisted, always emptied back into the
   *  inventory when the screen closes (see returnCraftingGrid). */
  const crafting = createCrafting(2, 2);
  const survivalInventory = new SurvivalInventory(app, atlas, survivalInv, crafting, {
    onChange: () => {
      syncSurvivalHotbar();
      persistInventory();
    },
    onDrop: dropStack,
  });

  // ── survival health (single-player) ──────────────────────────────────────────────────
  const healthHUD = new HealthHUD(app);
  const CAUSE_TEXT: Record<string, string> = {
    fall: 'You hit the ground too hard',
    drown: 'You drowned',
    suffocate: 'You suffocated in a wall',
    void: 'You fell out of the world',
    mob: 'You were slain',
    generic: 'You died',
  };
  /** The spawn column, with Y taken from the LIVE world so a mined-out spawn still works. */
  const respawnPos = (): { x: number; y: number; z: number } => {
    const x = Math.floor(spawn.x);
    const z = Math.floor(spawn.z);
    for (let y = WORLD_HEIGHT - 2; y > 0; y--) {
      if (isSolid(world.getBlock(x, y, z)) && !isSolid(world.getBlock(x, y + 1, z)) && !isSolid(world.getBlock(x, y + 2, z))) {
        return { x: x + 0.5, y: y + 1, z: z + 0.5 };
      }
    }
    return { x: spawn.x, y: spawn.y, z: spawn.z };
  };
  const health = new Health({
    onHurt: (hits) => {
      lastDamageCause = hits[hits.length - 1]?.cause ?? 'generic';
      flashHurt();
    },
    onChange: (st) => {
      healthHUD.set(st.health, st.air);
      save.saveHealth({ health: st.health, air: st.air });
    },
    onDeath: () => {
      // close the inventory FIRST: a stack on the cursor lives in no slot, so it would be
      // deleted rather than dropped by the spill below
      survivalInventory.setOpen(false);
      const at = player.position;
      for (let i = 0; i < survivalInv.slots.length; i++) {
        const s = survivalInv.slots[i];
        if (!s) continue;
        itemDrops.spawn(at.x, at.y + 0.5, at.z, { ...s });
        survivalInv.slots[i] = null;
      }
      syncSurvivalHotbar();
      persistInventory();
      hostiles.clear();
      hostileRenderer.clear();
      const cause = lastDamageCause;
      deathScreen.show(CAUSE_TEXT[cause] ?? CAUSE_TEXT.generic!);
      panel = 'dead';
      document.exitPointerLock();
    },
  });
  let lastDamageCause = 'generic';
  const deathScreen = new DeathScreen(app, {
    onRespawn: () => {
      const p = respawnPos();
      player.position.set(p.x, p.y, p.z);
      player.velocity.set(0, 0, 0);
      health.respawn();
      health.resetFall(); // the teleport must not be booked as a fall
      deathScreen.hide();
      panel = 'none';
      input.requestLock();
    },
    onQuit: () => {
      deathScreen.hide();
      panel = 'none';
      backToTitle();
    },
  });
  {
    const stored = save.getStoredHealth();
    if (stored) health.load(stored.health ?? 20, stored.air ?? 300);
  }

  // --- chat + creative commands ---
  const blockByName = new Map<string, Block>();
  for (const id of PLACEABLE) blockByName.set(BLOCKS[id].name.toLowerCase(), id);

  const runCommand = (cmd: string, args: string[]): void => {
    switch (cmd) {
      case 'help':
        chat.addMessage(
          'Commands: /gamemode <creative|survival> /time <day|night|noon|0..1> /tp <x y z> /give <block> /rd <n> /freeze /clear',
        );
        break;
      case 'gamemode':
      case 'gm': {
        if (net) {
          chat.addMessage('Game mode is fixed in a co-op session.');
          break;
        }
        const a = (args[0] ?? '').toLowerCase();
        const mode = a === 'survival' || a === 's' || a === '1' ? 'survival' : a === 'creative' || a === 'c' || a === '0' ? 'creative' : null;
        if (!mode) {
          chat.addMessage(`Usage: /gamemode <creative|survival>  (now: ${save.getSettings().gamemode})`);
          break;
        }
        setGamemode(mode);
        chat.addMessage(`Game mode: ${mode}`);
        break;
      }
      case 'time': {
        const a = (args[0] ?? '').toLowerCase();
        const named: Record<string, number> = { day: 0.5, noon: 0.5, night: 0.0, midnight: 0.0, sunrise: 0.25, sunset: 0.75 };
        const v = a in named ? named[a]! : Number(a);
        if (!Number.isNaN(v)) {
          timeOfDay = ((v % 1) + 1) % 1;
          chat.addMessage(`Time set to ${a || v}`);
        } else chat.addMessage('Usage: /time <day|night|noon|sunrise|sunset|0..1>');
        break;
      }
      case 'tp': {
        const [x, y, z] = args.map(Number);
        if ([x, y, z].every((n) => !Number.isNaN(n))) {
          player.position.set(x!, y!, z!);
          player.velocity.set(0, 0, 0);
          chat.addMessage(`Teleported to ${x}, ${y}, ${z}`);
        } else chat.addMessage('Usage: /tp <x> <y> <z>');
        break;
      }
      case 'give': {
        // survival: /give <item> [count] adds real stacks. creative: put it in the hand.
        if (survivalLocal()) {
          const maybeCount = Number(args[args.length - 1]);
          const hasCount = args.length > 1 && Number.isFinite(maybeCount);
          const wanted = hasCount ? Math.max(1, Math.min(640, Math.floor(maybeCount))) : 1;
          const rawName = (hasCount ? args.slice(0, -1) : args).join(' ');
          // the candle was renamed to torch in P3; keep the old name working
          const item = itemIdByName(rawName.toLowerCase() === 'candle' ? 'torch' : rawName);
          if (item === null) {
            chat.addMessage(`No such item: "${args.join(' ')}"`);
            break;
          }
          const left = addItem(survivalInv, item, wanted);
          syncSurvivalHotbar();
          persistInventory();
          if (panel === 'inventory') survivalInventory.refresh();
          chat.addMessage(
            left > 0 ? `Gave ${wanted - left} ${itemName(item)} — inventory full, ${left} lost` : `Gave ${wanted} ${itemName(item)}`,
          );
          break;
        }
        const name = args.join(' ').toLowerCase();
        const block = blockByName.get(name);
        if (block !== undefined) {
          hotbar.setSlot(hotbar.activeIndex, block);
          chat.addMessage(`Gave ${BLOCKS[block].name}`);
        } else chat.addMessage(`No such block: "${name}"`);
        break;
      }
      case 'rd': {
        const n = Number(args[0]);
        if (!Number.isNaN(n)) {
          changeSettings({ renderDistance: n });
          chat.addMessage(`Render distance: ${chunks.getRenderDistance()}`);
        } else chat.addMessage('Usage: /rd <2..16>');
        break;
      }
      case 'freeze':
        timePaused = !timePaused;
        chat.addMessage(`Day cycle ${timePaused ? 'frozen' : 'resumed'}`);
        break;
      case 'clear':
        chat.clear();
        break;
      default:
        chat.addMessage(`Unknown command: /${cmd}  (try /help)`);
    }
  };

  const chat = new Chat(app, {
    onSubmit: (text) => {
      if (text.startsWith('/')) {
        const parts = text.slice(1).trim().split(/\s+/);
        runCommand((parts[0] ?? '').toLowerCase(), parts.slice(1));
      } else if (net) {
        net.sendChat(text); // server broadcasts to the whole room
      } else {
        chat.addMessage(`<Player> ${text}`);
      }
    },
    onClose: () => input.setTextCapture(false),
  });
  chat.addMessage('Welcome to VoxelCraft! Press T to chat, /help for commands.');

  // ---------------- gameplay actions ----------------
  let currentHit: RayHit | null = null;
  let timeOfDay = 0.3;
  let timePaused = false;
  let net: NetClient | null = null; // co-op session (null = single-player)
  let coopModal: 'none' | 'gameover' | 'hostpanel' | 'shop' = 'none'; // co-op overlay that grabs the cursor
  let skipVoted = false; // local: this player's prep-phase ready/skip vote
  // between-wave quiz: the called-on player answers with number keys (stays pointer-locked)
  let questionActive = false;
  let questionIsTarget = false;
  // opt-in accept window (precedes the question): picked player presses F / taps to accept
  let offerActive = false;
  let offerIsTarget = false;
  let offerQid = -1;
  let coopGhost = false; // local player is currently a dead ghost
  let lastSpaceTap = -1; // for the host's double-tap-space fly toggle
  let qHideTimer: number | null = null; // pending question-result auto-hide
  let camShake = 0; // decaying camera-shake magnitude (blocks) when the local player is hit
  let survivalSlot = 0; // selected 3-slot hotbar index (0/1 weapons, 2 blocks)
  let prevInv: PlayerInventory | null = null; // last inventory, for pickup-toast diffs
  const baseHpBar = new BaseHPBar(app); // co-op base + player HP HUD
  const waveBanner = new WaveBanner(app); // co-op phase/wave status
  const inventoryHud = new InventoryHUD(app); // co-op quick-use strip (coins/potion/repair/armor/powerups)
  const survivalHotbar = new SurvivalHotbar(app); // co-op 3-slot hotbar (2 weapons + blocks)
  const toasts = new Toasts(app); // co-op pickup notifications (bottom-right)
  const damageNumbers = new DamageNumbers(engine.scene); // floating combat damage numbers
  const blockCracks = new BlockCracks(engine.scene); // co-op progressive block-break crack overlay
  const questionOverlay = new QuestionOverlay(app); // co-op quiz (offer + answer)
  const gameOverScreen = new GameOverScreen(app); // co-op victory/defeat
  // prep-phase hint banner: "Press M to open the Shop"
  const shopHint = document.createElement('div');
  shopHint.id = 'shop-hint';
  shopHint.className = 'hidden';
  shopHint.innerHTML = '🛒 Press <b>M</b> to open the Shop';
  app.appendChild(shopHint);

  // ── cursor ownership ───────────────────────────────────────────────────────────────
  // Single source of truth for "a UI element currently owns the cursor for THIS client".
  // While true: a click on empty space must NOT (re)lock the pointer, we must not auto-pop
  // the pause menu on losing lock, and the deferred re-lock retry must not fire. Every close
  // handler clears its flag (coopModal='none', questionActive=false, …) BEFORE calling
  // requestLock, so this reads false there and the deliberate re-lock proceeds.
  const uiOwnsCursor = (): boolean =>
    panel !== 'none' || coopModal !== 'none' || (questionActive && questionIsTarget) || chat.isOpen;
  // veto the Input re-lock retry timer so it can't grab the cursor back behind an open UI
  input.shouldLock = () => screen === 'playing' && !uiOwnsCursor();

  // selecting a weapon slot equips that weapon on the server; slot 2 is block-placement mode
  survivalHotbar.onSelect = (slot) => {
    survivalSlot = slot;
    if (net && net.role !== 'host' && slot <= 1 && net.inv.weapons[slot]) {
      net.sendShop({ kind: 'setActiveWeapon', slot });
    }
  };

  // small co-op status overlays (role chip, paused banner, ghost banner)
  const roleChip = document.createElement('div');
  roleChip.id = 'coop-role';
  roleChip.className = 'hidden';
  const pausedOverlay = document.createElement('div');
  pausedOverlay.id = 'coop-paused';
  pausedOverlay.className = 'hidden';
  pausedOverlay.textContent = 'PAUSED';
  const ghostBanner = document.createElement('div');
  ghostBanner.id = 'coop-ghost';
  ghostBanner.className = 'hidden';
  ghostBanner.textContent = '👻 You died — fly as a ghost. Answer bonus questions to repair the base. Respawn at wave end.';
  // red screen vignette flashed when the local player is hit (pure CSS, mobile-safe)
  const hitVignette = document.createElement('div');
  hitVignette.id = 'hit-vignette';
  // "⚠️ Base under attack!" alert banner (throttled by the server)
  const baseAlert = document.createElement('div');
  baseAlert.id = 'base-alert';
  baseAlert.className = 'hidden';
  baseAlert.textContent = '⚠️ Base under attack!';
  app.append(roleChip, pausedOverlay, ghostBanner, hitVignette, baseAlert);

  let baseAlertTimer: number | null = null;
  const showBaseAlert = (): void => {
    baseHpBar.flash();
    audio.warn();
    baseAlert.classList.remove('hidden');
    baseAlert.classList.remove('show');
    void baseAlert.offsetWidth; // restart the fade
    baseAlert.classList.add('show');
    if (baseAlertTimer) clearTimeout(baseAlertTimer);
    baseAlertTimer = window.setTimeout(() => baseAlert.classList.add('hidden'), 1600);
  };
  const flashHurt = (): void => {
    hitVignette.classList.remove('show');
    void hitVignette.offsetWidth; // restart the CSS fade
    hitVignette.classList.add('show');
    camShake = 0.16; // subtle ~0.2s shake; decays in the main loop
    audio.hurt();
  };

  const hostPanel = new HostPanel(app, {
    onPause: () => net?.sendHostPause(),
    onSkip: () => net?.sendHostSkip(),
    onEnd: () => net?.sendHostEnd(),
    onKick: (pid) => net?.sendHostKick(pid),
    onDifficulty: (d) => {
      net?.sendHostDifficulty(d);
      hostPanel.setDifficulty(d);
    },
    onClose: () => closeHostPanel(),
  });
  const closeHostPanel = (): void => {
    hostPanel.setVisible(false);
    coopModal = 'none';
    if (screen === 'playing' && !uiOwnsCursor()) input.requestLock();
  };
  const openHostPanel = (): void => {
    if (!net || net.role !== 'host') return;
    coopModal = 'hostpanel';
    hostPanel.setVisible(true);
    document.exitPointerLock();
  };

  // shop (survival players, prep phase). Like the host panel it releases pointer lock.
  const shopScreen = new ShopScreen(app, {
    onAction: (a) => net?.sendShop(a),
    onClose: () => closeShop(),
  });
  const closeShop = (): void => {
    shopScreen.setVisible(false);
    coopModal = 'none';
    if (screen === 'playing' && !uiOwnsCursor()) input.requestLock();
  };
  const openShop = (): void => {
    if (!net || net.role === 'host') return; // host is creative, no shop
    coopModal = 'shop';
    shopScreen.update(net.inv, net.coins);
    shopScreen.setVisible(true);
    document.exitPointerLock();
  };
  const toggleShop = (): void => {
    if (coopModal === 'shop') closeShop();
    else if (coopModal === 'none') openShop();
  };

  // hotbar slot selection (host/single-player = creative hotbar; survival's 3-slot
  // hotbar is wired in section H via this same entry point).
  const selectSlot = (i: number): void => {
    if (net && net.role !== 'host') survivalHotbar.select(i);
    else {
      hotbar.setIndex(i);
      if (survivalLocal()) {
        survivalInv.selected = i; // the survival hand follows the same index
        persistInventory();
      }
    }
  };

  // Enter the co-op arena once the host starts (handed a live connection by MultiplayerFlow).
  const startMultiplayer = (conn: Connection, players: LobbyPlayer[], joinInfo: JoinInfo | null): void => {
    if (net) net.dispose(); // defensive: never stack two live NetClients
    questionOverlay.hide();
    gameOverScreen.hide();
    blockCracks.reset(); // no stale crack overlays carried into a fresh session
    mining.stop(); // abandon any single-player dig in progress
    settingsScreen.setModeLocked(true); // co-op rules are the server's, not a local setting
    entities.clear(); // drop single-player mobs
    itemDrops.clear(); // …and any single-player ground items (co-op has its own crates)
    dropRenderer.clear();
    hostiles.clear();
    hostileRenderer.clear();
    healthHUD.setVisible(false);
    deathScreen.hide();

    const coopEvent = (kind: string, data: unknown): void => {
      const d = (data ?? {}) as { wave?: number; by?: string; item?: string; id?: string; kx?: number; kz?: number };
      const mine = d.id === conn.playerId;
      switch (kind) {
        case 'playerHit':
          if (mine) {
            // shove the local player (we own movement) + screen feedback for the victim
            player.velocity.x += d.kx ?? 0;
            player.velocity.z += d.kz ?? 0;
            flashHurt();
          } else if (d.id) {
            net?.flashRemotePlayer(d.id); // others see the victim flash red
          }
          break;
        case 'baseHit':
          showBaseAlert();
          break;
        case 'hit':
        case 'kill': {
          // a player's swing landed on a zombie → red flash + a floating damage number
          const zd = (data ?? {}) as { id?: number; dmg?: number };
          if (net && typeof zd.id === 'number') {
            const pos = net.flashZombie(zd.id);
            if (pos && typeof zd.dmg === 'number') damageNumbers.spawn(zd.dmg, pos.x, pos.y, pos.z, kind === 'kill');
          }
          break;
        }
        case 'blockBreak': {
          // a zombie finished smashing a player-placed block — clear its crack overlay + sound.
          // The fragment burst is spawned by NetClient.applyBlockSet (block→air); don't double it.
          const bd = (data ?? {}) as { x?: number; y?: number; z?: number };
          if (typeof bd.x === 'number' && typeof bd.y === 'number' && typeof bd.z === 'number') {
            blockCracks.clear(bd.x, bd.y, bd.z);
            audio.break();
          }
          break;
        }
        case 'blockCrack': {
          // progressive crack while a zombie chews a placed block (stage 1..N; 0 = give up)
          const cd = (data ?? {}) as { x?: number; y?: number; z?: number; stage?: number };
          if (
            typeof cd.x === 'number' &&
            typeof cd.y === 'number' &&
            typeof cd.z === 'number' &&
            typeof cd.stage === 'number'
          ) {
            blockCracks.set(cd.x, cd.y, cd.z, cd.stage, performance.now());
          }
          break;
        }
        case 'weaponDropped':
          if (mine) chat.addMessage('📦 Dropped a weapon for a teammate to grab.');
          break;
        case 'shopDenied': {
          const reason = (data as { reason?: string })?.reason;
          chat.addMessage(
            reason === 'slots-full'
              ? '🛒 Weapon slots full — sell or drop one first.'
              : reason === 'maxed'
                ? '🛒 Already at max.'
                : '🛒 Not enough coins.',
          );
          break;
        }
        case 'buildStart':
          chat.addMessage(`— Wave ${d.wave ?? '?'}: build your defences! —`);
          break;
        case 'waveStart':
          chat.addMessage(`— Wave ${d.wave ?? '?'} incoming! —`);
          audio.break();
          break;
        case 'pickup':
          if (d.by === conn.playerId) audio.place();
          break;
        case 'baseRepair':
          audio.place();
          break;
        case 'death':
          if (mine) chat.addMessage('💀 You died! Fly as a ghost — answer bonus questions to repair the base.');
          break;
        case 'respawn':
          if (mine) chat.addMessage('✨ Respawned (starting loadout).');
          break;
        case 'antifly':
          if (mine) chat.addMessage('⚠ Flight is disabled for survival players.');
          break;
        default:
          break;
      }
    };

    const ui: NetUI = {
      onInventory: (inv, coins) => {
        inventoryHud.setInventory(inv, coins);
        survivalHotbar.setInventory(inv);
        shopScreen.update(inv, coins);
        touchControls?.setCounts(inv.potions, inv.repairKits); // live counts on the touch quick-use buttons
        controller.speedMultiplier = 1 + inv.speedTier * SPEED_PER_TIER; // Swift Boots
        if (prevInv) for (const t of inventoryGains(prevInv, inv)) toasts.push(t); // pickup notifications
        prevInv = { ...inv, weapons: inv.weapons.map((w) => ({ ...w })) };
      },
      onQuestionOffer: (o, isTarget) => {
        // accept prompt precedes the real question. Target presses F / taps; others wait.
        if (qHideTimer) {
          clearTimeout(qHideTimer);
          qHideTimer = null;
        }
        questionActive = false;
        offerActive = true;
        offerIsTarget = isTarget;
        offerQid = o.qid;
        questionOverlay.showOffer(
          o.targetName,
          isTarget,
          o.decideTime,
          () => net?.sendAcceptQuestion(o.qid), // accept (button / F)
          () => net?.sendDeclineQuestion(o.qid), // pass (button)
        );
      },
      onQuestion: (q, isTarget) => {
        if (qHideTimer) {
          clearTimeout(qHideTimer); // a prior result's auto-hide must not dismiss this new question
          qHideTimer = null;
        }
        offerActive = false;
        questionActive = true;
        questionIsTarget = isTarget;
        // the target answers by CLICKING — release the cursor (B2). 1–4 still work as a
        // bonus shortcut (handled before the lock gate). Re-lock right after answering.
        if (isTarget && !input.touch) document.exitPointerLock();
        questionOverlay.showQuestion(
          { id: q.id, text: q.text, choices: q.choices, answerTime: q.answerTime, targetName: q.targetName, bonus: q.bonus },
          isTarget,
          (choice) => {
            net?.sendAnswer(q.id, choice);
            questionActive = false; // answered → the question no longer owns the cursor
            if (screen === 'playing' && !uiOwnsCursor()) input.requestLock(); // the answer click/key is a gesture
          },
        );
      },
      onQuestionResult: (r) => {
        const wasTarget = questionIsTarget;
        questionActive = false;
        offerActive = false;
        // re-lock the answerer once the question closes (covers a timeout with no answer gesture)
        if (wasTarget && screen === 'playing' && !uiOwnsCursor()) input.requestLock();
        questionOverlay.showResult({
          correct: r.correct,
          correctChoice: r.correctChoice,
          answeredBy: r.answeredBy,
          rewardTier: r.rewardTier,
          bonus: r.bonus,
          coinBonus: r.coinBonus,
        });
        if (qHideTimer) clearTimeout(qHideTimer);
        qHideTimer = window.setTimeout(() => {
          questionOverlay.hide();
          qHideTimer = null;
        }, 3500);
      },
      onGameOver: (stats) => {
        questionActive = false;
        offerActive = false;
        if (qHideTimer) {
          clearTimeout(qHideTimer);
          qHideTimer = null;
        }
        questionOverlay.hide();
        shopScreen.setVisible(false);
        coopModal = 'gameover';
        document.exitPointerLock();
        gameOverScreen.show(stats, () => location.reload());
      },
      onEvent: coopEvent,
      onRoster: (roster) => hostPanel.setPlayers(roster, conn.playerId),
      onError: (reason) => {
        if (reason === 'kicked') {
          // return to a CLEAN menu URL (drop ?host=1) so we don't auto-reconnect into a kick loop
          window.location.href = location.origin + location.pathname;
        }
      },
    };

    net = new NetClient({
      conn,
      scene: engine.scene,
      world,
      chunks,
      generator,
      player,
      chat: { addMessage: (t) => chat.addMessage(t) },
      particles,
      joinInfo,
      ui,
    });
    net.setRoster(players);
    const isHost = conn.role === 'host';
    coopModal = 'none';
    questionActive = false;
    questionIsTarget = false;
    offerActive = false;
    offerIsTarget = false;
    coopGhost = false;
    skipVoted = false;
    survivalSlot = 0;
    prevInv = null;
    shopScreen.setVisible(false);
    controller.speedMultiplier = 1;
    player.flying = false;
    player.noclip = false;
    baseHpBar.setVisible(true);
    waveBanner.setVisible(true);
    // host = creative observer/builder (creative hotbar + fly); survival = 3-slot hotbar +
    // quick-use strip + pickup toasts.
    inventoryHud.setVisible(!isHost);
    survivalHotbar.setVisible(!isHost);
    survivalHotbar.select(0);
    toasts.setVisible(!isHost);
    hotbar.setVisible(isHost);
    if (!isHost) player.selected = BARRICADE_BLOCK; // the hand holds what you place
    roleChip.classList.remove('hidden');
    roleChip.classList.toggle('host', isHost);
    roleChip.textContent = isHost ? '🛠 HOST  ·  H = controls' : '🎮 Player';
    hostPanel.setVisible(false);
    hostPanel.setPlayers(players, conn.playerId);
    engine.setFog(80, 230); // fixed fog for the bounded arena
    mainMenu.hide();
    hideAllPanels();
    screen = 'playing';
    panel = 'none';
    hud.setVisible(true);
    input.requestLock();
    audio.resume();
    wakeLock.enable();
  };
  const dir = new THREE.Vector3(); // look direction (from the player's eye)
  const eye = new THREE.Vector3();
  const THIRD_DIST = 3.4;

  const lookDir = (yaw: number, pitch: number, out: THREE.Vector3): THREE.Vector3 => {
    const cp = Math.cos(pitch);
    return out.set(-cp * Math.sin(yaw), Math.sin(pitch), -cp * Math.cos(yaw));
  };

  // pull the third-person camera in so it doesn't clip into terrain
  const clampCamDist = (ox: number, oy: number, oz: number, maxDist: number): number => {
    for (let d = 0.5; d < maxDist; d += 0.2) {
      if (isSolid(world.getBlock(Math.floor(eye.x + ox * d), Math.floor(eye.y + oy * d), Math.floor(eye.z + oz * d)))) {
        return Math.max(0.4, d - 0.25);
      }
    }
    return maxDist;
  };

  const updateCamera = (): void => {
    const cam = engine.camera;
    if (viewMode === 0) {
      player.applyToCamera(cam);
      return;
    }
    cam.rotation.order = 'YXZ';
    if (viewMode === 1) {
      const dist = clampCamDist(-dir.x, -dir.y, -dir.z, THIRD_DIST);
      cam.position.set(eye.x - dir.x * dist, eye.y - dir.y * dist, eye.z - dir.z * dist);
      cam.rotation.set(player.pitch, player.yaw, 0);
    } else {
      const dist = clampCamDist(dir.x, dir.y, dir.z, THIRD_DIST);
      cam.position.set(eye.x + dir.x * dist, eye.y + dir.y * dist, eye.z + dir.z * dist);
      cam.rotation.set(-player.pitch, player.yaw + Math.PI, 0);
    }
  };

  /**
   * Would a block placed here overlap the player? Tests the block's REAL geometry, so you
   * can lay a slab under your own feet (Minecraft lets you) while a full cube still cannot
   * be placed inside you.
   */
  const placementBlocked = (bx: number, by: number, bz: number, id: number, state: number): boolean => {
    const hw = player.halfWidth;
    const p = player.position;
    const probe: BlockSource = { getBlock: () => id, getState: () => state };
    return overlapsBlock(probe, bx, by, bz, p.x - hw, p.y, p.z - hw, p.x + hw, p.y + player.height, p.z + hw);
  };

  const playerIntersects = (bx: number, by: number, bz: number): boolean =>
    placementBlocked(bx, by, bz, Block.Stone, 0);

  /** Single-player survival? (co-op has its own server-authoritative rules.) */
  const survivalLocal = (): boolean => !net && save.getSettings().gamemode === 'survival';

  /** The item actually in hand. Read from the survival slots, NEVER from the hotbar —
   *  the hotbar stores block ids and cannot represent a tool. */
  const heldItem = (): ItemId | null => (survivalLocal() ? (heldStack(survivalInv)?.item ?? null) : null);

  /** Spend tool durability; clears the slot and plays a snap when it breaks. */
  const wearHeld = (uses: number): void => {
    if (uses <= 0 || !survivalLocal()) return;
    const stack = heldStack(survivalInv);
    if (!stack || !isDamageable(stack.item)) return;
    if (damageStack(stack, uses)) {
      survivalInv.slots[survivalInv.selected] = null;
      audio.break(); // the tool snapped
    }
    syncSurvivalHotbar();
    persistInventory();
    if (panel === 'inventory') survivalInventory.refresh();
  };

  /** Destroy a block in single-player. The one funnel: world → save → re-mesh → FX → drops. */
  const completeBreak = (x: number, y: number, z: number, id: number, tool: ItemId | null = null): void => {
    if (id === Block.Air || id === Block.Bedrock) return;
    if (!world.setBlock(x, y, z, Block.Air)) return;
    save.recordEdit(x, y, z, Block.Air);
    chunks.markDirty(world.affectedChunks(x, y, z));
    chunks.notifyEdit(x, y, z, id, Block.Air);
    particles.burst(x, y, z, id);
    audio.break();
    // creative destroys blocks outright; only survival leaves something to pick up
    if (survivalLocal()) {
      // the harvest gate lives in dropsFor: the wrong tool means no drop at all
      for (const stack of dropsFor(id as Block, tool)) {
        itemDrops.spawn(x + 0.5, y + 0.25, z + 0.5, { ...stack });
      }
      wearHeld(durabilityForBreak(tool, breakTimeWith(tool, id) <= 0));
    }
    // one-step cascade: anything that needed this block as support pops off too
    const above = world.getBlock(x, y + 1, z);
    if (needsSupport(above)) completeBreak(x, y + 1, z, above);
  };

  // Hold-to-break. Single-player only — co-op breaking is an intent sent to the server,
  // which owns the timing, so `mining` is never driven while `net` is set.
  const mining = new Mining({
    onStage: (x, y, z, stage) => blockCracks.set(x, y, z, stage, performance.now()),
    onFeedback: (x, y, z, id) => {
      particles.burst(x, y, z, id, 2); // a couple of dust flecks, not a full shatter
      audio.break();
    },
    onBreak: (cell) => completeBreak(cell.x, cell.y, cell.z, cell.id, heldItem()),
  });
  // TouchControls re-fires onAttack every ~0.22s while the button is held; treat a recent
  // fire as "still holding" so mobile drives the same state machine as a held mouse button.
  let touchAttackUntil = 0;
  const attackHeld = (): boolean => input.isMouseDown(0) || performance.now() < touchAttackUntil;
  /** Minecraft repeats placement every 4 ticks while the use button is held. */
  const PLACE_REPEAT_SEC = 0.2;
  let placeRepeat = 0;

  /** Switch single-player game mode (Settings screen + /gamemode). */
  const setGamemode = (mode: 'creative' | 'survival'): void => {
    changeSettings({ gamemode: mode });
    mining.stop(); // a half-dug block must not carry across a mode change
    applyModeUi(mode);
    if (mode === 'survival') {
      player.flying = false; // flight is creative-only
      player.velocity.set(0, 0, 0);
    }
  };

  /** Point the bottom bar at whichever inventory the current mode owns. */
  const applyModeUi = (mode: 'creative' | 'survival'): void => {
    if (net) return; // co-op drives its own hotbar
    hotbar.setShowCounts(mode === 'survival');
    healthHUD.setVisible(mode === 'survival');
    if (mode === 'survival') healthHUD.set(health.state.health, health.state.air);
    if (mode === 'survival') {
      hotbar.setIndex(survivalInv.selected);
      syncSurvivalHotbar();
    } else {
      // restore the creative palette from settings (survival contents were never saved to it)
      const palette = save.getSettings().hotbar as Block[];
      for (let i = 0; i < 9; i++) hotbar.setStack(i, palette[i] ?? Block.Air, 0);
    }
    if (panel === 'inventory') {
      inventory.setOpen(false);
      survivalInventory.setOpen(false);
      panel = 'none';
    }
  };

  const tryBreak = (): void => {
    if (net?.ghost) return; // ghosts can't interact
    // co-op: a zombie in reach takes priority over breaking a block (melee)
    if (net) {
      const zid = net.findAttackTarget(eye, dir);
      if (zid !== null) {
        net.sendAttack(zid);
        audio.break();
        return;
      }
    }
    if (!currentHit) return;
    const { x, y, z } = currentHit;
    const id = world.getBlock(x, y, z);
    if (id === Block.Air || id === Block.Bedrock) return;
    if (net) {
      net.sendBreak(x, y, z); // server validates + echoes blockSet (applied for everyone)
      audio.break();
      return;
    }
    completeBreak(x, y, z, id);
  };

  const tryPlace = (): void => {
    if (!currentHit) return;
    const x = currentHit.x + currentHit.nx;
    const y = currentHit.y + currentHit.ny;
    const z = currentHit.z + currentHit.nz;
    if (y < 0 || y >= WORLD_HEIGHT) return;
    if (net) {
      // co-op still places at hit+normal, so it keeps the simple "is it free" guard here.
      // Single-player must NOT: resolvePlacement can legitimately return the cell that is
      // already occupied — that is exactly how two slabs merge into a full block.
      if (isSolid(world.getBlock(x, y, z))) return;
      if (net.ghost) return; // ghosts can't build
      // Shaped blocks are single-player only for now: shared/protocol.ts's place/blockSet
      // carry no state field and ServerWorld stores bare ids, so a stair would arrive
      // facing north on every other client AND collide differently on the server than on
      // the placer's screen — which the P0 anti-cheat then reads as a movement violation.
      const wanted = net.role === 'host' ? hotbar.selected : BARRICADE_BLOCK;
      if (isShaped(wanted)) {
        chat.addMessage('Shaped blocks are single-player only for now.');
        return;
      }
      if (net.role === 'host') {
        // host = creative: place the selected hotbar block, unlimited
        const sel = hotbar.selected;
        if (BLOCKS[sel]?.solid && playerIntersects(x, y, z)) return;
        net.sendPlace(x, y, z, sel);
        audio.place();
        return;
      }
      if (survivalSlot !== 2) return; // placing only in block mode (hotbar slot 3)
      if (net.inv.barricades <= 0) return; // survival: out of barricade blocks
      if (playerIntersects(x, y, z)) return; // barricade block is solid
      net.sendPlace(x, y, z, BARRICADE_BLOCK); // server validates inventory + echoes blockSet
      audio.place();
      return;
    }
    // survival places what is actually in the selected slot, and consumes it
    const survival = survivalLocal();
    const held = survival ? survivalInv.slots[survivalInv.selected] : null;
    const block = survival ? blockForItem(held?.item ?? 0) : hotbar.selected;
    if (block === null || block === Block.Air) return; // empty hand

    // Orientation, half, and the slab-merge rule all live in shared/placement.ts — the
    // target cell is NOT simply hit+normal any more (a second slab merges into the cell
    // that already holds the first one).
    const spot = resolvePlacement(
      (qx, qy, qz) => world.getBlock(qx, qy, qz),
      (qx, qy, qz) => world.getState(qx, qy, qz),
      block,
      {
        hitX: currentHit.x,
        hitY: currentHit.y,
        hitZ: currentHit.z,
        nx: currentHit.nx,
        ny: currentHit.ny,
        nz: currentHit.nz,
        hy: currentHit.hy,
        yaw: player.yaw,
      },
    );
    if (!spot) return;
    if (spot.y < 0 || spot.y >= WORLD_HEIGHT) return;
    if (BLOCKS[spot.id as Block]?.solid && placementBlocked(spot.x, spot.y, spot.z, spot.id, spot.state)) return;
    // torches and plants cannot hang in mid-air (a floating torch would light a cave
    // from across the room); Minecraft requires a full flat surface underneath — "solid"
    // is no longer enough, since a bottom slab is solid but its surface is half a block
    // down, which would leave the torch visibly floating
    if (needsSupport(spot.id)) {
      const belowId = world.getBlock(spot.x, spot.y - 1, spot.z);
      const belowState = world.getState(spot.x, spot.y - 1, spot.z);
      if (!isSolid(belowId) || !hasFullTopFace(SHAPE_KIND_BY_ID[belowId] ?? 0, belowState)) return;
    }
    const prev = world.getBlock(spot.x, spot.y, spot.z);
    if (!world.setBlock(spot.x, spot.y, spot.z, spot.id, spot.state)) return;
    if (survival) {
      consumeSelected(survivalInv);
      syncSurvivalHotbar();
      persistInventory();
    }
    // the state MUST reach both the save and the chunk, or an oriented block looks right
    // until you reload and then comes back facing north
    save.recordEdit(spot.x, spot.y, spot.z, spot.id, spot.state);
    chunks.markDirty(world.affectedChunks(spot.x, spot.y, spot.z));
    chunks.notifyEdit(spot.x, spot.y, spot.z, prev, spot.id);
    audio.place();
  };

  // ---------------- input wiring ----------------
  input.onLockChange = (locked) => {
    if (locked) {
      hideAllPanels();
      panel = 'none';
    } else if (screen === 'playing' && panel !== 'dead' && !uiOwnsCursor()) {
      pauseMenu.show();
      panel = 'pause';
    }
  };

  input.onPointerDown = (button) => {
    if (chat.isOpen) return; // typing — don't break/place
    if (net?.paused) return; // game paused by the host
    if (questionActive && questionIsTarget) return; // answering a quiz — clicks go to the answer buttons
    // click-to-(re)lock: a click while playing with no panel re-acquires the pointer
    // (covers any path that left us unlocked); this click only locks, it doesn't act.
    if (screen === 'playing' && !input.touch && !input.locked && !uiOwnsCursor()) {
      input.requestLock();
      return;
    }
    // Single-player breaking runs from the frame loop (hold-to-break), so a press here
    // would double-break. Co-op keeps the one-shot click: it is an intent, not a timer.
    if (button === 0 && net) tryBreak();
    else if (button === 2 && net) tryPlace();
    if (button === 0 || button === 2) triggerSwing();
  };

  input.onWheel = (d) => {
    // survival: the wheel cycles the 3 hotbar slots (their hand is a weapon/block, not a
    // block palette). Host / single-player keep the creative hotbar scroll.
    if (net && net.role !== 'host') survivalHotbar.cycle(d);
    else {
      hotbar.cycle(d);
      if (survivalLocal()) survivalInv.selected = hotbar.activeIndex;
    }
  };

  input.onKeyDown = (code) => {
    if (code === 'Escape') {
      if (coopModal === 'hostpanel') closeHostPanel();
      else if (coopModal === 'shop') closeShop();
      else if (panel === 'inventory') toggleInventory();
      else if (panel === 'settings') closeSettings();
      else if (panel === 'skins') closeSkins();
      else if (panel === 'pause') resumeGame();
      return;
    }
    // ── question opt-in / answering (works whether or not the pointer is locked: the
    //    answer stage releases the cursor for clicking; 1–4 stay as a bonus shortcut) ──
    if (offerActive && offerIsTarget && code === 'KeyF') {
      net?.sendAcceptQuestion(offerQid);
      return;
    }
    if (questionActive && questionIsTarget) {
      const idx = choiceFromKey(code);
      if (idx >= 0) {
        questionOverlay.submit(idx);
        return;
      }
    }
    if (code === 'KeyE') {
      toggleInventory();
      return;
    }
    // host control panel toggle (works locked or not, so the host can close it)
    if (code === 'KeyH' && net && net.role === 'host' && screen === 'playing') {
      if (coopModal === 'hostpanel') closeHostPanel();
      else if (coopModal === 'none') openHostPanel();
      return;
    }
    // shop toggle (survival co-op, key M). Before the lock gate so it can close while the
    // cursor is released, like the host panel.
    if (code === 'KeyM' && net && net.role !== 'host' && screen === 'playing') {
      toggleShop();
      return;
    }
    if (screen !== 'playing' || !input.locked) return;

    if (code.startsWith('Digit')) {
      const n = Number(code.slice(5));
      if (n >= 1 && n <= 9) selectSlot(n - 1);
    } else if (code === 'KeyF') {
      // host flies; survival F is the question-accept handled above (no fly)
      if (net && net.role !== 'host') return;
      if (survivalLocal()) return; // flight is a creative ability
      player.flying = !player.flying;
      player.velocity.set(0, 0, 0);
    } else if (code === 'Space') {
      // host: double-tap space toggles creative flight (Minecraft-style)
      if (net && net.role === 'host') {
        const now = performance.now();
        if (now - lastSpaceTap < 300) {
          player.flying = !player.flying;
          player.velocity.set(0, 0, 0);
        }
        lastSpaceTap = now;
      }
    } else if (code === 'KeyQ') {
      if (net) net.sendUseItem('potion');
      else if (survivalLocal()) {
        // Minecraft: Q throws one, Ctrl+Q the whole stack
        const whole = input.isDown('ControlLeft') || input.isDown('ControlRight');
        const out = takeFromSlot(survivalInv, survivalInv.selected, whole ? 64 : 1);
        if (out) {
          dropStack(out);
          syncSurvivalHotbar();
          persistInventory();
        }
      }
    } else if (code === 'KeyR') {
      if (net) net.sendUseItem('repairKit');
    } else if (code === 'KeyG') {
      // survival players vote to end the prep phase early (unanimous skip)
      if (net && net.role !== 'host' && net.phase === 'build') {
        skipVoted = !skipVoted;
        net.sendVoteSkip(skipVoted);
      }
    } else if (code === 'KeyB') {
      // cycle view: first → third-back → third-front (shop is on M now, so B is free)
      viewMode = (viewMode + 1) % 3;
    } else if (code === 'F3') {
      hud.toggle();
    } else if (code === 'KeyT' || code === 'Enter') {
      if (panel === 'none') {
        input.setTextCapture(true);
        chat.openChat();
      }
    } else if (code === 'BracketLeft') {
      changeSettings({ renderDistance: chunks.getRenderDistance() - 1 });
    } else if (code === 'BracketRight') {
      changeSettings({ renderDistance: chunks.getRenderDistance() + 1 });
    }
  };

  if (import.meta.env.DEV) {
    (window as unknown as { __voxel?: unknown }).__voxel = {
      player, engine, chunks, world, save, entities, handRoot, swingPivot, heldPivot, triggerSwing, particles,
      setView: (m: number) => { viewMode = m; },
    };
  }

  // --- touch controls (phones/tablets): joystick + look-drag + action buttons ---
  const touchControls = mobile
    ? new TouchControls(app, input, {
        onAttack: () => {
          touchAttackUntil = performance.now() + 350; // "still held" for the mining loop
          if (net) tryBreak(); // co-op: one intent per tap, the server owns the timing
          triggerSwing();
        },
        onPlace: () => {
          tryPlace();
          triggerSwing();
        },
        onPause: () => {
          if (screen === 'playing' && panel === 'none' && coopModal === 'none') {
            pauseMenu.show();
            panel = 'pause';
          }
        },
        onShop: () => {
          if (net && net.role !== 'host') toggleShop();
        },
        onReady: () => {
          if (net && net.role !== 'host' && net.phase === 'build') {
            skipVoted = !skipVoted;
            net.sendVoteSkip(skipVoted);
          }
        },
        onPotion: () => {
          if (net && net.role !== 'host') net.sendUseItem('potion');
        },
        onRepair: () => {
          if (net && net.role !== 'host') net.sendUseItem('repairKit');
        },
        onHostPanel: () => {
          if (net && net.role === 'host' && screen === 'playing') {
            if (coopModal === 'hostpanel') closeHostPanel();
            else if (coopModal === 'none') openHostPanel();
          }
        },
        onFlyToggle: () => {
          // host creative flight (equivalent to F / double-tap Space)
          if (screen === 'playing' && (!net || net.role === 'host')) {
            player.flying = !player.flying;
            player.velocity.set(0, 0, 0);
          }
        },
        onInventory: () => toggleInventory(),
      })
    : null;

  // --- landscape rotate hint (mobile, portrait) ---
  const rotateHint = document.createElement('div');
  rotateHint.id = 'rotate-hint';
  rotateHint.className = 'hidden';
  rotateHint.innerHTML = '<div class="rotate-icon">📱↻</div><div>Rotate to landscape for the best experience</div>';
  app.appendChild(rotateHint);
  const updateRotateHint = (): void => {
    rotateHint.classList.toggle('hidden', !(mobile && window.innerHeight > window.innerWidth));
  };
  if (mobile) {
    window.addEventListener('resize', updateRotateHint);
    window.addEventListener('orientationchange', updateRotateHint);
    updateRotateHint();
  }

  // Teacher opens the page with ?host=1 → straight to the host landing screen.
  if (new URLSearchParams(location.search).get('host') === '1') {
    mp.openHost();
  } else {
    mainMenu.show();
  }

  // ---------------- main loop ----------------
  engine.start((dt) => {
    // touch devices have no pointer lock — "engaged" means playing with no panel/modal open
    const engaged = input.touch ? panel === 'none' && coopModal === 'none' : input.locked;
    const active = screen === 'playing' && engaged && !chat.isOpen && !net?.paused;
    if (touchControls) {
      // Unified rule: show the touch HUD only while playing with NO panel/modal/overlay owning
      // the screen — derived from the SAME uiOwnsCursor() that gates pointer-lock (inventory,
      // shop, host panel, settings, skins, pause, menu/lobby, chat) so the two can't drift. The
      // explicit !questionActive covers a question for ANYONE (target or watcher; uiOwnsCursor's
      // questionIsTarget term is for the pointer-lock callers), plus the offer/pause states.
      const touchHudVisible =
        screen === 'playing' && !uiOwnsCursor() && !questionActive && !offerActive && !net?.paused;
      touchControls.setVisible(touchHudVisible);
      if (touchHudVisible) touchControls.tick(dt); // auto-repeat the held attack/place actions
      // role-based button groups, recomputed every frame so single-player (net === null) also
      // gets the creative buttons — not just co-op (the host panel button stays co-op-only).
      const playing = screen === 'playing';
      touchControls.setSurvival(playing && !!net && net.role !== 'host'); // potion + repair
      touchControls.setCoopMode(!!net && net.role !== 'host' && net.phase === 'build'); // shop + ready
      touchControls.setHost(playing && !!net && net.role === 'host'); // host control panel
      touchControls.setCreative(playing && (!net || net.role === 'host')); // fly + inventory + descend (host OR SP)
      if (net) touchControls.setReadyLabel(`✅${net.skipVotes}/${net.skipNeeded}`);
    }

    if (active) {
      controller.update(dt);
      if (!timePaused && !net) timeOfDay = (timeOfDay + dt / dayLength) % 1;
    }

    // player eye + look direction (drive camera, raycast and avatar from these)
    eye.set(player.position.x, player.position.y + EYE_HEIGHT, player.position.z);
    lookDir(player.yaw, player.pitch, dir);
    updateCamera();
    if (camShake > 0) {
      const cam = engine.camera; // jitter the camera a touch when the local player is hit (~0.2s)
      cam.position.x += (Math.random() - 0.5) * camShake;
      cam.position.y += (Math.random() - 0.5) * camShake;
      cam.position.z += (Math.random() - 0.5) * camShake;
      camShake = Math.max(0, camShake - dt * 0.8);
    }
    chunks.update(player.position);
    engine.tickAutoResolution(dt); // dynamic resolution toward a smooth frame rate
    if (net) {
      net.update(dt); // send our position, drive remote players + zombies + crates
      timeOfDay = net.timeOfDay; // server owns the day/night cycle in co-op
      baseHpBar.setBase(net.baseHp, BASE_HP);
      baseHpBar.setPlayer(net.hp, maxHpFor(net.inv));
      waveBanner.update(net.phase, net.wave, net.phaseTimer, net.zombiesLeft, net.skipVotes, net.skipNeeded);
      if (net.phase !== 'build' && skipVoted) skipVoted = false; // votes reset when prep ends
      questionOverlay.tick(); // self-counts (works during the wave, where phaseTimer is -1)
      // a question only lives during a wave; if the wave ended mid-question, tidy it up
      if (net.phase !== 'wave' && (offerActive || questionActive)) {
        offerActive = false;
        questionActive = false;
        questionOverlay.hide();
        if (qHideTimer) {
          clearTimeout(qHideTimer);
          qHideTimer = null;
        }
        if (screen === 'playing' && !uiOwnsCursor()) input.requestLock();
      }
      damageNumbers.update(dt); // float + fade combat numbers
      // crack overlays only live during a wave; expire stale ones (missed-clear safety net), and
      // drop them all at once when the wave ends (covers a server-side zombie reset)
      if (net.phase === 'wave') blockCracks.update(performance.now());
      else blockCracks.reset();
      toasts.setLifted(offerActive || questionActive); // keep pickup toasts clear of the question prompt
      // prep-phase shop hint (survival only)
      shopHint.classList.toggle('hidden', !(net.role !== 'host' && net.phase === 'build' && coopModal === 'none'));
      // death ⇄ respawn: become / stop being a free-flying ghost
      if (net.ghost !== coopGhost) {
        coopGhost = net.ghost;
        player.flying = coopGhost;
        player.noclip = coopGhost;
        if (coopGhost) player.velocity.set(0, 0, 0);
        if (coopGhost && coopModal === 'shop') closeShop(); // can't shop while dead
        ghostBanner.classList.toggle('hidden', !coopGhost);
      }
      pausedOverlay.classList.toggle('hidden', !net.paused);
      if (net.role === 'host') hostPanel.setPaused(net.paused);
    } else {
      entities.update(dt, player.position);
      candleLights.update(dt, player.position);
      // survival only, and only while actually playing — the pause menu, chat and the
      // inventory screen suspend drowning and suffocation, exactly like single-player MC
      if (active && survivalLocal() && !health.state.dead) health.update(dt, world, player);
      // night monsters: only in single-player survival, and never while dead
      if (survivalLocal() && !health.state.dead) {
        hostiles.update(dt, player.position.x, player.position.y, player.position.z, timeOfDay);
        hostileRenderer.sync(hostiles);
      } else if (hostiles.count > 0) {
        hostiles.clear();
        hostileRenderer.clear();
      }
      // ground items: simulate, then hand whatever the player walks over to the inventory.
      // `collect` returns how many were ACCEPTED — a full inventory leaves the remainder
      // on the floor instead of eating it.
      itemDrops.update(dt, player.position.x, player.position.y, player.position.z, (stack) => {
        // addStack, not addItem: a tool carries its wear and addItem cannot express that
        const before = stack.count;
        const left = addStack(survivalInv, makeStack(stack.item, stack.count));
        const taken = before - (left?.count ?? 0);
        if (taken > 0) {
          audio.place(); // MC uses a pop; the place blip is the closest we have
          syncSurvivalHotbar();
          persistInventory();
          if (panel === 'inventory') survivalInventory.refresh();
        }
        return taken;
      });
      // same inputs the terrain shader uses, so a dropped item matches the block it sits on
      dropRenderer.sync(
        itemDrops,
        world,
        chunks.terrainUniforms.uSkyColor.value,
        chunks.terrainUniforms.uMinLight.value,
        performance.now() / 1000,
      );
    }
    particles.update(dt);

    const speedSq = player.velocity.x * player.velocity.x + player.velocity.z * player.velocity.z;

    // third-person body
    avatar.setVisible(screen === 'playing' && viewMode !== 0);
    avatar.update(dt, player.position, player.yaw, player.pitch, active ? Math.sqrt(speedSq) : 0, player.onGround);

    // first-person hand: only in first-person view; idle sway, walk-bob, punch swing
    handRoot.visible = screen === 'playing' && viewMode === 0;
    const key =
      net && net.role !== 'host'
        ? survivalSlot <= 1 && net.inv.weapons[survivalSlot]
          ? `w${net.inv.weapons[survivalSlot]!.type}`
          : 'block'
        : `b${player.selected}`;
    if (key !== heldKey) {
      heldKey = key;
      refreshHeld();
    }
    // one bob: amplitude eases toward a speed-scaled target (0 = perfectly still
    // when idle), phase tracks gait → no idle/walk overlap, no abrupt switching
    const handSpeed = active && player.onGround ? Math.sqrt(speedSq) : 0;
    const targetBob = Math.min(0.045, handSpeed * 0.008);
    bobAmp += (targetBob - bobAmp) * (1 - Math.exp(-dt * 9));
    bobPhase += dt * (1.6 + handSpeed * 1.1);
    handRoot.position.x = HAND_BASE.x + Math.sin(bobPhase) * bobAmp;
    handRoot.position.y = HAND_BASE.y + Math.sin(bobPhase * 2) * bobAmp * 0.55;
    if (swingT > 0) {
      swingT += dt / 0.26; // ~0.26s per swing
      const s = Math.sin(Math.min(swingT, 1) * Math.PI); // 0→1→0 arc
      swingPivot.rotation.x = -s * 0.95; // quick downward jab, stays in view
      swingPivot.rotation.z = -s * 0.2;
      if (swingT >= 1) swingT = 0;
    } else {
      const k = Math.min(1, dt * 12);
      swingPivot.rotation.x += -swingPivot.rotation.x * k;
      swingPivot.rotation.z += -swingPivot.rotation.z * k;
    }

    if (active) {
      // raycast from the player's eye along the look dir (correct in every view mode)
      currentHit = raycastVoxel(world, eye, dir, REACH);
      highlight.visible = !!currentHit;
      if (currentHit) {
        const hid = world.getBlock(currentHit.x, currentHit.y, currentHit.z);
        const key = (hid << 8) | currentHit.state;
        if (key !== outlineKey) {
          outlineKey = key;
          highlight.geometry = outlineFor(hid, currentHit.state);
        }
        highlight.position.set(currentHit.x, currentHit.y, currentHit.z);
      }
    } else {
      highlight.visible = false;
      currentHit = null;
    }

    // hold-to-break / hold-to-place (single-player; co-op sends one intent per click)
    if (!net) {
      // Attacking a monster takes priority over mining: in Minecraft left-click hits the
      // thing you are looking at, and only digs when there is nothing there.
      let swingingAtMob = false;
      if (attackCooldown > 0) attackCooldown -= dt;
      if (active && survivalLocal() && attackHeld() && attackCooldown <= 0) {
        // sample a point out in front of the eye — a cheap stand-in for a proper cone
        const target = hostiles.pick(
          eye.x + dir.x * 1.6,
          eye.y + dir.y * 1.6,
          eye.z + dir.z * 1.6,
          PLAYER_ATTACK_REACH * 0.75,
        );
        if (target) {
          attackCooldown = PLAYER_ATTACK_COOLDOWN_SEC;
          swingingAtMob = true;
          mining.stop(); // abandon any dig in progress — you are swinging at something else
          const weapon = heldItem();
          const res = hostiles.hit(
            target,
            attackDamage(weapon, PLAYER_FIST_DAMAGE),
            player.position.x,
            player.position.z,
            PLAYER_KNOCKBACK,
          );
          if (res !== 'miss') {
            audio.break();
            triggerSwing();
            wearHeld(durabilityForHit(weapon));
          }
        }
      }

      const cell =
        active && currentHit
          ? { x: currentHit.x, y: currentHit.y, z: currentHit.z, id: world.getBlock(currentHit.x, currentHit.y, currentHit.z) }
          : null;
      mining.update(dt, active && attackHeld() && !swingingAtMob, cell, !survivalLocal(), heldItem());
      blockCracks.update(performance.now()); // expire decals the mining loop stopped refreshing
      if (active && input.isMouseDown(2)) {
        placeRepeat -= dt;
        if (placeRepeat <= 0) {
          placeRepeat = PLACE_REPEAT_SEC;
          tryPlace();
          triggerSwing();
        }
      } else {
        placeRepeat = 0; // next press acts immediately
      }
    }
    crosshair.style.display = active ? 'block' : 'none';

    // atmosphere + lighting
    const atmo = atmosphere.sample(timeOfDay);
    engine.setSkyColor(atmo.sky);
    // sky-light colour drives the baked sky term; block light stays warm/constant
    const u = chunks.terrainUniforms;
    u.uSkyColor.value.copy(atmo.tint);
    engine.updateSun(atmo.sunDir, player.position, atmo.sunDirReal); // god rays gate on the REAL (night-aware) sun dir
    engine.sun.intensity = atmo.sunIntensity;
    engine.hemi.intensity = atmo.hemiIntensity;
    // feed the sun shadow map into the terrain shader (Fancy only; strength 0 = Fast).
    // matrix is only re-copied on frames the shadow map actually re-rendered, so
    // the sampled map and its matrix always stay in sync.
    if (u.uSunShadowStrength.value > 0) {
      const map = engine.sunShadowMap;
      if (map) u.uSunShadowMap.value = map;
      if (engine.shadowUniformDirty) {
        u.uSunShadowMatrix.value.copy(engine.sunShadowMatrix);
        u.uSunShadowTexel.value = engine.sunShadowTexel;
      }
    }
    sky.update(dt, timeOfDay, engine.camera.position, atmo.light);

    hud.update({
      dt,
      player,
      chunkCount: chunks.loadedChunkCount,
      meshCount: chunks.meshCount,
      renderDistance: chunks.getRenderDistance(),
      resScale: engine.getRenderScale(),
      hit: currentHit,
      timeOfDay,
      selectedName: hotbar.selectedName,
      // survival only: shows whether the cell you are standing in can spawn monsters
      light: survivalLocal()
        ? lightLevelText(world, Math.floor(player.position.x), Math.floor(player.position.y), Math.floor(player.position.z), timeOfDay)
        : undefined,
    });
  });
}

/** Map a key code to a quiz choice index (0–3), or -1 if it isn't an answer key.
 *  Digits/numpad only — letter keys would clash with WASD strafing + the B view toggle. */
function choiceFromKey(code: string): number {
  if (code === 'Digit1' || code === 'Numpad1') return 0;
  if (code === 'Digit2' || code === 'Numpad2') return 1;
  if (code === 'Digit3' || code === 'Numpad3') return 2;
  if (code === 'Digit4' || code === 'Numpad4') return 3;
  return -1;
}

/** Positive inventory deltas as pickup-toast lines (items only — coins live in the HUD). */
function inventoryGains(prev: PlayerInventory, next: PlayerInventory): string[] {
  const out: string[] = [];
  if (next.potions > prev.potions) out.push(`+${next.potions - prev.potions} 🧪 Potion`);
  if (next.repairKits > prev.repairKits) out.push(`+${next.repairKits - prev.repairKits} 🧰 Repair Kit`);
  if (next.barricades > prev.barricades) out.push(`+${next.barricades - prev.barricades} 🧱 Blocks`);
  if (next.armorTier > prev.armorTier) out.push(`🛡️ ${ARMOR_TIERS[next.armorTier]?.name ?? 'Armor'}`);
  if (next.speedTier > prev.speedTier) out.push(`${POWERUPS.speed.icon} ${POWERUPS.speed.name}`);
  if (next.maxHpTier > prev.maxHpTier) out.push(`${POWERUPS.maxhp.icon} ${POWERUPS.maxhp.name}`);
  if (next.magnet && !prev.magnet) out.push(`${POWERUPS.magnet.icon} ${POWERUPS.magnet.name}`);
  for (const w of next.weapons) {
    const before = prev.weapons.find((p) => p.type === w.type);
    if (!before) out.push(`${WEAPONS[w.type].icon} ${WEAPONS[w.type].name}`);
    else if (w.level > before.level) out.push(`${WEAPONS[w.type].icon} ${WEAPONS[w.type].name} L${w.level}`);
  }
  return out;
}

/** Spiral out from origin to find a column above sea level to spawn on. */
function findSpawn(generator: Generator): { x: number; y: number; z: number } {
  for (let r = 0; r <= 12; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const h = generator.heightAt(dx, dz);
        if (h > SEA_LEVEL + 1) return { x: dx + 0.5, y: h + 2, z: dz + 0.5 };
      }
    }
  }
  return { x: 0.5, y: SEA_LEVEL + 2, z: 0.5 };
}

void main();
