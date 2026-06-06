# VoxelCraft Multiplayer — แผนงาน "Classroom Survival" (Phase 8)

> เอกสารนี้เคยอยู่ในแชทออกแบบเดิม แต่หายไปจาก repo — สร้างขึ้นใหม่ให้ตรงกับโค้ดจริง
> (M0–M4 ทำเสร็จแล้ว). รายละเอียดเชิงลึกของแต่ละไฟล์ดูใน `CLAUDE.md` หัวข้อ Multiplayer.

โหมด co-op สำหรับห้องเรียน: **อาจารย์เป็น host** (เปิด `?host=1`), นักเรียนสแกน QR/กรอกรหัส 4 หลักเข้าร่วม
ช่วยกันป้องกัน "ฐาน" กลางสนามจากเวฟซอมบี้ ระหว่างเวฟมี **ป๊อปควิซ** (คำถามของอาจารย์จาก CSV) ตอบถูก = ได้ airdrop

---

## §0 — ข้อตกลงหลัก (Conventions)

- **server-authoritative:** ทุกการตัดสิน gameplay (ดาเมจ/รางวัล/ตาย/เวฟ/คำตอบ/ไอเทม) เกิดที่ server แล้ว broadcast.
  client แค่ "แสดงผล + ส่ง intent" ห้าม client ตัดสินผลเอง
- **กฎเหล็ก:** `src/shared/` และ `src/server/` **ห้าม import Three.js / DOM** (physics ใช้ `Vec3{x,y,z}` interface)
- ตัวเลขเกมเพลย์ทุกตัวอยู่ใน `src/shared/gameRules.ts` ที่เดียว — ห้าม hardcode กระจาย
- protocol อยู่ที่ `src/shared/protocol.ts` (discriminated union `{t}`), encode/decode JSON ที่เดียว
- cadence: `SERVER_TICK_HZ=20` (sim), `SNAPSHOT_HZ=12` (broadcast), `CLIENT_INPUT_HZ=20` (move), `INTERP_DELAY_MS=100`
- รางวัลคำถาม 3 ระดับ: full / reduced / none (`REWARD_FRACTION` tier 2/1/0)

## โครงสร้าง

```
src/shared/   pure TS (client+server ใช้ร่วม): coords, physics, registry, Chunk, World,
              Generator, arena, protocol, gameRules
src/client/   โค้ดเกมเดิมทั้งหมด (Three.js/DOM) + net/ + ui/mp/
src/server/   Node host: main.ts (HTTP+WS), Room, ServerWorld, ZombieAI, Drops, Questions
```

รัน: `npm run server` (เสิร์ฟ `dist/` + WS ที่ `:8888`) หรือ `npm run dev:mp` (build แล้ว serve).
build: `tsc --noEmit && tsc -p tsconfig.server.json && vite build`

---

## Roadmap

| Milestone | ขอบเขต | สถานะ |
|-----------|--------|-------|
| **M0** | refactor เป็น shared/client/server (re-export shim กัน import เดิมพัง) | ✅ |
| **M1** | lobby: ห้องเดียว, รหัส 4 หลัก, host landing (QR), join screen, reconnect | ✅ |
| **M2** | arena deterministic + เห็นตัวกัน (RemotePlayers) + sync บล็อก | ✅ |
| **M3** | ซอมบี้ + คอมแบต (ดาบ) + เลือดฐาน | ✅ |
| **M4** | **เวฟ + ป๊อปควิซ (CSV) + airdrop + ระบบไอเทม survival** | ✅ |
| **M5** | death → ghost spectator → bonus questions → respawn (starting loadout) at wave end | ✅ |
| **M6** | host: immortal + creative flight/build, sticky role, anti-fly, control panel UI | ✅ |
| **M7** | 100% mobile: touch controls, ≥48px tap targets, Wake Lock, force Fast, visibility pause, rotate hint | ✅ |
| **M8** | packaging "double-click & play": VoxelCraft-Host.exe (Node SEA) + start-game.bat, auto-open, firewall notice, teacher stats CSV | ✅ |
| **M9** | polish: เสียง/เอฟเฟกต์เวฟ, miniboss, leaderboard | ⬜ |

### M8 — packaging (เสร็จ)
- **`npm run build:host`** → `dist-host/` folder: `voxelcraft-host.cjs` (server bundled by esbuild → 1 CJS file),
  `public/` (client), `questions.csv` (editable), `start-game.bat`, `README.txt`.
  **`npm run build:host:exe`** also builds `VoxelCraft-Host.exe`.
- **exe = Node SEA** (not @yao-pkg/pkg): reuses the LOCAL node binary (no CDN base-binary download — pkg
  tried to compile node from source offline and failed), first-party + future-proof; client/questions ship
  as real files beside the exe so no asset-snapshot needed. Steps: `--experimental-sea-config` blob →
  copy node → `postject` inject (devDep). Runs unsigned (modified node binary) — fine for classroom use.
- **launch:** server starts, prints ROOM CODE + LAN join URLs + a firewall box, and auto-opens the browser
  to `?host=1` (`AUTO_OPEN` = packaged exe or `--open`; `VOXEL_NO_OPEN=1` suppresses). `start-game.bat`
  runs the exe if present, else `node voxelcraft-host.cjs --open`.
- **path resolution (no import.meta.url, survives bundling):** `findClientDir()` = `<exeDir>/public` →
  `cwd/public` → `cwd/dist`; `questions.csv`/stats via cwd candidates.
- **firewall:** console box + a note on the host landing page (Allow access → Private networks).
- **teacher stats:** at game end the server writes `voxelcraft-stats-<ts>.csv` next to the exe (per player:
  questions asked/correct, accuracy %, zombies killed, deaths); the path is sent in `gameOver.statsFile`
  and shown on the end screen.
- **verified:** the actual exe (Node embedded, no PATH node) serves the client, resolves public/+questions.csv
  beside it, auto-opens the browser, passes all 39 headless WS checks, and writes the stats CSV.

### M7 — mobile (เสร็จ)
- **touch controls** (`ui/TouchControls.ts`): left virtual joystick (analog → `Input.moveX/moveY`), right-side drag = look (`Input.addLook`), big buttons attack/place/jump(hold→`Space`)/pause — ทุกปุ่ม ≥48px. multi-touch แยกตาม identifier + โซนที่เริ่มแตะ
- `Input.touch` mode: ไม่ใช้ pointer lock; `requestLock` no-op; main `engaged = panel==='none' && coopModal==='none'` แทน `locked`
- **≥48px**: quiz `.mp-q-choice min-height:48px` + ปุ่มทัชทั้งหมด
- **Wake Lock** (`core/WakeLock.ts`): ขอตอนเข้าเล่น, re-acquire ตอน visibilitychange→visible, ปล่อยตอนออก
- **force Fast บนมือถือ**: `isMobile()` ใน `DeviceProfile` (+ `?touch=1` override สำหรับ QA), `applySettings` บังคับ `fancy=false`
- **visibilitychange**: `Engine.frame` ข้าม render เมื่อ `document.hidden` (clock เก็บ `last` → dt clamped ตอนกลับ ไม่ spike); co-op resync จาก snapshot stream เอง
- **rotate hint**: overlay `#rotate-hint` โชว์ตอน mobile+portrait, ซ่อนตอน landscape (ฟังก์ `resize`/`orientationchange`)

### M5 — death / ghost / respawn (เสร็จ)
- HP 0 → `ghost` spectator (free-fly **noclip** ทะลุกำแพง, ทุบ/วาง/ใช้ไอเทม/เก็บลังไม่ได้, ซอมบี้เมิน, ซ่อนจากคนอื่น)
- ผีได้ **bonus question** เดี่ยว (cooldown) ตอบถูก → ซ่อมฐาน `GHOST_BASE_REPAIR`
- เกิดใหม่ตอนจบเวฟ ด้วย `STARTING_LOADOUT` เท่านั้น (ตายเสียของที่สะสม = มีต้นทุน)

### M6 — host (เสร็จ)
- **immortal:** guard ใน `damagePlayer` + ซอมบี้เมิน host
- **flight/build:** เฉพาะ host บินได้ (F / ดับเบิล space) + วางบล็อกอะไรก็ได้ไม่จำกัด; survival บินไม่ได้
- **anti-fly:** `enforceNoFly` ดึง non-host ที่ลอยค้างสูงเกินกลับลงพื้น (`correction`)
- **sticky host:** คนแรกที่จองได้ host; `?host=1` ทีหลัง = player; slot เปิดใหม่เมื่อ host ออก
- **control panel (ปุ่ม H):** pause/skip/end/kick/difficulty; pause สะท้อนใน `snapshot.paused`

---

## M4 — เวฟ / คำถาม / airdrop / ไอเทม (เสร็จแล้ว)

### Phase machine (`server/Room.ts`)
```
lobby ──host:start──▶ build(BUILD_PHASE_SEC) ──▶ wave ──(เคลียร์)──▶ question ──┐
  ▲                                                                            │
  └────────────────── ห้องว่าง (resetToLobby) ◀── ended ◀──(baseHp=0 หรือ ครบ MAX_WAVE)
                                                       wave++ แล้ววนกลับ build ◀┘
```
- ชนะ = ผ่าน `MAX_WAVE` เวฟ, แพ้ = `baseHp` ถึง 0 → `gameOver{victory}`
- `host:start` ใช้ได้จาก `lobby` **และ `ended`** (เล่นซ้ำ); ห้องว่าง → `resetToLobby()` เคลียร์ state + world edits
- `phaseTimer` (วินาทีที่เหลือใน build/question) อยู่ใน snapshot; wave phase = -1

### เวฟ (`server/ZombieAI.ts`)
- `waveConfig(wave, difficulty)` ใน gameRules → `{count, hp, speed, answerTimeSec, level, modifier}` (band easy→hardest + `DIFFICULTY_MULT`)
- `beginWave(count,hp,speed)` → trickle spawn จนครบ count (cap `ZOMBIE_SIM.maxAlive` พร้อมกัน), hp/speed ต่อตัวมาจากเวฟ
- `cleared` = spawn ครบ + ตายหมด → เข้า question

### ป๊อปควิซ (teacher CSV — `server/Questions.ts`)
- โหลด `questions.csv` จาก cwd; ไม่มีก็ fallback `src/server/questions.sample.csv` (bundle มาให้)
- คอลัมน์: `question,choiceA,choiceB,choiceC,choiceD,correct,difficulty`
  (`correct` = A–D หรือ 0–3, `difficulty` = easy/medium/hard; เวฟ "hardest" map → hard)
- เรียกผู้เล่น **ทีละคนแบบ fair rotation** (`askQueue` — ไม่ซ้ำจนครบรอบ); เป้าหลุด → re-pick หลัง `QUESTION_DISCONNECT_SKIP_SEC`
- **เฉพาะเป้า** (`targetPlayerId`) ตอบได้ (กดเลข 1–4); คนอื่นเห็นว่าใครตอบ + countdown
- ถูก = reward tier 2 (ทุกคน), ผิด/หมดเวลา = tier 1 → spawn airdrop

### Airdrop (`server/Drops.ts`)
- spawn ลัง `cratesForTier(tier, players)` รอบฐาน, kind สุ่มถ่วงน้ำหนัก `DROP_WEIGHTS`
- เดินทับ → client auto `pickupDrop` (throttle) → server ตรวจ `PICKUP_RADIUS` → `grantItem` + ส่ง `inventory`

### ระบบไอเทม (survival — ผู้เล่น **ไม่ใช่** creative)
`PlayerInventory{swordLevel, potions, repairKits, barricades}` server-authoritative, เริ่ม `STARTING_LOADOUT`
| ไอเทม | ปุ่ม | ผล |
|-------|------|----|
| ดาบ | LMB | `swordStats(lvl)` ดาเมจ/knockback ขึ้นตามเลเวล (cap `SWORD_MAX_LEVEL`) |
| ยาฟื้น | Q | `useItem 'potion'` → +`POTION_HEAL` HP ตัวเอง |
| ชุดซ่อมฐาน | R | `useItem 'repairKit'` → +`REPAIR_KIT_HP` baseHp |
| barricade | RMB | กิน 1 ก้อน วาง `BARRICADE_BLOCK` (server บังคับชนิด); airdrop ให้ `BARRICADE_PER_DROP` |

### Client (`client/net/` + `client/ui/mp/`)
- `NetClient` ถือ state ต่อเฟรม (phase/wave/phaseTimer/baseHp/hp/inv/zombiesLeft) + `NetUI` callbacks
  (onQuestion/onQuestionResult/onGameOver/onInventory/onEvent)
- `RemoteDrops` (ลังสีตาม kind + beacon + nearestPickup), `WaveBanner`, `InventoryHUD`, `QuestionOverlay`, `GameOverScreen`
- `main.ts` co-op branch: ซ่อน hotbar creative/ปิด E, ปุ่ม Q/R, ตอบควิซด้วย 1–4 (อยู่ใน pointer-lock ตลอด)

### ⚠️ จุดพัง (gotchas ที่เจอ + แก้แล้ว)
- **ลำดับข้อความ:** ต้องส่ง `inventory` + block-replay **หลัง** `broadcastLobby` เสมอ — เพราะ lobby ที่ phase≠lobby
  เป็นตัว trigger ให้ client สร้าง `NetClient` (ที่ subscribe ข้อความ). ส่งก่อน = NetClient ยังไม่ subscribe → ไอเทม/บล็อกหาย
- **ดาบ spam:** server gate ด้วย `SWORD.cooldownSec` ต่อผู้เล่น — กดรัวไม่ช่วย
- **ห้อง stuck `ended`:** ต้องให้ `host:start` เริ่มใหม่ได้จาก ended + ห้องว่าง reset เอง ไม่งั้นเล่นซ้ำไม่ได้

### ทดสอบ (headless, ไม่ง้อ browser)
- `scripts/m4-smoke.ts` — loop เต็ม (lobby→build→wave→question→reward→…→ชนะ) + inventory + pickup
- `scripts/m4-combat.ts` — วาง barricade (กิน inventory), ดาบโดน, cooldown กัน spam, `host:end`→แพ้
- รัน: `npm run server` แล้ว `npx tsx scripts/m4-smoke.ts` (ใช้ `host:skip` เร่ง phase)
- หมายเหตุ: preview headless throttle rAF → HUD ที่อัปเดตต่อเฟรม (wave banner/แถบเลือด) ไม่ขยับ
  แต่ overlay/inventory ที่ event-driven ทำงานปกติ
