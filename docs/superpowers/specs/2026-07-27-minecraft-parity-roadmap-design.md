# VoxelCraft → Minecraft Parity Roadmap (P0–P8)

วันที่: 2026-07-27
สถานะ: อนุมัติแล้ว (แนวทาง C + P7/P8 ที่ผู้ใช้เพิ่ม)

## 1. เป้าหมาย

ทำให้ VoxelCraft "เหมือน Minecraft" ในระดับ **Survival เต็มรูปแบบ** โดยไม่ทำให้โหมด
co-op ห้องเรียน (Classroom Survival) พัง และไม่ทำ rework ใหญ่ระหว่างทาง

## 2. ผลการตรวจสอบสถานะปัจจุบัน (2026-07-27)

ตรวจด้วย multi-agent audit 14 ตัว (6 ด้าน parity + 4 มุมมองล่าช่องโหว่ + verify แบบ adversarial)

### 2.1 ช่องว่างเทียบ Minecraft — สรุปเป็น 3 รากฐาน

ประมาณ 80% ของสิ่งที่ขาดแขวนอยู่บน 3 ระบบนี้:

| รากฐาน | สภาพปัจจุบัน | ปลดล็อก |
|---|---|---|
| **F1 โมเดล Item** | ไม่มี — item *คือ* block id, `Hotbar` เป็น `Block[]`, วางบล็อกไม่ลดจำนวน | คราฟต์, เตาหลอม, หีบ, เครื่องมือ/tier, ความทน, เกราะ, อาหาร |
| **F2 โหมด Survival** | single-player ไม่มีเลือด/ตาย/ศัตรู | มอนสเตอร์กลางคืน, ดาเมจตก/จมน้ำ/ลาวา, เตียง, XP, HUD หัวใจ |
| **F3 Block state + รูปทรง** | `Chunk.voxels` = `Uint8Array` (256 id, ไม่มี state); mesher ทำได้แค่ cube เต็ม + cross | คบเพลิงผนัง, แผ่นครึ่ง, บันได, รั้ว, ประตู, ท่อนไม้หันข้าง, หีบ/เตียง/ป้าย, น้ำไหลเป็นระดับ |

### 2.2 ข้อค้นพบที่เปลี่ยนแผน

1. **`Candle` = คบเพลิงวางพื้นอยู่แล้ว** (`renderType:'cross'` + `light:13` + bucket emissive)
   → Torch วางพื้นได้ทันทีโดยไม่ต้องรอ F3; เฉพาะคบเพลิงติดผนังที่ต้องรอ
2. **`BlockCracks.ts` (8 สเตจ) เขียนเสร็จแล้ว** แต่ใช้เฉพาะตอนซอมบี้แทะ barricade
   → ต่อสายเข้าการขุดของผู้เล่น = ได้ hold-to-break แทบฟรี
3. **`ZombieAI.ts` เป็น TS บริสุทธิ์** (ไม่ import THREE/DOM) → รันฝั่ง client ได้ = มอนสเตอร์กลางคืนใน SP โดยไม่ต้องเขียน AI ใหม่
4. **เพดาน 256 block id จะพังแน่** เมื่อเริ่มทำ variants (slab/stair/fence × วัสดุ) — ใช้ไป 28/255
5. **F3 แยกได้ 2 ส่วนที่ต้นทุนต่างกันมาก** — ขยาย storage (เล็ก, กลไก) กับ mesher รูปทรงอิสระ (XL)
   → นี่คือกุญแจของลำดับงานทั้งหมด

### 2.3 ช่องโหว่ multiplayer

38 ข้อค้นพบ → **37 ยืนยัน** (~25 ปัญหาไม่ซ้ำ) ดูรายละเอียดใน §4

## 3. ลำดับงาน (แนวทาง C)

หลักการ: **ทุกเฟสจบแล้วเปิดเล่นเห็นผลได้ทันที** และ **ย้าย format ขึ้นหน้า**
เพราะงานแพงที่สุดของ F3 ไม่ใช่ mesher แต่คือการย้าย format ตอนมีโค้ดพึ่งพามันเยอะแล้ว

| เฟส | เนื้อหา | รากฐาน |
|---|---|---|
| **P0** ✅ | **MP Hardening** — กัน crash / soft-lock / โกง | — |
| **P1** ✅ | **Format prep** — `voxels` → `Uint16Array` + `states` แบบ lazy alloc, bump save version, worker protocol รับ state (ยังไม่มีบล็อกใหม่) | F3a |
| **P2** ✅ | **วงจรขุด** — กดค้างทุบ + hardness + รอยแตก + ของหล่นเป็น entity + ช่องเก็บของมีจำนวนจริง 9+27 | F1a |
| **P3** ✅ | **Survival gamemode** — เลือด/ดาเมจตก/ตาย/เกิดใหม่ + สลับ creative↔survival + มอนสเตอร์เกิดในที่มืด + Torch | F2 |
| **P4** ✅ | **เครื่องมือ** — tier + ความเร็วขุด + ความทน + คราฟต์ขั้นต่ำ (2×2 สำหรับเครื่องมือ) | F1b |
| **P5** 🚧 | **รูปทรงใน mesher** — แผ่นครึ่ง/บันได/รั้ว/ประตู/บันไดปีน/คบเพลิงผนัง | F3b |
| **P6** | **ความกว้างของโลก + บรรยากาศ** — ถ้ำ/แร่/biome/น้ำไหล/ว่ายน้ำ/ฝน/พายุ/เสียงตามวัสดุ | — |
| **P7** | **ระบบคราฟต์เต็มรูปแบบ** — โต๊ะ 3×3, recipe book, เตาหลอม, หีบ, ทั่ง/ซ่อม, สูตรครบชุด | F1c |
| **P8** | **แสงเงา + ตั้งค่าแบบ Minecraft** — คุณภาพ smooth lighting/เงา, brightness curve; หน้าตั้งค่าแบบแท็บ (Video/Controls/Sound/Language/Accessibility), rebind ปุ่มเต็มรูปแบบ, GUI scale, gamma, ระดับเสียงแยกหมวด, ภาษาไทย | — |

หมายเหตุ: [main.ts](../../../src/client/main.ts) 1,370 บรรทัดเป็น god-file ที่ทั้ง SP และ co-op ใช้
ร่วมกัน — การแยกชั้น game-state จะทำใน **P3** (ที่การสลับ gamemode บังคับให้ต้องทำอยู่แล้ว)
ไม่ทำ refactor แยกลอย ๆ

แต่ละเฟสมี spec + plan ของตัวเอง ทำจบทีละก้อนตามกฎใน CLAUDE.md

## 4. P0 — MP Hardening (เฟสปัจจุบัน)

### 4.1 ปัญหา

Threat model: นักเรียนเปิด devtools ส่ง WebSocket message อะไรก็ได้ ลำดับใด อัตราใด payload ใด
รวมถึงแก้โค้ด client, replay, เปิดหลายแท็บ, reconnect ซ้ำ ๆ

### 4.2 กลุ่มปัญหา → การแก้

**A. Crash — process ตายทั้งห้อง (critical)**
- `ws.send('null')` → `JSON.parse` ผ่าน → `msg.t` โยน TypeError → uncaught → exit
- `ws.send('{"t":"shop"}')` → `handleShop` อ่าน `action.kind` → โยน → exit
- socket error (ECONNRESET) ไม่มี listener → EventEmitter rethrow → exit
- `dropWeapon` slot มั่ว → ลังพิษ → เพื่อนเก็บไป → ตายตอนฟัน

แก้: validate envelope ที่ main.ts, ครอบ `room.handle` ด้วย try/catch, `ws.on('error')`,
`process.on('uncaughtException')`, `maxPayload`, validate `action`/`slot` ใน `handleShop`,
ตรวจรูปร่างอาวุธที่ `Drops.spawnWeapon`/`addWeapon`, `weaponTier` fallback แทน throw

**B. เกมค้าง / soft-lock (critical)**
- แพ้แล้วห้องกลับไป `'build'` + ปุ่ม Start ตาย → `stepPhase` ต้องเช็ค phase ก่อน `endWave`, `endGame` ต้อง idempotent
- host หลุดตอน pause → ห้องแข็งถาวร → grace ใช้ wall-clock + auto-unpause + ปล่อย `hostId`
- ทีมตายหมดกลางเวฟ → **จำกัดคำถาม bonus ของผี** (`MAX_GHOST_QUESTIONS_PER_DEATH`) ทำให้ repair มีขอบเขต
  ขณะที่ดาเมจซอมบี้ไม่มี → ฐานพัง = **แพ้** ซึ่งคือทางออกที่ถูกต้องตามดีไซน์
  > ครั้งแรกผมใส่ failsafe ตัดจบเวฟที่ 12 วินาที ซึ่ง **ผิด** — มันลบเงื่อนไขแพ้ทิ้ง (ทีมตายหมดแล้วได้เกิดใหม่ฟรี)
  > และทำให้ `p1-feedback` ตก. ตอนนี้ `NO_SURVIVOR_WAVE_TIMEOUT_SEC = 240` เป็น last resort เท่านั้น
- `startGame` ไม่ล้าง `paused`

**C. ตัวตน / session (high)**
- `leave()` ไม่เช็ค socket → ส่ง `ws` เข้าไปเทียบ
- host reconnect token ใหม่ → ถูกลดขั้นถาวร → ให้ยึด host คืนได้เมื่อ incumbent ไม่ connected
- ไม่มี `MAX_PLAYERS` cap (ประกาศไว้แต่ไม่ใช้) + ไม่มี per-IP cap
- reattach ไปยัง slot ที่ยัง connected อยู่

**D. เชื่อ client (high/medium)**
- `move` เชื่อดิบ → เพิ่มตรวจความต่อเนื่อง (max speed) + clamp ในสนาม → ส่ง `correction`
  > **แยกแกน** เพราะ `Controller.TERMINAL = 55` blocks/sec: ถ้าใช้ลิมิตเดียว 16 รวมแกน Y ผู้เล่นที่**ตกจากกำแพง
  > ตอนเน็ตกระตุก** จะโดนดึงกลับขึ้นไป (false positive กับคนเล่นสุจริต) → ลงใช้ `MAX_FALL_SPEED`, ขึ้น/แนวนอนใช้ 16
- anti-fly หลอกได้ด้วย ground ปลอม → แก้ได้ด้วยตัวตรวจความต่อเนื่องเดียวกัน
- `break`/`place` ไม่เช็คระยะ/จำนวนเต็ม → เพิ่ม reach + `Number.isInteger`
- ระยะฟันไม่คิดแกน Y → ส่ง `c.y` เข้า `ZombieAI.attack` ใช้กฎเดียวกับซอมบี้

**E. Hygiene (medium/low)**
- rate limit ต่อ client (token bucket), `chat` throttle + type check
- `join` ซ้ำล้างโหวต skip → gate เฉพาะคนเข้าใหม่จริง
- `skin` ไม่จำกัดความยาว → allow-list
- pause guard ขาด `voteSkip` + `shop`
- `useItem` ค่าไม่รู้จักตกไปกิน repair kit → validate enum
- ขายอาวุธที่ได้ฟรีคืนราคาเต็ม → เก็บ `paid` บน WeaponInst
- โหวต skip ไม่นับใหม่ตอนมีคนออก → เรียก `checkSkipVote` ใน `leave`/`prune`

### 4.2b รอบแก้ที่ 2 — adversarial review ของ diff เอง

รัน multi-agent review 8 ตัว (4 มุมมอง × verify) บน diff ของ P0 → 38 ข้อค้นพบ, **33 ยืนยัน** (~15 ไม่ซ้ำ)
ในนั้นมี **3 regression ที่พาสแรกสร้างขึ้นเอง** ซึ่งอันตรายกว่าของเดิม:

| # | ปัญหา | ทำไมถึงร้าย |
|---|---|---|
| 1 | `hostSlotOpen()` เปิดทันทีที่ socket ครูหลุด (ไม่ดู `HOST_ABANDON_SEC`) | นักเรียนวนลูป `?host=1` ยึด host ได้ตอนครูรีเฟรช → kick/end/pause + creative + อมตะ + **ยกเว้น movement check**; ครูโดนลดเป็น player ถาวร |
| 2 | ตั้ง `moveGraceUntil` ตอน **reject** | ตัวเช็ค**ปลดอาวุธตัวเอง** — ส่ง move ผิด 1 ครั้งแล้วได้ 1.5 วิที่ teleport ไปไหนก็ได้ |
| 3 | ไม่ reattach ถ้า slot ยังดู `connected` | ไม่มี ws heartbeat → wifi หลุดแบบไม่มี FIN ทำให้นักเรียนได้ slot ใหม่ (เหรียญ/ของหายหมด) และ slot ผีบล็อกโหวต skip ทั้งแมตช์ — **พังฟีเจอร์หลักที่โหมดนี้มีไว้เพื่อห้องเรียน** |

ที่เหลือ: MAX_PLAYERS นับเฉพาะ connected · chat throttle ใช้ wall-clock · `checkSkipVote` bail ตอน paused ·
`join` ซ้ำไม่ re-broadcast · ผีได้รับยกเว้น movement check · `MAX_EDIT_REACH` 7→8 + วัดจาก `PLAYER_EYE_HEIGHT` ·
`weaponSellRefund` คืน 0 เมื่อไม่มี `paid` · failsafe ใช้ `abandonWave()` (เดิมทีมตายเวฟ 10 = **ชนะ**) ·
`endGame` เคลียร์ ghostQ + ส่ง snapshot สุดท้าย · `decodeURIComponent` มี try/catch · client หยุด reconnect loop

> บทเรียน: การเพิ่ม "security check" สร้าง attack surface ใหม่ได้เอง — 2 ใน 3 regression คือ **กลไกกันโกงที่เปิดรู
> ให้ตัวเอง** (grace window, host takeover) และ 1 คือ **ทำลาย availability เพื่อแลก integrity ที่ไม่ได้ต้องการ**
> (ปฏิเสธ reattach เพราะกลัวขโมย token ที่เป็น per-tab random อยู่แล้ว)

### 4.3 เกณฑ์ผ่าน P0 — **ผ่านแล้วทั้งหมด (2026-07-27)**

1. ✅ `npm run build` ผ่าน (ไม่มี TS error)
2. ✅ เทสต์ WS เดิมผ่านครบ 119 checks:
   - ชุด deterministic (`VOXEL_TEST_NO_AUTO_Q=1 VOXEL_TEST_ALWAYS_CHASE=1 VOXEL_TEST_NO_SPEED_CHECK=1`):
     `m4-death` 8, `p1-feedback` 8, `p2-zombie-break` 2, `p3-ghost-accept` 11, `p3-decline` 3, `p3-disconnect` 2
   - ชุดปกติ (`VOXEL_TEST_NO_SPEED_CHECK=1`): `m4-smoke` 12, `m4-combat` 5, `m4-reconnect` 4, `m4-host` 11,
     `p2-economy` 18, `p2-vote` 5, `p4-midwave` 2, `p4-zombie-ai` 11, `p5-zombie` 17
3. ✅ `scripts/p0-hardening.ts` — **38 checks**, ผ่าน 3/3 รอบติดกันหลังรอบแก้ที่ 2
   (รันโดย**ไม่ตั้ง** `VOXEL_TEST_NO_SPEED_CHECK`)
4. ✅ `curl 'http://localhost:8888/%'` → 400 (เดิม response ค้างไม่ปิด), เซิร์ฟเวอร์ยังเสิร์ฟต่อได้ปกติ

### 4.4 การรันเทสต์

```bash
npm run server                       # ชุด p0-hardening (ไม่มี env พิเศษ)
npx tsx scripts/p0-hardening.ts
```

เทสต์เดิมทุกตัวขับ sim ด้วยการ teleport ไปทับซอมบี้ (ซึ่ง client จริงทำไม่ได้) จึงต้องตั้ง
`VOXEL_TEST_NO_SPEED_CHECK=1` ที่ **server** เท่านั้น — flag นี้ปิดเฉพาะการตรวจความต่อเนื่องของการเคลื่อนที่

### 4.5 สิ่งที่ P0 ตั้งใจ**ไม่**ทำ

- ไม่ simulate การเคลื่อนที่ฝั่ง server → travel budget โตตามช่วงเวลาที่เงียบ (clamp 2 วิ) คนที่จงใจส่ง `move`
  ห่าง ๆ ยังกระโดดได้ ~36 บล็อกต่อ 2 วินาที (เร็วกว่าปกติราว 2 เท่า) บันทึกไว้ในคอมเมนต์ `acceptMove`
- ไม่แตะ kick ให้กันการรีเฟรชแท็บ (token เป็นของ client, sessionStorage ต่อแท็บ) — ต้องผูกกับ IP ถึงจะปิดสนิท
- ไม่ทำ owner-tagging ของบล็อกที่วาง (จะเปลี่ยนพฤติกรรมซอมบี้/เพื่อนร่วมทีม ควรตัดสินใจแยก)

## 5. P1 — Chunk format prep (เสร็จ 2026-07-27)

### 5.1 การตัดสินใจ

| | เลือก | เหตุผล |
|---|---|---|
| block id | `Uint16Array` | slab/บันได/รั้ว/ประตู × วัสดุ ทะลุ 256 แน่ (ตอนนี้ใช้ 28); ย้ายทีหลังต้องแตะ save + worker + lighting hot path พร้อมกัน |
| per-block state | `Uint8Array \| null` **lazy** | terrain ไม่มี state → ไม่จ่ายอะไรเลย; chunk ที่มีบล็อกมี state ค่อย alloc 4KB |
| state ใน worker | `state?` ส่งเฉพาะตอนจำเป็น | `needsStateVolume()` เช็ค 27 chunk ด้วย map lookup แทนอ่าน world เพิ่ม 5832 ครั้ง/mesh |
| save migration | `ver` ในตัว record ไม่ bump `DB_VERSION` | id เก็บเป็น JS number อยู่แล้ว → v1 โหลดได้ตรง ๆ, ไม่ต้องเขียน upgrade path |

**ต้นทุนหน่วยความจำ:** sub-chunk 12KB → 16KB (+33%). render distance 16 ≈ 104MB → 139MB;
มือถือ (rd 6, บังคับ Fast) ≈ 21MB. รับได้ และ `states` แบบ lazy ชดเชยไว้ส่วนหนึ่ง

### 5.2 เกณฑ์ผ่าน

1. ✅ `npm run build` ผ่าน
2. ✅ `scripts/p1-format.ts` — 33 checks (ไม่ต้องมี server)
   - id 5000 / 65535 round-trip (Uint8 จะ wrap เป็น 136)
   - state plane ไม่ถูก alloc จนกว่าจะมีบล็อกที่มี state จริง
   - เปลี่ยนเฉพาะ state = mark dirty; เขียนซ้ำค่าเดิม = no-op
   - **บล็อกตัน 16³ → 1536 quads เป๊ะ**, เหลือ 1024 เมื่อเพื่อนบ้านตัน (จับ format พังแบบเงียบ)
   - ส่ง state volume เข้า mesher แล้วผลลัพธ์ไม่เปลี่ยน (inert จนถึง P5)
3. ✅ MP ไม่กระทบ: `p0-hardening` 38/38, `m4-smoke`/`m4-combat`/`p2-economy`/`p5-zombie` ผ่านครบ
4. ⏳ **ต้องเช็คด้วยตา** (Claude มองภาพที่เรนเดอร์ไม่เห็น + preview headless throttle rAF):
   เปิด `npm run dev` → เดินดูโลก ต้องไม่มีหน้าโหว่/รอยต่อ chunk, ทุบ-วางบล็อกได้, refresh แล้วการแก้ยังอยู่
