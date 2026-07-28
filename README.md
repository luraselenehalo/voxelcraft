# VoxelCraft

เกม voxel sandbox 3D สไตล์ Minecraft ที่รันบนเบราว์เซอร์ล้วน ๆ — ไม่ต้องติดตั้งอะไร เปิดลิงก์แล้วเล่นได้เลย
พร้อมโหมด **co-op สำหรับห้องเรียน** ที่ครูกดไฟล์เดียวเปิดเซิร์ฟเวอร์ แล้วนักเรียนสแกน QR เข้าเล่นพร้อมกันได้ทั้งห้อง

สร้างด้วย TypeScript + Three.js + Vite ไม่มี game engine สำเร็จรูป — ระบบ chunk, meshing, แสง, ฟิสิกส์
และ multiplayer เขียนขึ้นเองทั้งหมด

---

## เล่นยังไง

```bash
npm install
npm run dev
```

เปิด URL ที่ขึ้นมา (ปกติ `http://localhost:5173`)

### ปุ่มควบคุม

| ปุ่ม | ทำอะไร |
|---|---|
| `WASD` / `Space` | เดิน / กระโดด · ดับเบิล `W` = วิ่ง |
| คลิกซ้าย (กดค้าง) | ทุบบล็อก — ใน survival ใช้เวลาตามความแข็งของบล็อก |
| คลิกขวา (กดค้าง) | วางบล็อก |
| `1`–`9` / ลูกกลิ้งเมาส์ | เลือกช่องของ |
| `E` | เปิดกระเป๋า |
| `Q` / `Ctrl+Q` | ทิ้งของ 1 ชิ้น / ทั้งกอง (survival) |
| `F` | บิน (creative เท่านั้น) |
| `B` | สลับมุมกล้อง (บุคคลที่ 1 → หลัง → หน้า) |
| `T` / `Enter` | แชท + คำสั่ง |
| `F3` | ข้อมูล debug (FPS, พิกัด, ระดับแสง) |
| `Esc` | เมนูหยุดเกม |

รองรับมือถือเต็มรูปแบบ (จอยสติ๊ก + ปุ่มบนจอ + ป้องกันจอดับ)

### คำสั่งแชท

`/gamemode <creative|survival>` · `/give <item> [count]` · `/time <day|night|0..1>` ·
`/tp <x y z>` · `/rd <n>` · `/freeze` · `/clear` · `/help`

---

## โหมดเกม

### Creative
บินได้ บล็อกไม่จำกัด ทุบทันที — โหมดสร้างอย่างเดียว

### Survival
- **กดค้างทุบ** ตามความแข็งจริงของ Minecraft (ดิน 0.75 วิ · หิน 2.25 วิ · ท่อนไม้ 3 วิ) พร้อมรอยแตก 8 ระดับ
- **ของหล่นเป็น entity** ตกตามแรงโน้มถ่วง รวมกอง แล้วดูดเข้าตัวเมื่อเดินทับ
- **กระเป๋าจริง 9 + 27 ช่อง** จำกัดกองละ 64 คลิกซ้าย/ขวา/shift ได้ครบ บันทึกลง IndexedDB
- **เลือด 10 หัวใจ** — ตกสูง จมน้ำ ติดในกำแพง ตกนอกโลก ฟื้นเลือดเอง ตายแล้วของหล่นหมด
- **คบเพลิงมีความหมาย** — ขุดแร่ถ่านหินได้คบเพลิง แสงระดับ 14 ป้องกันมอนสเตอร์เกิดได้รัศมี 6 บล็อก

### Co-op "Classroom Survival"
โหมดหลายคนสำหรับห้องเรียน: ป้องกันฐานจากเวฟซอมบี้ ตอบคำถามจากไฟล์ CSV ที่ครูเตรียมเอง
ได้เหรียญไปซื้อของในร้าน มีระบบผี/เกิดใหม่ แผงควบคุมของครู และสรุปผลรายคนเป็น CSV ตอนจบเกม

```bash
npm run dev:mp      # build แล้วเปิดเซิร์ฟเวอร์ที่ :8888
```

ครูเปิด `http://localhost:8888/?host=1` · นักเรียนสแกน QR หรือกรอกรหัสห้อง 4 หลัก

**แจกให้ครูใช้แบบดับเบิลคลิก:**

```bash
npm run build:host:exe
```

ได้โฟลเดอร์ `dist-host/` ที่มี `VoxelCraft-Host.exe` — ก๊อปไปทั้งโฟลเดอร์ ดับเบิลคลิก แล้วเบราว์เซอร์เปิดเอง
พร้อมโชว์รหัสห้องและลิงก์สำหรับเครื่องในวง LAN

---

## สิ่งที่เขียนเองทั้งหมด

- **Chunk streaming** — โลกไม่มีที่สิ้นสุด แบ่ง 16³ ต่อ sub-chunk โหลด/ปลดตามระยะ พร้อม budget ต่อเฟรมเพื่อไม่ให้กระตุก
- **Meshing ใน Web Worker** — face culling + ambient occlusion, ส่ง geometry กลับเป็น transferable buffer,
  แยก 4 bucket (ทึบ / โปร่งแสง / cutout / เปล่งแสง)
- **แสงแบบ Minecraft** — flood fill 2 ช่อง (sky + block) แบบ incremental, bake ลง vertex color แล้วให้ shader
  ผสมกับสีท้องฟ้าตามเวลา — ไม่มีต้นทุนต่อเฟรม
- **เงาดวงอาทิตย์ + god rays** (โหมด Fancy) พร้อม dynamic resolution ที่ปรับตาม FPS อัตโนมัติ
- **ฟิสิกส์ AABB** แยกแกน ใช้ร่วมกันทั้ง client และ server
- **Multiplayer แบบ server-authoritative** — ทุกการตัดสินใจเกิดที่เซิร์ฟเวอร์ client ส่งแค่ intent
- **Texture atlas วาดด้วยโค้ด** ไม่มีไฟล์ภาพภายนอกเลยสักไฟล์

## โครงสร้างโปรเจกต์

```
src/
├── shared/     # TS บริสุทธิ์ ใช้ทั้ง client และ server — ห้าม import Three.js / DOM
│               # registry, physics, mining, items, inventory, health, lightRules, protocol
├── client/     # เกมทั้งหมด: core, world, mesh, player, entities, ui, net, persistence
└── server/     # Node WebSocket host สำหรับ co-op
scripts/        # เทสต์ headless + เครื่องมือ build
```

## เทสต์

โปรเจกต์นี้ตรวจ logic ด้วยเทสต์ headless (ไม่ต้องเปิดเบราว์เซอร์) เพราะกฎอย่าง "ตก 10 บล็อกเจ็บเท่าไร"
หรือ "กระเป๋าเต็มแล้วของหายไหม" ตรวจด้วยตาไม่ได้จริง

```bash
npx tsx scripts/p1-format.ts    # chunk format (Uint16 + block state)
npx tsx scripts/p2-model.ts     # สูตรขุด + ทุกการดำเนินการของกระเป๋า
npx tsx scripts/p2-drops.ts     # ของหล่น: ฟิสิกส์ / รวมกอง / เก็บของ
npx tsx scripts/p3-health.ts    # เลือด ดาเมจ ฟื้นตัว
npx tsx scripts/p3-light.ts     # กฎแสง + registry
npx tsx scripts/p5-shapes.ts    # รูปทรงบล็อก: mesh / UV / การชน
```

เทสต์ multiplayer ต่อ WebSocket จริง (เปิด `npm run server` ก่อน):

```bash
npx tsx scripts/p0-hardening.ts   # ความปลอดภัย: ยิง payload มั่ว 39 แบบแล้วเซิร์ฟเวอร์ต้องรอด
npx tsx scripts/m4-smoke.ts       # วนครบทุกเวฟจนชนะ
```

ชุดที่ขับ sim ด้วยการ teleport ต้องตั้ง `VOXEL_TEST_NO_SPEED_CHECK=1` ที่เซิร์ฟเวอร์
(รายละเอียดทั้งหมดอยู่ใน [CLAUDE.md](CLAUDE.md))

## Build

```bash
npm run build     # type-check client + server แล้ว build production
npm run preview   # ดู production build
```

---

## สถานะ

Phase 0–7 (sandbox), Phase 8 (co-op ห้องเรียน) และ P0–P3 ของ roadmap เทียบเท่า Minecraft เสร็จแล้ว

| | |
|---|---|
| ✅ P0 | เสริมความปลอดภัย multiplayer |
| ✅ P1 | ขยาย chunk format รองรับ block state |
| ✅ P2 | วงจรขุด: กดค้างทุบ · ของหล่น · กระเป๋าแบบกอง |
| ✅ P3 | Survival: เลือด/ดาเมจ/ตาย · มอนสเตอร์กลางคืน · คบเพลิง + กฎแสง |
| ✅ P4 | เครื่องมือ: tier + ความเร็วขุด + ความทน + คราฟต์ 2×2 |
| 🚧 P5 | รูปทรงบล็อก: แผ่นครึ่ง · บันได · รั้ว (บันไดปีน/ประตู อยู่ pass ถัดไป) |
| ⏳ P6–P8 | ถ้ำ+biome+อากาศ · คราฟต์เต็ม · ตั้งค่าแบบ MC |

แผนละเอียด: [PLAN.md](PLAN.md) · [PLAN_MULTIPLAYER.md](PLAN_MULTIPLAYER.md) ·
[roadmap เทียบเท่า Minecraft](docs/superpowers/specs/2026-07-27-minecraft-parity-roadmap-design.md)
