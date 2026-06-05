# VoxelCraft — แผนงานโปรเจกต์เกม Voxel 3D บนเว็บ

> เอกสารนี้ออกแบบมาให้ใช้คู่กับ **Claude Code** โดยตรง
> วางไฟล์นี้ไว้ที่ root ของโปรเจกต์ แล้วสั่ง Claude Code ทำทีละเฟส
> แต่ละเฟสถูกออกแบบให้ "ทำจบได้ในหนึ่งรอบ + ทดสอบเห็นผลได้จริง" ก่อนไปเฟสถัดไป

---

## 1. ขอบเขตและการตัดสินใจหลัก (Scope)

เป้าหมาย: เกม sandbox 3D สไตล์ Minecraft เล่นบน browser ทำงานลื่นแม้บน integrated GPU

การตัดสินใจที่ล็อกไว้ก่อนเริ่ม (เปลี่ยนได้ แต่ควรตั้งใจตั้งแต่ต้น):

| หัวข้อ | เลือก | เหตุผล |
|--------|-------|--------|
| โหมดเกม | Creative ก่อน, Survival เป็น stretch | ลด scope, ได้ core engine ก่อน |
| โลก | Infinite (chunk streaming) | จุดเด่นของ Minecraft จริง |
| Multiplayer | เฟสท้ายสุด (optional) | เพิ่ม complexity เยอะ แยกออกไป |
| ขนาด chunk | 16×16×16 (sub-chunk แบบ stack) | เหมาะกับ meshing ใน worker |
| ความสูงโลก | 8 chunks = 128 บล็อก | พอสำหรับภูเขา/ถ้ำ ไม่กิน memory เกิน |

> **สิ่งที่ Claude Code ทำไม่ได้:** มันมองภาพที่เรนเดอร์ออกมาไม่เห็น แต่ละเฟสจึงต้องมี "เกณฑ์ที่คุณเช็คเองได้" (เห็นอะไร, เดินได้ไหม, FPS เท่าไหร่) เอกสารนี้กำหนดเกณฑ์นั้นไว้ในทุกเฟส

---

## 2. Tech Stack

```
- Build tool   : Vite              (dev server เร็ว, HMR, รองรับ TS/worker)
- Language     : TypeScript        (โปรเจกต์ใหญ่ ควรมี type ตั้งแต่ต้น)
- Renderer     : Three.js          (WebGL, ecosystem ใหญ่)
- Noise        : simplex-noise     (terrain generation)
- Worker       : Web Worker + Comlink (meshing นอก main thread)
- Storage      : IndexedDB (idb)   (save โลกในเครื่อง)
- UI overlay   : DOM ธรรมดา หรือ React layer บาง ๆ (ไม่จำเป็นต้องใช้ React กับ game loop)
- Multiplayer  : Node + ws / Colyseus (stretch เท่านั้น)
```

**ทำไมไม่ใช้ React/Next เป็นหลัก:** game loop ควรคุมเองด้วย `requestAnimationFrame` ไม่ผูกกับ render cycle ของ React ใช้ React ได้แค่เลเยอร์ UI (hotbar, เมนู) ถ้าอยาก แต่ไม่จำเป็น

---

## 3. โครงสร้างไฟล์

```
voxelcraft/
├── PLAN.md                  ← ไฟล์นี้
├── CLAUDE.md                ← คู่มือให้ Claude Code (ดูหัวข้อ 7)
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
└── src/
    ├── main.ts              ← entry point, ประกอบทุกระบบ
    ├── core/
    │   ├── Engine.ts        ← renderer, scene, camera, game loop
    │   ├── Input.ts         ← keyboard / mouse / pointer lock
    │   └── Clock.ts         ← delta time, fixed timestep สำหรับ physics
    ├── world/
    │   ├── Chunk.ts         ← voxel storage (Uint8Array), get/set block
    │   ├── ChunkManager.ts  ← load/unload chunk รอบตัวผู้เล่น
    │   ├── World.ts         ← API กลาง: getBlock/setBlock ทั้งโลก
    │   └── Generator.ts     ← noise → terrain (พื้น, ภูเขา, ต้นไม้)
    ├── mesh/
    │   ├── Mesher.ts        ← chunk data → geometry (face culling/greedy)
    │   ├── mesher.worker.ts ← รัน Mesher ใน Web Worker
    │   └── TextureAtlas.ts  ← รวม texture + map UV
    ├── player/
    │   ├── Player.ts        ← ตำแหน่ง, กล้อง, สถานะ
    │   ├── Controller.ts    ← เดิน/กระโดด + AABB voxel collision
    │   └── Raycaster.ts     ← DDA voxel raycast (เล็งบล็อก)
    ├── blocks/
    │   └── registry.ts      ← นิยามบล็อก: id, texture ต่อหน้า, solid, transparent
    ├── ui/
    │   ├── Hotbar.ts
    │   ├── DebugHUD.ts      ← FPS, พิกัด, chunk count
    │   └── crosshair.css
    └── persistence/
        └── SaveManager.ts   ← serialize chunk ที่ถูกแก้ → IndexedDB
```

---

## 4. สถาปัตยกรรมระบบ (หน้าที่ของแต่ละโมดูล)

**Engine** — เป็นเจ้าของ `renderer`, `scene`, `camera` และ game loop หลัก เรียก `update(dt)` กับ `render()` ทุกเฟรม ไม่รู้จัก logic ของเกมโดยตรง

**World / ChunkManager** — เก็บ chunk ใน `Map<string, Chunk>` (key = `"cx,cy,cz"`) คำนวณว่า chunk ไหนควร load/unload ตามตำแหน่งผู้เล่น (render distance) สั่ง Generator สร้าง chunk ใหม่ และสั่ง Mesher rebuild เมื่อ chunk เปลี่ยน

**Chunk** — เก็บบล็อกใน `Uint8Array(16*16*16)` แปลง local coord → index ด้วย `x + y*16 + z*256` มี dirty flag บอกว่าต้อง re-mesh

**Mesher** — รับข้อมูล chunk + chunk ข้างเคียง (จำเป็นสำหรับ cull หน้าขอบ chunk) แล้วสร้าง position/uv/normal/color arrays ทำงานใน Web Worker เพื่อไม่ให้เฟรมกระตุก ส่งกลับเป็น transferable `ArrayBuffer`

**Player / Controller / Raycaster** — Controller ทำ physics (gravity + AABB collision กับ voxel) Raycaster ใช้ DDA (Amanatides & Woo) หาบล็อกแรกที่กล้องเล็ง คืนพิกัดบล็อก + normal ของหน้าที่โดน (ไว้คำนวณตำแหน่งวางบล็อก)

**SaveManager** — เก็บเฉพาะ chunk ที่ผู้เล่นแก้ (diff จากที่ generator สร้าง) ลง IndexedDB ตอน load ถ้ามี save ใช้ save ไม่งั้น generate ใหม่จาก seed

---

## 5. Data Model

```ts
// blocks/registry.ts
interface BlockType {
  id: number;
  name: string;
  textures: { top: string; bottom: string; side: string }; // ชื่อใน atlas
  solid: boolean;        // ชนได้ไหม
  transparent: boolean;  // เช่น น้ำ/ใบไม้/กระจก → render pass แยก
}

// world เก็บแบบนี้
type ChunkKey = `${number},${number},${number}`;
const chunks = new Map<ChunkKey, Chunk>();
```

แปลงพิกัด (จุดพังบ่อย — เขียน util ให้ครบตั้งแต่ต้น):
```
worldX → chunkX = Math.floor(worldX / 16)
worldX → localX = ((worldX % 16) + 16) % 16   // กัน negative modulo
```

---

## 6. Roadmap — แบ่งเป็นเฟส (สั่ง Claude Code ทีละอัน)

### Phase 0 — Setup
- ตั้งโปรเจกต์ Vite + TS + Three.js, ลง dependencies
- `Engine.ts`: scene เปล่า + fog + sky color + render loop + resize handler
- **เกณฑ์ผ่าน:** `npm run dev` แล้วเห็นจอสีฟ้าว่าง ๆ, console ไม่มี error, DebugHUD โชว์ FPS

### Phase 1 — Chunk เดียว + voxel + face-culling mesh
- `Chunk.ts` (Uint8Array storage), `Mesher.ts` แบบ face culling (render เฉพาะหน้าที่ติดอากาศ)
- สร้าง chunk แบนทดสอบ 1 ก้อน, baked shade ต่อหน้า (บนสว่าง/ล่างมืด)
- **เกณฑ์ผ่าน:** เห็นพื้นบล็อก 16×16 สีต่างกันตามหน้า

### Phase 2 — Player controller + physics
- `Input.ts` (pointer lock + WASD), `Controller.ts` (gravity, jump, AABB voxel collision)
- **เกณฑ์ผ่าน:** เดินบนพื้นได้, กระโดดได้, เดินชนกำแพงไม่ทะลุ, ไม่ตกทะลุพื้น

### Phase 3 — Block interaction
- `Raycaster.ts` (DDA), ทุบ (คลิกซ้าย) / วาง (คลิกขวา), highlight box, `Hotbar.ts`
- **เกณฑ์ผ่าน:** ทุบ/วางบล็อกได้, วางไม่ทับตัวเอง, hotbar เลือกชนิดได้

### Phase 4 — Chunk system + world generation
- `ChunkManager.ts` (load/unload ตาม render distance), `Generator.ts` (simplex noise → ภูเขา/พื้น + ต้นไม้)
- mesher ต้องดู chunk ข้างเคียงเพื่อ cull หน้าขอบให้ถูก
- **เกณฑ์ผ่าน:** เดินไปเรื่อย ๆ แล้วโลกโผล่มาเรื่อย ๆ, chunk ไกลหายไป, ไม่มีรอยต่อ chunk โหว่

### Phase 5 — Worker meshing + texture atlas + AO
- ย้าย Mesher เข้า `mesher.worker.ts` (ส่งผลลัพธ์เป็น transferable buffer)
- `TextureAtlas.ts` + UV mapping, ใส่ texture จริง, ambient occlusion ที่มุมบล็อก
- **เกณฑ์ผ่าน:** มี texture, FPS ไม่ตกตอน chunk โหลด (meshing ไม่บล็อก main thread)

### Phase 6 — Persistence
- `SaveManager.ts`: เก็บ chunk ที่แก้ลง IndexedDB, โหลดกลับตอนเปิดใหม่, ใช้ seed สำหรับส่วนที่ยังไม่ถูกแก้
- **เกณฑ์ผ่าน:** ทุบ/วางบล็อก → refresh หน้า → การแก้ยังอยู่

### Phase 7 — Polish
- กลางวัน/กลางคืน, skybox, น้ำ (transparent render pass), เสียง, inventory UI, debug overlay เต็มรูปแบบ
- **เกณฑ์ผ่าน:** บรรยากาศครบ, น้ำโปร่งแสงถูกต้อง

### Phase 8 — Multiplayer (stretch)
- Server Node + ws/Colyseus เป็น authority, sync ตำแหน่งผู้เล่น + การแก้บล็อก
- **เกณฑ์ผ่าน:** 2 เครื่องเห็นกันและเห็นการแก้บล็อกของอีกฝ่าย

### Phase 9 — Survival (stretch)
- Lighting propagation (flood-fill แสงคบเพลิง), mob พื้นฐาน, ระบบเก็บของ/คราฟต์

---

## 7. แนวทางเขียน CLAUDE.md (สำคัญมาก)

สร้างไฟล์ `CLAUDE.md` ที่ root พร้อมเนื้อหาประมาณนี้ Claude Code จะอ่านทุกครั้งที่เริ่ม:

```md
# คำสั่งสำหรับ Claude Code

## บริบทโปรเจกต์
อ่าน PLAN.md ก่อนเสมอ เรากำลังทำเฟสไหนดูจาก git log / TODO

## กฎการทำงาน
- ทำทีละเฟสตาม PLAN.md ห้ามข้ามเฟส
- หลังแก้โค้ดทุกครั้งต้องรัน `npm run build` ให้ผ่าน (ไม่มี TS error)
- คุณ (Claude) มองภาพที่เรนเดอร์ไม่เห็น เมื่อจบเฟสให้สรุป
  "เกณฑ์ผ่าน" ของเฟสนั้น แล้วบอกผมให้เปิด localhost เช็คด้วยตา
- ห้ามสร้าง mesh แยกต่อบล็อก ใช้ face culling/greedy เท่านั้น
- meshing ต้องอยู่ใน Web Worker (ตั้งแต่ Phase 5)

## โครงสร้าง
ดู section 3 ใน PLAN.md ห้ามวางไฟล์ผิดโฟลเดอร์

## Code style
- TypeScript strict mode, ไม่มี any ที่ไม่จำเป็น
- ฟังก์ชันแปลงพิกัด world/chunk/local ต้องอยู่ที่เดียว (อย่าเขียนซ้ำ)
```

**วิธีสั่งงานทีละเฟส (ตัวอย่าง prompt):**
> "อ่าน PLAN.md แล้วทำ Phase 1 ให้จบ สร้าง Chunk.ts กับ Mesher.ts แบบ face culling ตามสเปก เสร็จแล้วบอกเกณฑ์ผ่านให้ฉันเช็ค"

---

## 8. ข้อควรระวังทางเทคนิค (จุดพังบ่อย)

- **อย่าสร้าง Mesh ต่อบล็อก** — โลกใหญ่จะตายทันที ใช้ merged geometry ต่อ chunk
- **Cross-chunk culling** — ตอน mesh ขอบ chunk ต้องรู้บล็อกของ chunk ข้างเคียง ไม่งั้นจะเห็นหน้าโหว่หรือเรนเดอร์หน้าที่มองไม่เห็นเกินจำเป็น
- **Negative modulo** — `-1 % 16` ใน JS = -1 ไม่ใช่ 15 ต้องใช้ `((n % 16) + 16) % 16`
- **Texture atlas bleeding** — ใช้ `NearestFilter` + ปิด mipmap หรือเว้น padding ระหว่างไทล์ ไม่งั้นขอบ texture จะรั่ว ทางที่ดีกว่าคือ `THREE.DataArrayTexture` (texture array)
- **Transparent blocks** — น้ำ/กระจก/ใบไม้ ต้อง render pass แยกและไม่ cull หน้าที่ติดบล็อกโปร่งแสงด้วยกัน
- **Worker data transfer** — ส่ง geometry กลับเป็น transferable `ArrayBuffer` (อย่า clone object ใหญ่)
- **Physics tunneling** — ความเร็วสูง + dt ใหญ่ทำให้ทะลุบล็อก ใช้ fixed timestep หรือ clamp dt และเช็ค collision ทีละแกน

---

## 9. คำสั่งเริ่มต้น

```bash
npm create vite@latest voxelcraft -- --template vanilla-ts
cd voxelcraft
npm install three simplex-noise idb comlink
npm install -D @types/three vite-plugin-comlink
# วาง PLAN.md และ CLAUDE.md ไว้ที่ root
# เปิด Claude Code แล้วสั่ง: "อ่าน PLAN.md แล้วทำ Phase 0"
```
