# คำสั่งสำหรับ Claude Code

## บริบทโปรเจกต์
อ่าน `PLAN.md` ก่อนเสมอ นี่คือเกม voxel 3D สไตล์ Minecraft (ชื่อ VoxelCraft)
รันบน browser ด้วย Vite + TypeScript + Three.js
สถานะปัจจุบัน: ทำ Phase 0–7 เสร็จในโค้ดเบสเดียว (single-player creative)
Phase 8 (multiplayer) และ Phase 9 (survival) ยังไม่ทำ (stretch)

## ฟีเจอร์เพิ่มเติม (นอกเหนือ PLAN.md — โหมดสร้างล้วน ยังไม่มี survival)
- บล็อกตกแต่งแบบ cross (หญ้าสูง/ดอกไม้): `renderType:'cross'` ใน `blocks/registry.ts`
  → mesher แยก bucket "cutout" (alphaTest) ใน `mesh/Mesher.ts`
- มอบสัตว์ฟาร์ม (หมู/วัว/แกะ/ไก่): `src/entities/` (Entity, Mob, MobModel, EntityManager)
  ใช้ physics ร่วม `src/core/physics.ts` (moveAABB) และไฟ Lambert (`Engine.sun/hemi`)
- UI หลัก: `src/ui/{MainMenu,PauseMenu,SettingsScreen,SkinScreen,Inventory}.ts` + `menu.css`
  state machine (menu/playing + panel) อยู่ใน `main.ts`
- ตั้งค่า + skin เก็บใน IndexedDB meta key `'settings'` (`core/Settings.ts`, `persistence/SaveManager.ts`)
- skin แบบพรีเซ็ต + มือบุคคลที่หนึ่ง: `src/player/{Skins,PlayerModel}.ts` + viewmodel pass ใน `Engine`
- อัพโหลดสกิน Minecraft 64×64: `PlayerModel.buildTexturedPlayerModel/buildTexturedArm` (UV แบบ MC),
  เก็บ dataURL ที่ `settings.customSkin` (skinId === 'custom'), อัพผ่าน `SkinScreen`
  - เรนเดอร์ 2 เลเยอร์: base + overlay (หมวก/แจ็กเก็ต/แขนเสื้อ/ขากางเกง) — overlay เป็นกล่องใหญ่กว่า ~1px ใช้ alphaTest
  - โมเดล Classic(แขน 4px)/Slim(แขน 3px) = `settings.slim` ปุ่มสลับใน `SkinScreen` (layout 64×64 modern: แขน/ขาซ้ายแยก region)
- มือถือ item ที่เลือกอยู่: `src/player/HeldItem.ts` (cube/cross texture จาก atlas) ผูกกับ swingPivot
- วิ่งด้วยดับเบิล W: edge-detect ใน `Controller` (นอกจาก Ctrl)
- ท้องฟ้า: `src/core/Sky.ts` (เมฆเลื่อน + ดวงอาทิตย์/จันทร์ + ดาว) materials `fog:false`, ตามกล้อง
- บล็อกให้แสง "Candle": `renderType:'cross' + emissive` → mesher bucket ที่ 4 (emissive, ไม่โดน tint กลางวัน/คืน)
  + `src/core/CandleLights.ts` (pool PointLight สแกนหาเทียนใกล้ตัว ส่อง "มอบ/มือ" เท่านั้น —
  terrain สว่างจาก baked block light แล้ว ไม่ใช้ uniform เทียนอีก)
- บล็อกเปล่งแสงมี `light?:number` (0..15) ใน `blocks/registry.ts` → ตาราง `emission` (Candle 13, Glowstone 15)
  ใช้ seed baked block-light flood fill
- กระเป๋าแบบ carry-on-cursor: `src/ui/Inventory.ts` (คลิกหยิบ→ติดเมาส์, คลิกช่องล่าง=วาง, คลิกที่อื่น=ยกเลิก)
  ⚠️ **กระเป๋า survival ต้องโยนของทิ้งเฉพาะตอนคลิก _นอก_ กรอบ** (`SurvivalInventory.win.contains`) —
  เดิมโยนทุกครั้งที่คลิกไม่โดนช่อง ซึ่งรวมถึงแถบหัวเรื่องกับ **ช่องว่าง 2px ระหว่างช่อง** → คลิกพลาดไม่กี่พิกเซล
  ของทั้งกองหลุดลงโลกหลังตัว ตอนที่ผู้เล่นกำลังมองเมนูอยู่และมองไม่เห็นว่ามันหายไปไหน (creative ไม่โดนเพราะของไม่จำกัด)
  + รองรับ **ลาก** (mousedown ช่องหนึ่ง → mouseup อีกช่อง) เพราะเป็นท่าแรกที่ทุกคนลอง; ปล่อยที่ช่องเดิม = ไม่ทำอะไร
  (ไม่งั้นหยิบขึ้นมาแล้วจะถูกวางกลับทันที)
  ⚠️ **ปิดหน้าจอตอนถือของอยู่ = คืนเข้ากระเป๋า** (เหลือไม่พอค่อยหล่น) กฎเดียวกับ `returnCraftingGrid`
  — เดิมโยนทิ้งตาม MC แต่ MC ปิด GUI แล้วเห็นของลอยออกจากตัวในมุมมอง 3 มิติ ของเราโยนหลังเมนู
  ที่ระดับตาพร้อมความเร็วไปข้างหน้า = ผู้เล่นไม่มีทางเห็น. **การปิดเมนูไม่ใช่ท่าทิ้งของ** — คลิกนอกกรอบต่างหาก
- แชท + คำสั่ง creative: `src/ui/Chat.ts` (เปิดด้วย T/Enter), `Input.setTextCapture` กันคีย์เกมตอนพิมพ์
  คำสั่ง: /time /tp /give /rd /freeze /clear /help
- mesher มี 4 bucket แล้ว: opaque / transparent (น้ำ,กระจก) / cutout (พืช) / emissive (เทียน)
- อนิเมชันบล็อกแตก: `src/core/Particles.ts` (เศษบล็อกเล็กๆ จาก atlas tile กระเด็น+ตก+หด) เรียกใน `tryBreak`
- **ระบบแสงแบบ Minecraft (baked voxel lighting)** — flood-fill 2 ช่อง เก็บใน `Chunk.skyLight/blockLight` (Uint8 0..15):
  - engine: `src/world/Lighting.ts` (incremental). sky = seed 15 จากบนลงล่างจนเจอบล็อกทึบ + กฎ "ลงตรงๆ คง 15",
    block = seed จาก `emission` แล้ว BFS -1/บล็อก. generate→`seedColumn` (มี seam inflow), edit→`onBlockChanged`
    (remove-light + re-add), drain ทีละเฟรมด้วย budget ใน `ChunkManager.update`, คืน chunk ที่เปลี่ยน→mark dirty
  - mesher bake แสงลง vertex `color` = (r=ambient[faceShade·AO], g=skyLevel, b=blockLevel) ส่ง padded sky/block 18³ + flag `smooth` เข้า worker
  - shader `src/world/terrainLight.ts`: `uSkyColor`(=atmo.tint กลางวัน/คืน), `uBlockColor`(อุ่น), `uMinLight`(floor)
    → `max(uSkyColor·sky, uBlockColor·block)` × ambient. **แทนที่ candle per-pixel hack เดิมทั้งหมด** (uDayTint/uCandle เลิกใช้)
  - **เงาดวงอาทิตย์ (Fancy เท่านั้น):** DirectionalLight shadow map (`Engine.setSunShadows/updateSun`, ortho ตามผู้เล่น)
    sample เองใน shader (PCF 3×3 + `vc_unpackDepth`) ลดเฉพาะเทอม sky. opaque/cutout mesh ตั้ง `castShadow`
- **god rays / sun shafts (Fancy เท่านั้น):** `src/core/GodRays.ts` — post pass: render scene→RT แล้ว full-screen
  radial blur จากตำแหน่งดวงอาทิตย์บนจอ (luminance > threshold = แหล่งแสง, terrain บัง) บวกกลับเข้าภาพ. `Engine`
  ถือ `GodRays` + `curSunDir` (เซตใน `updateSun`), `frame()` ให้ `godRays.render(...)` คุม render เอง (คืน false =
  เรนเดอร์ปกติ เมื่อดวงอาทิตย์อยู่หลังกล้อง/ใต้ขอบฟ้า/Fast). `engine.setGodRays(fancy)` ใน applySettings. RT resize ตาม resolution/หน้าจอ
- **โหมดภาพ Fancy/Fast** (`settings.fancy`, selector ใน `SettingsScreen`): Fast = flat lighting (มอบ smooth ใน mesher),
  ปิดเงา (`uSunShadowStrength=0`) + god rays, cap render distance (≤6) + resolution (≤0.85), `Sky.setSimple` (ไม่มีเมฆ/ดาว).
  สลับโหมด smooth↔flat = re-mesh ทุก chunk (`ChunkManager.setSmoothLighting`)
- ประสิทธิภาพ: `settings.resolution` (pixel ratio 0.5–2, ดีฟอลต์ 1.0) → `Engine.setResolution`
  + render distance ปรับได้ (2–16) เป็น lever หลักของ FPS บนเครื่องอ่อน
- **Adaptive performance (ลื่น + เข้ากับเครื่อง):**
  - `settings.autoPerformance` (ดีฟอลต์ on): dynamic resolution ใน `Engine.tickAutoResolution` —
    EMA ของ FPS, ปรับ pixel ratio ทีละ 0.1 ทุก ~0.5s ระหว่าง 0.5 ถึง "เพดาน" (= ค่า resolution slider).
    `setResolution`=เพดาน, `setAutoResolution`=เปิด/ปิด, HUD โชว์ `res %`
  - first-run auto-detect: `src/core/DeviceProfile.ts` (cores/deviceMemory/GPU string/mobile) → เลือก preset
    (fancy/renderDistance/resolution) ครั้งแรกเท่านั้น (`SaveManager.isFirstRun`), หลังจากนั้นค่าผู้เล่นชนะ
  - time-budgeted streaming ใน `ChunkManager` (`GEN_BUDGET_MS`/`FRAME_BUDGET_MS` ด้วย `performance.now()`):
    generate column + build mesh จนหมด budget ต่อเฟรม (อย่างน้อย 1) → ไม่มี spike ตอนสตรีม, ช้าก็โหลดน้อยลงเองไม่กระตุก
  - **hot path การโหลด chunk (สำคัญ — เคยทำ FPS 200→10):** `Lighting.seedColumn` ต้องเข้าถึง typed array
    ของ 8 sub-chunk **โดยตรง** (ดึง chunk ครั้งเดียวต่อ sub-chunk แล้ว index array) ห้ามวน `world.getBlock` หลักแสนครั้ง
    (แต่ละครั้ง alloc string key `"cx,cy,cz"` + map lookup → ~40ms/column). + `World` มี 1-entry chunk cache
    (`chunkAt`) ช่วย getBlock/light ทุก hot path. ผล: seedColumn 41ms→3.6ms, เฟรมตอนเดินเข้าพื้นที่ใหม่ ~106ms→20ms
  - sun shadow map re-render เฉพาะตอนผู้เล่น/ดวงอาทิตย์ขยับพอ (`renderer.shadowMap.autoUpdate=false`,
    threshold `SHADOW_MOVE_SQ`) → ยืนนิ่ง = เงาไม่เรนเดอร์ใหม่เลย. feed shader uniform เฉพาะเฟรมที่ `shadowUniformDirty`
    (map กับ matrix sync กันเสมอ). PCF ใน shader ใช้ `textureLod(...,0.0)` กัน warning gradient-in-loop
  - **⚠️ gotcha:** three.js gate การเรนเดอร์เงาที่ `renderer.shadowMap.needsUpdate` (ตัว manager) **ไม่ใช่** `light.shadow.needsUpdate`.
    ถ้า `autoUpdate=false` ต้องตั้ง `renderer.shadowMap.needsUpdate=true` ใน `Engine.updateSun` ทุกเฟรมที่ขยับ ไม่งั้น shadow map ไม่ถูกเรนเดอร์เลย (เงาหายทั้งเกม)
- มุมมองกล้อง (ปุ่ม B): วน first-person → third-back → third-front. ตัวละครในโลกใช้ `src/player/Avatar.ts`
  (build จาก skin/slim เดียวกับมือ, แขน/ขา pivot ที่ไหล่/สะโพก แกว่งตอนเดิน). โมเดล builder ใน `PlayerModel`
  คืน `userData.limbs/head`. raycast ทุบ/วางยิงจาก "ตา" (eye+lookDir) เสมอ ไม่ใช่ตำแหน่งกล้อง → ใช้ได้ทุกมุมมอง
- Avatar animation (เตรียมไว้ทำ multiplayer): ลำตัวหันตามทิศมองแบบ lerp (frame-rate independent, `bodyYaw`),
  หัวเป็น group แยกหมุนอิสระ (clamp ±1.2rad) + ก้มเงยตาม pitch, แขน/ขาแกว่ง amplitude สเกลตามความเร็ว (ease in/out)
- overlay layer ของ skin: `OVERLAY_EXPAND` เล็ก (~0.045) + `FrontSide` (ไม่ใช่ DoubleSide) ให้แนบกับ base ไม่ลอย
  หัว (base+hat) อยู่ใน head group เดียวกัน → หมวก/ผมหมุนตามหัว
  วัสดุ overlay ตั้ง `polygonOffset` (factor -1, units -2) ดึงเข้าหากล้องนิดนึง กัน base/overlay z-fight (ใช้กับตัวบุคคลที่สาม)
- **first-person viewmodel (แขน + item) = `depthTest:false` + `depthWrite:false` + renderOrder (แขน 1, item 2)**
  → เป็นเทคนิคมาตรฐาน FPS hand: ปิด depth test ทำให้ viewmodel **เป็นไปไม่ได้ที่จะ z-fight/กระพริบ** กับโลกหรือกับตัวเอง
  (อาการกระพริบเร็วๆ ตอนเดินคือ z-fighting; polygonOffset/แยก geometry ยังไม่พอเพราะใกล้กล้องมาก) — ดู `buildTexturedArm`/`buildFirstPersonArm`/`HeldItem`
  FP arm ยังเป็นเลเยอร์เดียว (ไม่มี sleeve overlay) ด้วย. ตัวบุคคลที่สามยังมี depth ปกติ + overlay 2 ชั้น
- หมายเหตุ: preview แบบ headless อาจ throttle requestAnimationFrame (เกมหยุดนิ่ง frame=0) ถ้าแท็บไม่ active — เป็นเรื่อง env ไม่ใช่บั๊กโค้ด

## แผนงานถัดไป (Minecraft parity roadmap P0–P8)
ดู `docs/superpowers/specs/2026-07-27-minecraft-parity-roadmap-design.md` — เป้าหมายคือ **Survival เต็มรูปแบบ**
แบ่งเป็น P0 (MP hardening) → P1 (format prep: `voxels`→Uint16 + `states` lazy) → P2 (วงจรขุด) → P3 (survival
gamemode + มอนสเตอร์กลางคืน) → P4 (เครื่องมือ) → P5 (รูปทรงใน mesher) → P6 (โลก+บรรยากาศ) → P7 (คราฟต์เต็ม) →
P8 (แสงเงา + ตั้งค่าแบบ MC). **P0–P5 (pass 1) เสร็จแล้ว** ที่เหลือยังไม่ทำ

### P5 — รูปทรงใน mesher (pass 1/2 เสร็จ: แผ่นครึ่ง / บันได / รั้ว)
- **`shared/blockShapes.ts`** — รูปทรง = รายการกล่อง AABB หน่วย **1/16 เป็นจำนวนเต็ม 0..16**
  (เหมือน MC เขียนโมเดล) ไม่ใช่ float — ทุกการทดสอบ "หน้านี้อยู่บนขอบเซลล์ไหม" / "กล่องนี้ครอบอันนั้นไหม"
  เป็นการเทียบจำนวนเต็มเป๊ะ ๆ. **แหล่งเดียว** แตกเป็น 2 มุมมอง: typed array แบน ๆ ให้ worker
  กับกล่อง 0..1 ให้ฟิสิกส์/กรอบเล็ง → สิ่งที่เห็นกับสิ่งที่เหยียบไม่มีทางไม่ตรงกัน
- **`shared/blockState.ts`** — ไบต์ state ชุดเดียวใช้ทุกรูปทรง: บิต 0-1 facing, 2 half, 3 flag,
  4 hinge, 5-7 สงวน (`isValidState` ปฏิเสธ)
  ⚠️ **`yawToFacing` ต้องคิดจากเวกเตอร์ forward ห้ามปัด `yaw/(π/2)`** — เกมนี้ forward = `(-sin, 0, -cos)`
    yaw จึงโตไปทาง -X การปัดมุมตรง ๆ ได้ทิศ**กลับด้าน** ซึ่งผู้เล่นอ่านว่า "วางมั่ว" ไม่ใช่ off-by-one
  ⚠️ **state 0 ต้องเป็นค่าเริ่มต้นของทุกรูปทรง** — `Chunk.set` alloc state plane เฉพาะตอนเขียนค่าที่ไม่ใช่ 0
    ดังนั้น chunk ที่มีแต่แผ่นครึ่งล่างจะส่ง `states === null` แล้ว mesher อ่านได้ 0 หมด. ถ้า state 0
    ไม่ใช่ค่า default บล็อกจะเพี้ยน**เฉพาะในเซฟที่โหลดมา** ไม่เคยเพี้ยนตอนกำลังวางแล้วมองอยู่ (เทสต์ section [3])
- **แยก `opaque` เป็นสองความหมาย** (เดิมทำ 3 หน้าที่ในธงเดียว: เลือก bucket / cull หน้า / บังแสง+AO)
  - `opaque` = **ลูกบาศก์ทึบเต็มใบ** เท่านั้น → `world/Lighting.ts` ไม่ต้องแก้เลยสักบรรทัด และรูปทรงเลิกบังแสงเอง
    (ตรงกับ MC ที่ slab/stairs/fence มี opacity 0)
  - `opaqueMaterial` = เนื้อทึบไม่ว่ารูปทรงไหน · `bucket` = ตัวเลือก builder (opaque/transparent/cutout/emissive)
  ⚠️ **ห้ามตั้ง `transparent: true` ให้แผ่นครึ่งเพื่อให้เลิก cull** — `transparent` ยังเลือกวัสดุแบบเบลนด์
    DoubleSide + กฎ water-vs-water ด้วย หินแผ่นครึ่งจะกลายเป็นของโปร่งแสงเรียงลึกผิด
- **กฎ cull:** หน้าของกล่องจะถูกตัด **ก็ต่อเมื่อ** อยู่บนขอบเซลล์พอดี **และ** เพื่อนบ้านครอบเป็น
  **สี่เหลี่ยมเป๊ะ** (`shapeFaceExact`) ที่ **ครอบสี่เหลี่ยมของกล่องนี้** (`shapeFaceRect`)
  - "เป๊ะ" สำคัญ: bounding box ของการครอบรูปตัว L จะอ้างว่าครอบรอยเว้าด้วย → **เป็นรูโหว่ในโลก**
  - เป็น containment ไม่ใช่ "ครอบเต็มหน้าเซลล์" เพราะแบบหลังทำให้พื้นแผ่นครึ่งวาดรอยต่อระหว่างแผ่นทุกคู่
  - ลูกบาศก์ต่อลูกบาศก์ยุบเหลือ `!nbOpaque` เดิมเป๊ะ → เลข 1536/1024 quad ของ p1-format ยังจริง
- **รั้วไม่เก็บการเชื่อมต่อ** — mesher สร้าง mask 4 บิตจากเพื่อนบ้านเอง (`FENCE_PX/NX/PZ/NZ` นิยามที่เดียว)
  เพราะถ้าเก็บ การวาง 1 ก้อนต้องเขียน state ใส่เพื่อนบ้านถึง 4 ช่อง = save 4 รายการ, chunk dirty 4 อัน,
  และ 4 โอกาสที่สองเครื่องจะคิดไม่ตรงกัน. ผลพลอยได้: chunk ที่มีแต่รั้วไม่เคย alloc state plane
- **แสงบนหน้า "ภายใน"** (ไม่อยู่บนขอบเซลล์ เช่นหน้าบนของแผ่นครึ่งที่ 8/16): AO เต็ม + แสงจากเซลล์ตัวเอง
  ไม่ไล่ corner tap เพราะเพื่อนบ้าน ±1 ไม่ได้อยู่ติดหน้านั้นจริง (จะได้เงาแข็ง ๆ พาดเสารั้วจากกำแพงข้างหลัง)
- **UV เป็น box mapping ฟรี** — แทน offset 0/1 เดิมด้วยเศษส่วนของกล่อง เพราะ atlas เป็น `flipY=false`
  และโค้ดเดิมเขียน `texV = vMax - oy*dV` อยู่แล้ว → ข้างแผ่นครึ่งล่างได้ V ช่วง [กลาง, vMax] = **ครึ่งล่างของไทล์
  ที่ความหนาแน่นเท็กเซล 1:1** ไม่ใช่ไทล์เต็มที่ถูกบีบ (บั๊กคลาสสิกที่ดูด้วยตาแล้วผ่าน)
- **ฟิสิกส์:** `SHAPE_CLASS` (0 ไม่ชน / 1 ลูกบาศก์เต็ม / 2 ต้องดูรูปทรง) — terrain เป็น class 1 ทั้งหมด
  ต้นทุนที่เพิ่มต่อการ probe คือ **อ่าน Uint8Array 1 ครั้ง + เทียบ 1 ครั้ง** บน id ที่ดึงมาอยู่แล้ว
  - `BlockSource.getState` เป็น **required** ตั้งใจ — optional ที่ source ลืม implement = บันไดชนเป็นลูกบาศก์
    บน server แต่เป็นบันไดบน client ซึ่ง anti-cheat จะอ่านว่าเดินผิดกฎ
  - resolve การชนไปที่ **หน้าของกล่อง** ไม่ใช่ขอบเซลล์ (ลูกบาศก์ให้ค่าเดิมเป๊ะ)
  - `stepHeight` เป็น opt-in ต่อ body (ผู้เล่น 0.55 เท่านั้น) — มอบมี auto-hop ใน `mobAI` อยู่แล้วห้ามได้กลไกที่สอง
    และของหล่นต้องไม่ปีนกำแพง → เทสต์ p2-drops/p3-mobs/co-op ยังเหมือนเดิมทุกข้อ
- **แผ่นครึ่ง 2 อัน = บล็อกเต็มของวัสดุนั้น** (ไม่ใช่ state "double") → 3 ไม้ → 6 แผ่น → 3 ไม้ ไม่ขาดทุน
  และไม่ต้องมีรูปทรง/ค่า state/กฎดรอปเพิ่มสักอย่าง
- **รั้วชนเป็นลูกบาศก์เต็มโดยตั้งใจ** — รักษา invariant "ทุกกล่องอยู่ในเซลล์ตัวเอง" ซึ่งเป็นเหตุผลที่
  `moveAABB` สแกนแค่เซลล์ที่ AABB ทับ. รั้วสูง 1.5 แบบ MC จะทำให้มอบทุกตัว/ของหล่นทุกชิ้น probe เพิ่มอีกแถวตลอดกาล
  (แลกกับ: มุดทแยงระหว่างเสาไม่ได้ และกระโดดข้ามรั้วได้)
- **co-op ยังวางรูปทรงไม่ได้** (`isShaped` gate + ข้อความในแชท) — `protocol.ts` `place`/`blockSet` ไม่มีช่อง state
  และ `ServerWorld` เก็บแต่ id → จะไปโผล่หันทิศเหนือที่เครื่องคนอื่น **และชนคนละแบบกับที่ server คิด**
  ซึ่ง anti-cheat P0 จะอ่านว่าเดินผิดกฎ. `ServerWorld.getState` คืน 0 ตรง ๆ (ซื่อสัตย์ ไม่ใช่ขี้เกียจ)
- ไอคอนวาดเป็นรูปร่างใน `ui/icons.ts` (ไม่ใช้ไทล์ใหม่) — ไม่งั้น Oak Slab จะ **เหมือน Planks ทุกพิกเซล**
- สูตร 2×2: 3 ไม้→6 แผ่น · 3 หินกรวด→6 แผ่น · 4 แผ่น→2 บันได · 3 ไม้+แท่ง→2 รั้ว
  (ของจริงต้อง 3 ช่องเรียง — provisional เหมือน P4 จะถูกแทนใน P7). **เทสต์เช็คว่าไม่มี multiset ซ้ำกัน**
  เพราะซ้ำแล้วไม่ error แค่ทำให้สูตรที่มาทีหลัง**เข้าไม่ถึงเงียบ ๆ** (P4 กิน 11 ชุด P5 อีก 5)
- **จาก adversarial review (13 ข้อยืนยัน → 5 บั๊กจริง + 2 cosmetic) — ทุกข้อมีเทสต์คุมแล้ว:**
  - ⚠️ **ตกทะลุพื้นแผ่นครึ่ง (ร้ายแรงสุด)** — probe ดูชั้นเซลล์เดียวที่ขอบนำไปตก ซึ่งถูกต้องตอนทุก collider
    เต็มเซลล์ (ล้นไปเท่าไหร่ก็ยังอยู่ในนั้น) แต่กล่องสูงครึ่งเดียวมีหน้าต่างรับแค่ครึ่งเซลล์
    → วัดได้: พื้นหินไม่เคยรั่วที่ความสูงใด ๆ แต่พื้นแผ่นครึ่งรั่วตั้งแต่ตก 16 บล็อกที่ 60fps
    และ **ตก 3 บล็อกเมื่อ dt ชน clamp 0.05** (เครื่องอ่อน). แก้ด้วย **sub-step ตาม `MIN_COLLISION_EXTENT`**
    (ยึด terminal 55 → มากสุด 6 รอบ และเฉพาะตอนตกเร็ว) + เทสต์ยืนยันค่านี้กับ catalogue จริง
    → เพิ่ม collider ที่บางกว่านี้ใน pass 2 จะ **แดงที่เทสต์** ไม่ใช่ผู้เล่นร่วงออกนอกโลก
  - ⚠️ **สำลักในที่โล่ง** — `Health.headInSolid` ใช้ `isSolid` ซึ่งตั้งแต่ P5 **ไม่ได้แปลว่า "เซลล์เต็ม" อีกแล้ว**
    → ยืนใต้แผ่นครึ่งบนแล้วโดนดาเมจ. เปลี่ยนไปทดสอบเรขาคณิตจริงด้วย `overlapsBlock` ที่ระดับตา
  - ⚠️ **กฎรวมแผ่นครึ่งใช้ได้แค่ครึ่งเดียว** — `tryPlace` เช็ค `isSolid(hit+normal)` **ก่อน** เรียก
    `resolvePlacement` → เซลล์ที่มีแผ่นครึ่งอยู่แล้วถูกปฏิเสธ ทั้งที่นั่นคือเคสรวมพอดี. ย้าย guard ไปไว้ใน
    สาขา co-op เท่านั้น (co-op ยังวางที่ hit+normal ตรง ๆ)
  - corner tap ของแสง: จุดยอดที่อยู่ **กลางเซลล์** (ขอบบนของข้างแผ่นครึ่งที่ 8/16) ไม่มีเพื่อนบ้านในทิศนั้น
    → offset 0 (แทน ±1) ทำให้ tap ตกกลับมาที่เซลล์อากาศของหน้านั้นเอง = ไม่บัง + เฉลี่ยค่าเดิมซ้ำ ค่าไม่เปลี่ยน
    ไม่งั้นได้แถบเงาแข็งพาดกลางแผ่นครึ่ง. ลูกบาศก์ (0 หรือ 1 เป๊ะ) ยังได้ ±1 เหมือนเดิมทุกประการ
  - คบเพลิงต้องการ `hasFullTopFace` ไม่ใช่แค่ `isSolid` (วางบนแผ่นครึ่งล่างแล้วจะลอย 0.5)
  - กรอบเล็งของต้นไม้กลับเป็นเซลล์เต็ม — raycast ยังเล็งทั้งเซลล์ (ไม่ solid จึงไม่เข้าทางรูปทรง) กรอบเล็กกว่าที่คลิกได้จริงคือของเสีย
  - **ข้อที่ review ยืนยันแต่ผมทำซ้ำไม่ได้:** "step-up มุดเพดาน" — fuzz 350k เฟรมไม่พบเลยทั้งมีและไม่มี guard
    (`moveAxis` แนวนอนสแกน Y ครบช่วง AABB ที่ยกแล้ว จึงบล็อกและ revert เอง) เก็บ `bodyClear` ไว้เพราะราคาถูก
    แต่แทนเทสต์ที่อ่อนด้วย **fuzz invariant "เริ่มโล่ง ต้องจบโล่ง"** ซึ่งจับบั๊กประเภทนี้ได้จริง
  - ยังไม่แก้ (cosmetic, บันทึกไว้): รอยแตกตอนขุดกับ particle ยังเป็นลูกบาศก์เต็มบนบล็อกมีรูปทรง
- **ทดสอบ:** `p5-shapes` 86 (regression 1536/1024, ตาราง, state-0, เมทริกซ์ cull, แถบ UV, รั้ว, ฟิสิกส์, สูตร, ดรอป,
  + section [12] ทุกข้อจาก review). ⚠️ **เทสต์ใน `scripts/` ไม่ถูก type-check โดย `npm run build`** (`include: ['src']`)
  — stub ที่ขาด `getState` จะพังตอนรันเท่านั้น และ p3-health ผ่านมาได้เพราะบังเอิญไม่เคยแตะบล็อกมีรูปทรง
  - ⚠️ **ตรวจการเรนเดอร์อัตโนมัติไม่ได้** — พรีวิว headless ได้ canvas 0×0 และ rAF ถูก throttle
    ที่ทำได้คือ import โมดูลผ่าน bundler ของเบราว์เซอร์แล้ว mesh ตรง ๆ (ยืนยันแล้ว: จุดยอดอยู่ที่ y .500
    และ .375/.5625/.750/.9375 = ราวรั้วตามที่ประกาศ) **แต่หน้าตาจริงต้องใช้คนดู**
- ยังไม่ทำใน pass นี้: บันไดปีน / ประตู / ประตูกล / คบเพลิงติดผนัง / มุมบันไดแบบ inner-outer /
  กรอบรอยแตกกับ particle ยังเป็นลูกบาศก์เต็ม / แผ่นครึ่งเป็นหลังคาแล้วแสงฟ้าทะลุ (มอบเกิดใต้หลังคาแผ่นครึ่งได้)

### P4 — เครื่องมือ + คราฟต์ 2×2 (เสร็จ, 2 pass)
- **`shared/tools.ts`** — 4 ประเภท × 4 วัสดุ. **ความเร็วกับ harvest เป็นการตรวจสองอันที่แยกกัน**
  (`toolSpeedFor` ดูแค่ class, `canHarvest` ดู class + level) — ยุบเป็นเงื่อนไขเดียวเมื่อไหร่ผิดทันที
  เพราะอีเต้อทองใน MC เร็วที่สุดแต่ขุดเหล็กไม่ได้. `BLOCK_TOOL_RULES` เป็น `Record<Block,…>` บังคับให้บล็อกใหม่ต้องตัดสินใจ
- **harvest gate:** ขุดโดยไม่มีเครื่องมือที่ถูก = **ไม่ได้ของเลย** ไม่ใช่แค่ช้า (`dropsFor(block, tool)`)
  → หินมือเปล่า 7.5 วิและไม่ได้อะไร, อีเต้อไม้ 1.15 วิ
- **ถ่านหินดรอป "ถ่าน" ไม่ใช่คบเพลิง** แล้วคราฟต์ ถ่าน+แท่งไม้ → คบเพลิง 4 อัน
  ⚠️ **gate กับกริดคราฟต์ต้อง ship พร้อมกัน** — P3 ทำให้ถ่านหินเป็นแหล่งคบเพลิงเดียว ถ้า gate มาก่อนผู้เล่นจะติดอยู่ในความมืด
- **ความทน:** `dmg?` บน `ItemStack` + จุดควบคุมเดียว `normalizeStack()`
  ⚠️ **5 จุดที่ `dmg` หายเงียบ ๆ** (design review จับได้): `copyStack` · `addItem` ตอนเติมช่องว่าง ·
  `takeFromSlot` (กด Q ทิ้ง) · `rightClickSlot` ตอนหย่อนลงช่องว่าง · `quickMove` — ปิดครบพร้อมเทสต์คุมทุกจุด
  เพราะ `dmg` หาย = **ซ่อมฟรี** ซึ่งไม่มีใครแจ้งแต่ทุกคนใช้
  ⚠️ `sameItem` คืน **false สำหรับของที่สึกได้เสมอ** แม้ค่าเท่ากัน — รวมกองแปลว่าต้องมีค่าหนึ่งชนะ
- **`shared/crafting.ts`** — จับคู่ shapeless 2×2, `CraftingState` **แยกจาก `InventoryState`** และไม่ persist
  ⚠️ `returnCraftingGrid()` ตอนปิดหน้าจอ — ทิ้งของไว้ในกริดแล้วปิดคือวิธีคลาสสิกที่ UI คราฟต์กินของผู้เล่น
  สูตรเครื่องมือแบบ 2×2 เป็น **การเบี่ยงจาก MC โดยตั้งใจ** (ของจริงต้อง 3×3) จะถูกแทนใน P7
- `Mining.update` รับ tool และ **รีเซ็ต progress เมื่อสลับของในมือ** (เวลาที่เหลือเพิ่งเปลี่ยน)
- `Hotbar.setSurvivalStack()` วาดเครื่องมือได้ (`setStack` รับ Block จึงแสดงเครื่องมือไม่ได้ — จะกลายเป็นอากาศ)
- ไอคอนเครื่องมือ/แท่งไม้/ถ่าน = ไทล์ procedural 30..47 ใน atlas (เหลือที่ว่างพอ ไม่ต้องขยาย)
- **ทดสอบ:** `p4-tools` 69 (รวมทั้ง 5 จุด durability-drop) · ตรวจใน browser จริง: กริด 2×2, คราฟต์
  ท่อนไม้→ไม้แปรรูป→แท่งไม้→อีเต้อ, shift คราฟต์รวด, และ**ปิดหน้าจอทั้งที่มีของในกริดแล้วของกลับมาครบ**

### P3 — Survival gamemode (เสร็จ, 3 pass)
- **เลือด/ดาเมจ:** `shared/health.ts` (บริสุทธิ์, tick 20Hz) + `client/player/Health.ts` (driver)
  - fall damage = **`ceil(fallDistance - 3)`** ไม่ใช่ floor · fall distance คิดจาก **position delta ไม่ใช่ velocity**
    (เฟรมที่โดน collision clamp จะนับเกิน) · ปีนขึ้นไม่คืนระยะ · `noFall` ตอนบิน/ในน้ำ/**คอลัมน์ยังไม่โหลด**
    (`getBlock` คืน air = ดูเหมือนตกอิสระ → ตายทันทีที่ chunk มาถึง)
  - invulnerability ใช้กฎเต็มของ MC: ในครึ่งแรกของหน้าต่าง หมัดที่**แรงกว่า**ยังเข้าเฉพาะส่วนที่เกิน
  - suffocation **ไม่ hardcode อัตรา** — ยิง 1 dmg ทุก tick แล้วให้ i-frames คุมเอง ได้ ~10 ครั้ง/5 วิพอดี
  - ตาย → ปิดหน้ากระเป๋า**ก่อน**เทของ (ของบนเคอร์เซอร์ไม่อยู่ในช่องไหน จะหายถ้าเทก่อน)
  - HUD หัวใจ/ฟองอากาศวาดลง canvas redraw เฉพาะตอนเลขเปลี่ยน · `panel = 'dead'` ได้ pointer-lock veto ฟรี
- **Torch + กฎแสง:** Candle → Torch (**คง id 27** saved world ไม่พัง), แสง 14, + `CoalOre` (id 28) ดรอป 2 คบเพลิง
  - `shared/lightRules.ts`: `effectiveLight = max(blockLight, floor(skyLight × daylightFactor))`
    — อ่านช่องเดียวไม่ได้ (sky อย่างเดียว = ทุ่งสว่างตอนเที่ยงคืน, block อย่างเดียว = ซอมบี้เกิดกลางแดด)
  - `SAFE_LIGHT = 8` คู่กับ torch 14 → **ปลอดภัยรัศมี 6 พอดี** นี่คือตัวกลไก ไม่ใช่เลขสุ่ม
  - ⚠️ `MAX_BLOCK_ID` ต้อง **คำนวณจาก BLOCKS** — เดิมเขียนตายตัว, เพิ่มบล็อกแล้วไม่มี type error แต่ตาราง
    8 ชุดที่ส่งเข้า worker สั้นไป 1 → บล็อกใหม่เรนเดอร์เป็นอากาศเงียบ ๆ
  - ⚠️ `Lighting.onBlockChanged` เลิกใช้ `process(Infinity)` → `EDIT_LIGHT_BUDGET = 2000` ปล่อยหางให้ per-frame
    (review ยืนยัน: ค่าแสง**ไม่ผิด แค่มาช้า** เพราะคิวเก็บพิกัดแล้วอ่านค่าใหม่ตอน pop)
  - ⚠️ ถ่านหินต้องเป็น**สายแร่** ไม่ใช่เม็ดกระจาย — เวอร์ชันแรกได้ 262 ก้อน/คอลัมน์ = 1,048 คบเพลิง
- **มอนสเตอร์กลางคืน:** `shared/mobAI.ts` (locomotion kernel ที่ **ZombieAI ของ co-op ใช้ร่วม** —
  refactor แบบ behaviour-preserving ยืนยันด้วย co-op suite ครบ), `shared/mobs.ts` (stats + `canSpawnAt`),
  `client/entities/HostileMobs.ts` (sim บริสุทธิ์ pooled) + `HostileRenderer.ts` (model pool, cap 16 / มือถือ 6)
  - spawn ทุก 2 วิ, 12 candidate, วงแหวน 24–48 บล็อก, ต้องมีพื้น + headroom + **มืดพอตาม lightRules**
  - ซอมบี้ไหม้กลางแดด (เคลียร์พื้นผิวตอนเช้าเอง) · melee height-limited สองทาง (ยืนบนเสาไม่โดน แต่ก็ฟันลงไม่ได้)
  - หมัดเปล่า 3 dmg / 0.5 วิ / ระยะ 3.5 · การตีมอบมีลำดับก่อนการขุด (เหมือน MC)
- **ทดสอบ:** `p3-health` 39, `p3-light` 38, `p3-mobs` 36 (รวมข้อชี้ขาด: **พื้นที่จุดคบเพลิงแล้วไม่เกิดมอนสเตอร์เลย**)
  - ⚠️ เทสต์ co-op ควรรันบนเซิร์ฟเวอร์ที่เพิ่งเปิด — รันติดกันหลายชุดบน instance เดียว state ห้องจะค้างจนบางชุดตก

### P2 — วงจรขุด (เสร็จ, 3 pass)
- **โหมด:** `settings.gamemode: 'creative' | 'survival'` (ดีฟอลต์ creative, coerce ใน `mergeSettings`)
  สลับที่ SettingsScreen หรือ `/gamemode`; **ล็อกตอนอยู่ใน co-op** และ `survivalLocal() = !net && gamemode==='survival'`
  เป็น predicate เดียวที่ gate ทุกพฤติกรรมใหม่
- **กดค้างทุบ:** `shared/mining.ts` (สูตร MC) + `HARDNESS: Record<Block,number>` ใน registry (Record บังคับให้บล็อกใหม่
  ต้องมีค่า) + `client/player/Mining.ts` (state machine: ปล่อยปุ่ม/เปลี่ยนเป้า = รีเซ็ต, hardness 0 แตกทันที,
  bedrock เฉย, creative ทุบซ้ำทุก 0.25s ไม่มีรอยแตก)
  - ⚠️ **สูตรต้องคิด tick ตรง ๆ** `ceil(hardness*divisor/speed - 1e-9)` ห้ามใช้ `1/(speed/hardness/divisor)`
    (ได้ 45.00000000000001 → ceil 46 → ทุกบล็อกช้าไป 0.05 วิเงียบ ๆ)
  - `Input` มี held-button (`isMouseDown`) — `mouseup` ผูกที่ **window** + release ตอน blur/หลุด pointer lock
  - `BlockCracks.set` เปลี่ยน texture เฉพาะตอนสเตจเปลี่ยนจริง (การขุดเรียกทุกเฟรมเพื่อ refresh TTL)
- **ของหล่น:** `client/entities/ItemDrops.ts` (sim บริสุทธิ์ ไม่มี THREE, struct แบน + pool, ใช้ `moveAABB`)
  + `client/entities/DropRenderer.ts` (**InstancedMesh ต่อชนิดของ** ไม่ใช่ mesh ต่อชิ้น, cap 256)
  - ⚠️ three r160: `instanceColor` ถึง fragment **ก็ต่อเมื่อมี `USE_COLOR`** (= `vertexColors:true`) และถ้าเปิด
    `vertexColors` โดยไม่มี `color` attribute บน geometry จะได้ (0,0,0) = **ของดำทั้งหมด** ต้องมีทั้งคู่
  - ⚠️ `frustumCulled=false` (bounding sphere ของ batch คือกล่องหน่วยที่ origin → เดินห่างแล้วของหายหมด)
  - ⚠️ ของในคอลัมน์ที่ยังไม่โหลดต้อง **freeze** (`getBlock` คืน air → ร่วงทะลุโลก)
  - callback เก็บของคืน **จำนวนที่รับได้จริง** ไม่ใช่ boolean → กระเป๋าเกือบเต็มเหลือส่วนที่เหลือบนพื้น
- **กระเป๋า 9+27:** `shared/inventory.ts` (ตรรกะบริสุทธิ์ทั้งหมด: addItem คืน leftover, clickSlot/rightClickSlot/
  quickMove, serialize/deserialize ทน save เสีย) + `client/ui/SurvivalInventory.ts` (view+pointer เท่านั้น)
  - `Hotbar.setStack()` **ไม่ยิง `onChange`** — `onChange` เขียน `settings.hotbar` ซึ่งเป็น**พาเลต creative**
    ถ้าให้ survival เขียนทับ พาเลตจะโดนล้างทุกครั้งที่เก็บของ
  - เก็บลง IndexedDB meta key `'inventory'`; creative ใช้ `Inventory.ts` (picker เดิม) ไม่เปลี่ยน
  - `/give <item> [count]` ใน survival ใส่เป็น stack จริง + รายงาน leftover; Q ทิ้ง 1, Ctrl+Q ทิ้งทั้งกอง
- **ทดสอบ:** `scripts/p2-model.ts` (80: สูตร/crack/items/inventory ทุก op ว่าไม่สร้าง-ไม่ทำของหาย/mining state machine),
  `scripts/p2-drops.ts` (19: ตกพื้น/freeze/merge/pickup delay/เก็บได้บางส่วน/cap)
  UI ตรวจใน browser จริงแล้ว (`/give` → 64+36 split, คลิกซ้าย-ขวา-shift, persistence ข้าม reload, สลับโหมดไป-กลับ
  ของไม่หาย) — **แต่การเรนเดอร์ของหล่นแบบ instanced ตรวจ headless ไม่ได้ ต้องดูด้วยตา**

### P1 — chunk format prep (เสร็จ)
เปลี่ยน storage ให้รองรับ block state **ก่อน** ที่จะมีโค้ดพึ่งพามันเยอะ (ย้ายทีหลัง = แตะ save + worker + hot path พร้อมกัน)
- `Chunk.voxels`: `Uint8Array` → **`Uint16Array`** (เพดาน 255 id หายไป — slab/บันได/รั้ว × วัสดุ ทะลุ 256 แน่)
  ต้นทุน +4KB ต่อ sub-chunk (12→16KB); ที่ render distance 16 = ~104→139MB, มือถือ (rd 6) = ~21MB
- `Chunk.states`: `Uint8Array | null` — **alloc เมื่อมีบล็อกที่มี state จริงเท่านั้น** terrain ไม่เคยจ่าย
- `Chunk.set(x,y,z,id,state=0)`, `getState()`; `World.setBlock(...,state=0)`, `World.getState()`
  (เปลี่ยนเฉพาะ state ก็นับเป็น "เปลี่ยน" → mark dirty ถูกต้อง)
- worker protocol: `volume` เป็น `Uint16Array`, เพิ่ม `state?: Uint8Array | null` **ส่งเฉพาะตอนจำเป็น**
  (`ChunkManager.needsStateVolume` เช็ค 27 chunk รอบ ๆ ด้วย map lookup แทนการอ่าน world เพิ่ม 5832 ครั้ง)
  → วันนี้ไม่มีบล็อกไหนมี state = ไม่ alloc ไม่ transfer อะไรเพิ่มเลย
- `buildChunkMesh(volume, sky, block, **state**, tables, atlas, smooth)` — พารามิเตอร์ต่อไว้แล้ว ยังไม่ใช้ (P5 มาใช้)
- save: `StoredEdits` เพิ่ม `ver` + `s?` (`SAVE_FORMAT = 2`); record เก่าที่ไม่มี `ver` โหลดได้ปกติ
  (id เก็บเป็น JS number อยู่แล้ว → ขยายเป็น Uint16 ไม่ต้อง migrate), โลกที่ไม่มี state ไม่เขียน `s` เลย
- **ทดสอบ:** `scripts/p1-format.ts` (33 checks, ไม่ต้องมี server) — รัน Generator→Chunk→padded volume→Mesher จริง
  จุดสำคัญ: บล็อกตัน 16³ ต้อง mesh ออกมา **1536 quads เป๊ะ** และเหลือ **1024** เมื่อเพื่อนบ้านบน-ล่างตัน
  (format พังแบบเงียบ ๆ จะได้ mesh ว่างหรือหน้าหาย — ตัวเลขนี้จับได้)

## Multiplayer (Phase 8 — co-op "Classroom Survival", ดู `PLAN_MULTIPLAYER.md`)
สถานะ: **M0–M8 เสร็จ** + **M9 Pass 1 (bugfix + combat feel) + Pass 2 (economy/shop) + Pass 3 (opt-in questions + ghost fix) + Pass 4 (mid-wave questions + AI + HUD rework) + P0 (security hardening) เสร็จ**
- **P0 — MP hardening (จาก security audit 2026-07-27, 37 ช่องโหว่ยืนยัน):**
  - **crash guards (เคยตายทั้งห้องด้วยข้อความเดียว):** `ws.send('null')` → `JSON.parse` ผ่าน → `msg.t` throw;
    `{"t":"shop"}` → `action.kind` throw; ECONNRESET → ไม่มี `ws.on('error')` → EventEmitter rethrow.
    แก้ใน `server/main.ts`: `isClientMessage()` gate หลัง decode, ครอบ `room.handle` ด้วย try/catch,
    `ws.on('error')`, `process.on('uncaughtException'/'unhandledRejection')`, `maxPayload`
  - **soft-lock:** `stepPhase` เช็ค `this.phase !== 'wave'` **หลัง** `zombies.step` (เดิม endGame ตอนฐานพัง
    แล้ว tail ยังวิ่ง `endWave→enterBuild` ทำให้ห้องฟื้นทั้งที่ baseHp=0 และปุ่ม Start ตาย); `endGame` idempotent;
    `startGame` ล้าง `paused`; ghost bonus question จำกัด `MAX_GHOST_QUESTIONS_PER_DEATH` (ทำให้ repair มีขอบเขต
    → ทีมตายหมด = ฐานพัง = **แพ้** ซึ่งเป็นทางออกที่ถูก ไม่ใช่ตัดจบเวฟ)
  - **host/session:** `disconnectedAt` เป็น **wall-clock** ไม่ใช่ `elapsed` (เดิม host pause แล้วหลุด = ห้องแข็งถาวร
    เพราะ elapsed หยุดเดิน grace เลยไม่มีวันหมด); `vacateHost`/`hostSlotOpen`/`releaseHostIfAbandoned`;
    `leave(id, ws)` เช็ค `c.ws !== ws` (กัน socket เก่าที่ปิดช้าไปตัด session ที่เพิ่งต่อใหม่ / ล้างห้องทิ้ง);
    `reattach` รับ `wantHost`; ไม่ reattach เข้า slot ที่ยัง connected; `MAX_PLAYERS` + per-IP socket cap
  - **anti-cheat:** `acceptMove` ตรวจความต่อเนื่อง — **แยกแกน**: แนวนอน `MAX_MOVE_SPEED`(16), ลง `MAX_FALL_SPEED`(60,
    เพราะ `Controller.TERMINAL`=55 → ถ้ารวมแกนคนตกจากกำแพงตอนเน็ตกระตุกจะโดนดึงกลับ), ขึ้นใช้ลิมิตแนวนอน;
    ผิด = คงตำแหน่งเดิม + ส่ง `correction` + เปิด `MOVE_GRACE_SEC` ให้ client resync. `canEdit` = integer cell +
    `MAX_EDIT_REACH`(7) + edit rate cap (host ยกเว้น reach). `ZombieAI.attack` รับ `py` แล้วใช้ `REACH_HEIGHT`
    เดียวกับซอมบี้ → melee **สมมาตร** (ยืนบนเสาฟันลงไม่ได้แล้ว)
  - **pause guard เปลี่ยนเป็น allow-list** (`join|chat|ping|host:*`) — เดิมเป็น block-list ที่ลืม `voteSkip`/`shop`
  - **hygiene:** rate limit ต่อ client (`MAX_MSGS_PER_SEC`/`MAX_EDITS_PER_SEC`/`CHAT_MIN_INTERVAL_SEC`),
    `join` ซ้ำไม่ล้างโหวต skip (`wasJoined`), `skin` cap ความยาว, `useItem` allow-list, `handleShop` ตรวจ
    `action`+`slot`, `isWeaponInst` กัน "ลังพิษ" ที่ทำให้เพื่อนที่เก็บไปตายตอนฟัน, `weaponTier` fallback FISTS
    แทน throw, `WeaponInst.paid` → ขายคืนตามที่จ่ายจริง (เลเวลฟรีจากลังคืน 0)
  - **รอบแก้ที่ 2 (จาก adversarial review ของ diff เอง — เจอ 3 regression ที่พาสแรกสร้างขึ้น):**
    - **`hostSlotOpen` ต้องเคารพ `HOST_ABANDON_SEC`** ⚠️ พาสแรกเปิด slot ทันทีที่ socket ครูหลุด → นักเรียนที่
      reconnect `?host=1` วนลูปยึด host ได้ตอนครูรีเฟรช/เน็ตกระพริบ (ได้ kick/end/pause + creative + อมตะ +
      **ยกเว้น movement check**) และครูโดนลดเป็น player ถาวร = privilege escalation ที่แย่กว่าเดิม
    - **`moveGraceUntil` ห้ามตั้งตอน reject** ⚠️ พาสแรกทำให้ตัวเช็ค**ปลดอาวุธตัวเอง**: ส่ง move ที่ผิด 1 ครั้ง
      → ได้ 1.5 วิที่ตำแหน่งอะไรก็ผ่าน → teleport ได้เหมือนเดิม. grace มีไว้สำหรับ teleport ที่ **server** ทำ
      (spawn/respawn/anti-fly) เท่านั้น; ตอน reject แค่ throttle correction (`CORRECTION_MIN_INTERVAL_MS`)
    - **reattach ต้องทำแม้ slot ยังดู `connected`** ⚠️ ไม่มี ws heartbeat → wifi หลุดแบบไม่มี FIN ทำให้ socket
      เก่าค้างสถานะ connected เป็นชั่วโมง; พาสแรกเลยไม่ reattach → นักเรียนได้ slot ใหม่ (เหรียญ/ของหาย) และ
      slot ผีบล็อกโหวต skip ทั้งแมตช์. แก้: ปิด socket เก่าแล้ว reattach (token เป็น per-tab random ไม่รั่ว)
    - MAX_PLAYERS นับเฉพาะ `connected` (ไม่งั้น connect→join→close วนลูปจอง slot จนห้องเต็มด้วยผี)
    - chat throttle ใช้ **wall-clock** (ใช้ `elapsed` = แชทได้คนละ 1 ข้อความตลอดกาลใน lobby/paused/ended)
    - `checkSkipVote` bail ตอน paused (เรียกจาก `leave`/`prune` ซึ่งอยู่นอก pause gate)
    - `join` ซ้ำที่ไม่เปลี่ยนอะไร ไม่ re-broadcast lobby (กัน amplification)
    - ผีได้รับการยกเว้น movement check (ผีบินที่ 14×2.2 = 30.8 บล็อก/วิ > ลิมิต 16 → โดนดึงกลับผิด ๆ)
    - `MAX_EDIT_REACH` 7→**8** + วัดจาก `PLAYER_EYE_HEIGHT` (1.62 ย้ายมาอยู่ `gameRules` เป็น single source
      of truth, `Player.ts` re-export) — เดิม client raycast ถึง 6 ถึง**หน้า**บล็อก = ศูนย์กลางไกลได้ 6.87
      บวก lag 0.6 → วางบล็อกปลายระยะตอนวิ่งจะหายเงียบ ๆ
    - `weaponSellRefund` คืน 0 เมื่อไม่มี `paid` + `STARTING_LOADOUT`/`grantItem` stamp `paid: 0`
      (เดิม fallback ราคา catalog = ขายดาบเริ่มต้นฟรีได้ 12 เหรียญ ซ้ำได้ทุกครั้งที่ตาย)
    - failsafe ใช้ `abandonWave()` (เข้า prep เดิม) ไม่ใช่ `endWave()` — เดิมถ้าเวฟ 10 ทีมตายหมดจะได้ **ชนะ**
      + gate ด้วย `hasSurvivalPlayers()` (ครูทดสอบคนเดียวจะไม่โดนเลื่อนเวฟอัตโนมัติ)
    - `endGame` เคลียร์ `ghostQ` + ส่ง snapshot สุดท้าย (phase `ended` ไม่ broadcast แล้ว → client ค้างจอ PAUSED)
    - `decodeURIComponent` ใน HTTP handler มี try/catch (`curl 'host:8888/%'` เคยทำ response ค้างไม่ปิด)
    - client หยุด auto-reconnect + โชว์ข้อความเมื่อได้ `room-full`/`too-many-connections`
  - **⚠️ ข้อจำกัดที่รู้ตัว:** travel budget โตตาม dt (clamp 2s) → คนที่จงใจส่ง move ห่าง ๆ ยังกระโดดได้ ~36 บล็อก/2วิ
    (เร็วกว่าปกติ ~2 เท่า แต่ไม่ใช่ teleport อิสระ) ปิดสนิทต้อง simulate movement ฝั่ง server
  - **ทดสอบ:** `scripts/p0-hardening.ts` (**38 checks**: crash barrage 39 payload, reach, integer cell, crate
    integrity, sell refund, skip-vote, pause, movement รวม **ตกเร็วต้องไม่โดนดึงกลับ** + **reject ต้องไม่ให้ amnesty**,
    rate limit, chat wall-clock, caps, defeat→restart, reconnect ทับ socket ค้าง, host ขโมยไม่ได้) — รัน
    **โดยไม่ตั้ง** `VOXEL_TEST_NO_SPEED_CHECK`. เทสต์เดิมทั้งหมดต้องตั้ง `VOXEL_TEST_NO_SPEED_CHECK=1`
    (มันขับ sim ด้วยการ teleport ไปทับซอมบี้ ซึ่ง client จริงทำไม่ได้)
- M9 Pass 4 ที่ทำแล้ว (question rework + playtest fixes A–H):
  - **(A) night god-ray bug:** GodRays กินทิศ "clamped" sun (y≥0.25 กันมอบดำ) เลยติดตอนกลางคืน → smudge/streak บนฟ้า. แก้: `Atmosphere.sunDirReal` (y ติดลบกลางคืน) ส่งเข้า `Engine.updateSun(...,godRayDir)`; GodRays เพิ่ม gate `elev<=0 → off` + `!(intensity>0.01)` กัน NaN. เช็ค in-browser: กลางคืน render()→false
  - **(B) pointer lock:** `Input.requestLock` retry หลัง ~1.3s (browser บล็อก re-lock ~1.25s หลัง Esc) + **click-to-relock** ใน onPointerDown (กันทุก path ที่หลุด lock). ตอบคำถามด้วย **เมาส์**: accept→`exitPointerLock` โชว์ cursor→คลิกปุ่ม→re-lock ตอนตอบ (1–4 ยังเป็น shortcut, ย้ายมาก่อน lock gate)
  - **(C) mid-wave questions:** ลบ phase 'question' — คำถามยิงระหว่างเวฟ (1–2/เวฟ, `QUESTION_DELAY_*` random) เป็น state คู่ขนาน (ไม่ gate progress). loop: wave→prep→wave. `startQuestion()` คืน bool, `resolveQuestion` ไม่ advanceRound แล้ว, `endWave` เคลียร์ question+qPending. `host:question` ให้ครู/เทสต์บังคับ. UI ย้ายมุมล่างขวา compact กึ่งโปร่ง (ไม่บัง center), watcher เห็น status บรรทัดเดียว
  - **(D) zombie AI:** default = ตีฐาน; เห็นผู้เล่นครั้งแรก roll (`ZOMBIE_TARGET_CHANCE=0.5`) chase/ignore; ignore = ไม่ roll ซ้ำคนเดิม (`decided` set); เป้าตาย/ผี/พ้น `chaseRange`(64) → กลับไปฐาน. `ZombieAI.rng` inject ได้ (เทสต์)
  - **(E) shop key B→M** + แบนเนอร์ `#shop-hint` "Press M" ตอน prep. HUD: invhud เหลือ coins/potion/repair/armor/powerups (อาวุธ/บล็อกไปอยู่ hotbar)
  - **(F/H) 3-slot hotbar** `ui/mp/SurvivalHotbar.ts` (slot1/2 อาวุธ, slot3 บล็อก+count; wheel/เลข1-3/แตะเลือก; ไฮไลต์). มือถือFP โชว์ weapon model (`player/WeaponModel.ts` sword/axe/spear) หรือบล็อก. วางได้เฉพาะ slot3. host ใช้ creative hotbar เดิม
  - **(G) zombie hit feedback:** RemoteZombies flash แดง + floating damage number (`net/DamageNumbers.ts` pooled sprites) จาก event `hit/kill{dmg}`
  - **(H2) pickup toasts** `ui/mp/Toasts.ts` มุมล่างขวา (diff inventory → "+1 🧪/+8 🧱"), stack ขึ้น, fade 3s, ยกขึ้นเหนือ question prompt (`setLifted`)
  - **ทดสอบ:** `p4-zombie-ai` (unit: base-default/roll/no-rerun/lost-target), `p4-midwave` (auto schedule). p3-*/m4-death/p1-feedback/p2-zombie-break ใช้ server env `VOXEL_TEST_NO_AUTO_Q=1`+`VOXEL_TEST_ALWAYS_CHASE=1` (deterministic). m4-smoke/p2-economy ปรับ accept ก่อน answer + autoplay จัดการ offer ทุก phase. ครบทั้งสองกลุ่มผ่าน. adversarial review: ไม่มี exploit/soft-lock
- M9 Pass 3 ที่ทำแล้ว (opt-in question accept flow + ghost exclusion):
  - **ghost bug fix:** `aliveAskOrder` (แทน `nextTarget`) คัดผีออกจาก rotation คำถามทีม (`!c.ghost && hp>0`); `handleAnswer` มี guard `c.ghost` กันผีตอบ. **ย้าย respawn จาก wave-clear → `enterBuild` (prep ถัดไป)** เพื่อให้ผีอยู่ยาวข้าม question phase (ถูกคัดออกจริง ตรงกับ "ผีได้แค่ bonus question") — death cost = เวฟที่เพิ่งเล่น. อัปเดต `m4-death` (respawn ที่ prep ถัดไป ไม่ใช่ wave→question)
  - **opt-in accept flow:** question phase มี 2 stage — `offer` (prompt รับ 10s `QUESTION_DECIDE_SEC`) → `answer`. `startQuestion` สร้าง `order` ของผู้เล่นเป็น (fair rotation) แล้ว `offerTo(idx)` ส่ง `questionOffer{qid,targetPlayerId,decideTime}`. accept (`acceptQuestion`) → เปิด `question` จริง (answerTime ตามเวฟ); decline/timeout (`declineQuestion`/`advanceOffer`) → คนถัดไป (fresh 10s); ครบ `QUESTION_MAX_DECLINES=3` → resolve unanswered (reduced). target หลุด = ข้ามทันที (ไม่นับ decline, ไม่รอ 10s); ไม่มีใครเป็น → ข้าม question เลย (advanceRound)
  - **incentive:** accept + ตอบถูก = `QUESTION_ACCEPT_BONUS=15` coins ส่วนตัว (บวกใน handleAnswer, โชว์ใน `questionResult.coinBonus` + reveal)
  - **keys:** F = accept (survival เท่านั้น; host ยังใช้ F บิน, host ไม่เคยถูก offer); touch = ปุ่ม Answer/Pass ใน overlay. `QuestionOverlay.showOffer` (target เห็น "🙋 Your turn! Press F" + ปุ่ม, คนอื่นเห็น "Waiting for X to accept… (Ns)")
  - **hardening (adversarial review):** pause guard เพิ่ม `answer`/`acceptQuestion`/`declineQuestion` — กัน client เดินเกมต่อ (เกิดผี/แจกเหรียญ/ขึ้นเวฟ) ตอน host pause. รีวิวยืนยัน: non-target accept/decline ไม่ได้, double-answer/coin-farm กันแล้ว, qid NaN/OOB ปลอดภัย, offerTo terminate, respawn ครบทุก in-game transition
  - **ทดสอบ:** `scripts/p3-{ghost-accept,decline,disconnect}.ts` ผ่านครบ (ghost ไม่ถูก offer + ตอบถูกปฏิเสธ + accept+bonus + pause กัน accept; decline cascade 3 คน→reduced; disconnect ข้ามใน 0.06s). m4-smoke/death + p1/p2 ทั้งหมดปรับให้รับ offer ก่อน answer แล้วผ่านครบ. overlay เช็คใน browser (offer/watcher/result+bonus DOM)
- M9 Pass 2 ที่ทำแล้ว (coins + shop + prep + block rules):
  - **coins:** `coinsForKill(wave)` (gameRules) ให้คนฆ่า (scale ตามเวฟ); `Client.coins` แยกจาก `inv` → คงไว้ตอนตาย (respawnGhosts รีเซ็ต inv แต่ไม่แตะ coins; startGame รีเซ็ต 0). ส่งใน `inventory{inv,coins}` (HUD) + `PlayerSnapshot.coins` (nametag 💰)
  - **prep phase:** เปลี่ยน build 20s → `PREP_PHASE_SEC=300` (phase id ยังเป็น `'build'` กันพังเทสต์เดิม). **vote skip เอกฉันท์:** `voteSkip{ready}` (survival เท่านั้น), `checkSkipVote` = ครบทุก connected survival player (host ไม่นับ) → `startWave`; รีเซ็ตทุก prep + ตอนมีคนเข้า (`resetSkipVotes` ใน enterBuild/join); snapshot มี `skipVotes/skipNeeded`; host force-skip = `host:skip` เดิม. คีย์ G (toggle), B เปิด shop
  - **shop (server-authoritative, ราคาใน gameRules):** `shop{action: ShopAction}`. **อาวุธ 3 แบบ** (sword/axe/spear × 3 tier) สูงสุด **2 slot** (`MAX_WEAPON_SLOTS`); buy/upgrade/sell(คืน `SELL_REFUND_FRACTION`)/drop(→ลังอาวุธ `Drops.spawnWeapon`, เพื่อนเก็บได้)/setActiveWeapon(สลับได้ตลอด, คีย์ X). **armor** (`ARMOR_TIERS` ลดดาเมจใน damagePlayer). **powerup 3 อย่าง:** speed (client `Controller.speedMultiplier`), maxhp (`maxHpFor`, server cap heal/respawn), magnet (`pickupRadiusFor`). **consumable:** potion/repairKit/barricade. ซื้อได้เฉพาะ prep, ไม่ใช่ host/ghost. UI `ui/mp/ShopScreen.ts`
  - **block rules:** `ServerWorld.placed` (Set) track บล็อกที่ผู้เล่นวาง; `tryBreak(...,placedOnly)` — survival ทุบได้เฉพาะบล็อกที่วางเอง (`c.role!=='host'`), host (creative) ทุบได้ทุกอย่าง
  - **anti-tower:** ZombieAI เพิ่ม vertical reach (`REACH_HEIGHT=1.5`) → ผู้เล่นบนเสา 2+ บล็อก = เอื้อมไม่ถึง (melee ไม่โดน). ซอมบี้ที่ติด (stuck) หรือเป้าอยู่บนเสา → ทุบบล็อกที่ผู้เล่นวาง (`findBreakBlock`, ใช้เวลา `ZOMBIE_BLOCK_BREAK_SEC`) ผ่าน callback `onBreakBlock`→`Room.zombieBreakBlock` (เช็ค `isPlaced` + `tryBreak placedOnly`, broadcast blockSet + event `blockBreak` → client particles+เสียง). **ไม่ทุบ terrain/ฐาน**
  - **ทดสอบ:** `scripts/p2-{economy,vote,zombie-break}.ts` ผ่านครบ (coins/kill+scale, buy/upgrade/sell/drop/2-slot/consumable/armor, placed-only break + host-break-terrain; vote unanimity+host-not-counted+join-reset; zombie ทุบบล็อกที่วาง). m4-smoke ปรับ (`swordLevel`→`weapons[]`). m4-* + p1 ยังผ่านครบ. shop UI เช็คใน browser (DOM/ราคา/refund ถูก)
- M9 Pass 1 ที่ทำแล้ว (rendering bug + combat feedback):
  - **god-ray darkening bug (root cause):** composite pass ใน `core/GodRays.ts` คัด scene จาก RT (three บังคับ non-XR RT = LinearSRGB → ไม่ encode) แล้ววาดลง canvas ด้วย custom ShaderMaterial ที่ **ไม่มี sRGB OETF** (ไม่มี `#include <colorspace_fragment>`) — ขณะที่วัสดุปกติทุกตัวที่วาดลง canvas โดน OETF (จาก `outputColorSpace=SRGB`, ไม่ถูก gate ด้วย `ColorManagement.enabled=false`). ผล: มองทางดวงอาทิตย์ (god rays ติด) = ทั้งจอ linear = มืด/อิ่มสีขึ้น, มองทางอื่น = วาดตรง = ซีดปกติ. **แก้:** เติม `#include <colorspace_fragment>` ปลาย composite shader (บวก glow ใน linear ก่อน encode = ถูกต้องกว่า)
  - **nametag:** `net/Nametag.ts` = THREE.Sprite + canvas texture (หันหากล้องเอง, depthTest off), ลอยเหนือหัว remote ทุกคน: ชื่อ + แถว `⚔️kills ✅qCorrect`. ผูกชีพกับ avatar ใน `RemotePlayers` (ผี/dead ไม่ถูก render → nametag หายเอง). stats มาจาก snapshot (เพิ่ม `kills`/`qCorrect` ใน `PlayerSnapshot`)
  - **host creative inventory:** `toggleInventory` guard เป็น `net && net.role!=='host'` (host เปิด E ได้, survival ใช้ item strip)
  - **player hit feedback:** server `damagePlayer(pid,dmg,fromX,fromZ)` คำนวณ knockback แล้ว broadcast event `playerHit{id,kx,kz,hp}` (client เจ้าตัวบวกเข้า `player.velocity` เอง = client owns movement); เจ้าตัวได้ vignette `#hit-vignette` + camera shake (`camShake` decay ใน main loop) + `audio.hurt()`; คนอื่นเห็น `Avatar.flashHit()` (tint แดง→base, เก็บ base color ครั้งเดียว). `ZOMBIE.knockbackToPlayer` ใน gameRules
  - **base hit feedback:** server `damageBase` broadcast event `baseHit` แบบ throttle (`BASE_ALERT_COOLDOWN_SEC`); client `#base-alert` banner + `BaseHPBar.flash()` + `audio.warn()`
  - **ทดสอบ:** `scripts/p1-feedback.ts` (playerHit knockback dir/mag + hp drop + snapshot stats + baseHit throttle) ผ่าน; m4-smoke/combat/death/host/reconnect ยังผ่านครบ. *god-ray ต้องเช็คตาบน desktop Fancy จริง (preview headless canvas เป็น 1×1)*
- M8 ที่ทำแล้ว (packaging "double-click & play"):
  - `npm run build:host` → `dist-host/` (server bundle `voxelcraft-host.cjs` จาก esbuild, `public/`=client, `questions.csv`, `start-game.bat`, `README.txt`); `npm run build:host:exe` สร้าง `VoxelCraft-Host.exe` ด้วย
  - **exe = Node SEA** (ไม่ใช่ pkg — pkg offline พยายาม compile node จาก source แล้วล้ม): ใช้ node binary ในเครื่อง (ไม่ดาวน์โหลด), `--experimental-sea-config` → blob → copy node → `postject` inject (devDep). client/questions วางข้างๆ exe (ไม่ฝัง) → รันแบบ unsigned (ok สำหรับห้องเรียน)
  - **launch:** print ROOM CODE + LAN URLs + กล่อง firewall, auto-open browser `?host=1` (`AUTO_OPEN`=exe หรือ `--open`; `VOXEL_NO_OPEN=1` ปิด). path resolution ไม่ใช้ `import.meta.url` (`findClientDir`: `<exeDir>/public`→`cwd/public`→`cwd/dist`; questions/stats ผ่าน cwd)
  - **teacher stats:** จบเกม server เขียน `voxelcraft-stats-<ts>.csv` ข้าง exe (ต่อผู้เล่น: ถาม/ถูก/accuracy/ฆ่าซอมบี้/ตาย), path ส่งใน `gameOver.statsFile` โชว์ที่ end screen. firewall note ที่ HostLanding ด้วย
  - **ทดสอบ:** exe จริง (node ฝังใน, ไม่ใช้ PATH node) เสิร์ฟ client + resolve public/+questions ข้างตัว + auto-open + ผ่าน 39 WS checks + เขียน CSV. `scripts/build-host.mjs` เป็น build tool (ไม่ใช่ runtime)
- M7 ที่ทำแล้ว (mobile 100%):
  - **touch controls** `ui/TouchControls.ts`: จอยซ้าย (อนาล็อก→`Input.moveX/moveY`), ลากขวา=มอง (`Input.addLook`), ปุ่มใหญ่ attack/place/jump(กด=`Space`)/pause ≥48px. multi-touch แยกตาม identifier + โซนเริ่มแตะ
  - `Input.touch` mode (ไม่มี pointer lock; `requestLock` no-op); main ใช้ `engaged = panel==='none' && coopModal==='none'` แทน `locked`; `Controller` บวก `moveX/moveY` เข้ากับ wish
  - **Wake Lock** `core/WakeLock.ts` (ขอตอนเล่น, re-acquire ตอนกลับมา foreground); **force Fast** บนมือถือ (`isMobile()` ใน `DeviceProfile` + `?touch=1` QA override, `applySettings` บังคับ `fancy=false`)
  - **visibilitychange**: `Engine.frame` ข้าม render เมื่อ `document.hidden` (clock เก็บ `last`→dt clamped ตอนกลับ ไม่ spike); resync จาก snapshot เอง
  - **rotate hint** `#rotate-hint` (mobile+portrait), quiz/ปุ่มทัช ≥48px, viewport-fit=cover ใน index.html
  - **ทดสอบ:** ไม่มี headless WS (mobile=client-only); ตรวจใน preview ด้วย `?touch=1` (preview emulate touch ไม่ได้) — joystick/ปุ่ม/rotate hint/force-Fast/visibility pause ผ่าน; desktop ไม่กระทบ
- M5/M6 ที่ทำแล้ว (death/ghost + host):
  - **ตาย→ผี (M5):** HP 0 → `c.ghost=true` (ไม่เกิดทันทีแล้ว). ผี = บินทะลุกำแพง (`player.noclip` ใน Controller), ทุบ/วาง/ใช้ไอเทม/เก็บลังไม่ได้ (guard `c.ghost`), ซอมบี้เมิน (hp 0 ไม่อยู่ใน targets), ซ่อนจาก snapshot คนอื่น (`RemotePlayers` ข้าม `p.dead`). ผีตอบ **bonus question** เดี่ยว (`offerGhostQuestions` ส่งเฉพาะตัว, cooldown `GHOST_QUESTION_COOLDOWN_SEC`) ถูก = ซ่อมฐาน `GHOST_BASE_REPAIR`. เกิดใหม่ตอน **จบเวฟ** (`respawnGhosts` ใน wave-clear + hostSkip) ด้วย `STARTING_LOADOUT` เท่านั้น (ตายมีต้นทุน). `question`/`questionResult` เพิ่ม flag `bonus`
  - **host immortal (M6):** guard ตรงๆ ใน `damagePlayer` (`c.role==='host'` → return) นอกเหนือจากซอมบี้ที่เมิน host อยู่แล้ว
  - **flight:** เฉพาะ host บินได้ใน co-op (F หรือดับเบิล space) + วางบล็อกอะไรก็ได้ไม่จำกัด (place handler แยก branch host=creative / player=barricade). survival บินไม่ได้ + **anti-fly server** (`enforceNoFly`: ลอยค้าง+สูงเกิน `FLY_MAX_RISE` นานเกิน `FLY_GRACE_SEC` → ดึงลง `correction`)
  - **sticky host (M6):** `join` ให้ host แก่คนแรกที่จองเท่านั้น (`hostId===null`); `?host=1` ทีหลังเป็น player; slot เปิดใหม่เมื่อ host ออก. `leave` เก็บ slot ทั้ง host+player ตอนเล่นอยู่ (reconnect คืน role เดิม). role โชว์ที่ `#coop-role` chip
  - **host control panel (M6):** `ui/mp/HostPanel.ts` (ปุ่ม H เปิด/ปิด, exit-lock เพื่อคลิก): pause/skip/end/kick/difficulty. `host:pause` สะท้อนใน `snapshot.paused` (ทุกคนเห็น overlay `#coop-paused`). NetClient มี `sendHost*` + `role` getter + `ghost`/`paused` fields + `onRoster` callback
  - **hardening จาก review (M5/M6):** (1) เริ่มเกมใหม่ (`startGame`) รีเซ็ต `ghost/ghostQ` ด้วย — ไม่งั้นแพ้ตอนเป็นผีแล้วเล่นใหม่จะค้างเป็นผี; (2) `host:kick` ลบ slot ถาวร + `kickedTokens` blocklist (เช็คใน `main.ts` ตอน connect) — กัน auto-reconnect แย่ง slot กลับ; (3) reconnect token ใช้ **sessionStorage** (ต่อแท็บ) ไม่ใช่ localStorage — กันหลายแท็บในเครื่องเดียวชนกัน token เดียว; (4) `isSupported` คืน false เมื่อ `fy>=ARENA_TOP` (เหนือกำแพง) — กัน anti-fly รั่วตอน teleport สูง; (5) `paused` บล็อก move/break/place/attack/useItem/pickupDrop ที่ server + client `active`/onPointerDown เช็ค `net.paused`; (6) ตัวจับเวลา bonus question นับเองใน `QuestionOverlay.tick()` (snapshot.phaseTimer=-1 ตอน wave); (7) เคลียร์ `qHideTimer` ตอนเปิดคำถามใหม่ กัน timeout เก่าซ่อน overlay ใหม่. *ค้างไว้ (low):* survival ลอยค้างได้ ≤`FLY_MAX_RISE` บล็อก (tolerance band กัน false-positive)
  - **ทดสอบเพิ่ม:** `scripts/m4-death.ts` (ตาย→ผี→bonus→เกิดใหม่ loadout เริ่มต้น + เล่นใหม่หลังแพ้ไม่ค้างผี), `scripts/m4-host.ts` (immortal/sticky/anti-fly เหนือกำแพง/creative-place/pause บล็อก intent/kick + blocklist)
- M4 ที่ทำแล้ว (เวฟ + คำถาม + airdrop + survival items):
  - **phase machine** ใน `Room`: lobby→`build`(`BUILD_PHASE_SEC`)→`wave`→`question`→วน (wave++) จนชนะ; baseHp=0 = แพ้, ครบ `MAX_WAVE` = ชนะ → `gameOver{victory}`; `host:start` ใช้ได้จาก lobby **และ ended** (เล่นใหม่); ห้องว่าง→`resetToLobby` (เคลียร์ทั้ง state + world edits)
  - **เวฟ**: `ZombieAI.beginWave(count,hp,speed)` จาก `waveConfig(wave,difficulty)` (trickle จนครบ count, cap maxAlive พร้อมกัน), `cleared` = spawn ครบ+ตายหมด → เข้า question. ความเร็ว/เลือดต่อตัวมาจากเวฟ (เก็บใน Zombie)
  - **คำถาม (teacher CSV)**: `server/Questions.ts` โหลด `questions.csv` จาก cwd (fallback `src/server/questions.sample.csv` — bundle มาให้) คอลัมน์ `question,a,b,c,d,correct(A-D/0-3),difficulty(easy/medium/hard)`; เลือกตาม level ของเวฟ (hardest→hard). เรียกผู้เล่นทีละคนแบบ **fair rotation** (`askQueue`, ไม่ซ้ำจนครบรอบ), เป้าหลุด→re-pick หลัง `QUESTION_DISCONNECT_SKIP_SEC`. ถูก = tier 2 ให้ทุกคน, ผิด/หมดเวลา = tier 1. **เฉพาะเป้าตอบได้** (`targetPlayerId`) คนอื่นดู
  - **airdrop**: `server/Drops.ts` spawn ลัง `cratesForTier(tier,players)` รอบฐาน (kind สุ่มจาก `DROP_WEIGHTS`); เดินทับ→client auto `pickupDrop` (throttle) → server ตรวจระยะ `PICKUP_RADIUS` → `grantItem` + ส่ง `inventory`
  - **ระบบไอเทม (survival ไม่ใช่ creative)**: `PlayerInventory{swordLevel,potions,repairKits,barricades}` server-authoritative, เริ่มที่ `STARTING_LOADOUT`. ดาบ=`swordStats(lvl)` (ดาเมจ/knockback ขึ้นตามเลเวล cap `SWORD_MAX_LEVEL`), Q=ยาฟื้น HP (`POTION_HEAL`), R=ซ่อมฐาน (`REPAIR_KIT_HP`), วาง(RMB)=กิน 1 barricade วาง `BARRICADE_BLOCK` (server บังคับชนิด). client ส่ง intent `useItem`/`place`/`answer`/`pickupDrop`
  - **client UI**: `ui/mp/{WaveBanner,InventoryHUD,QuestionOverlay,GameOverScreen}.ts` (+css ใน menu.css); `NetClient` มี `NetUI` callbacks (onQuestion/onQuestionResult/onGameOver/onInventory/onEvent) + `RemoteDrops` (ลังสี+beacon+pickup). `main.ts`: ซ่อน hotbar creative/ปิด E ตอน co-op, ปุ่ม Q/R, เป้าตอบคำถามด้วยเลข 1–4 (อยู่ใน pointer-lock ตลอด — ไม่มี re-lock dance)
  - **protocol เพิ่ม**: `ItemKind`/`PlayerInventory`/`GameOverStats`, client `useItem`, server `inventory`, snapshot `phaseTimer`, ปรับ `question`/`questionResult` (answerTime/targetName/correctChoice)
  - **⚠️ ordering gotcha:** server ต้องส่ง `inventory` + block replay **หลัง** `broadcastLobby` (lobby ที่ phase≠lobby เป็นตัว trigger ให้ client สร้าง `NetClient` ที่ subscribe ข้อความ) ไม่งั้นไอเทมเริ่มต้นมาถึงก่อน NetClient จะ subscribe → หาย
  - **reconnect (กัน wifi หลุดในห้องเรียน):** client มี token ถาวรใน localStorage (`net/Connection.ts` ใส่ `?token=` ใน URL). หลุดกลางเกม → `Room.leave` **เก็บ slot ผู้เล่นไว้** (`connected=false`) แทนลบ; ต่อใหม่ token เดิม → `reattach` คืน id/inv/hp/ตำแหน่งเดิม. prune ทิ้งหลัง `RECONNECT_GRACE_SEC` ถ้าไม่กลับมา; ห้องไม่มีใคร connected → `resetToLobby` (เคลียร์ slot+world). disconnected ถูกซ่อนจาก snapshot/lobby
  - **hardening จาก review:** ฐานกลาง (StoneBricks/Glowstone) ทุบไม่ได้ (`isProtectedArenaBlock` ใน arena.ts); `move` ตรวจ `Number.isFinite` (กัน NaN ป่วน targeting/ดาบ); quit จาก co-op → `location.reload()` (ไม่งั้น `net` ค้าง ทำ single-player พัง); ตอบควิซด้วยเลข 1–4 เท่านั้น (ตัด A–D กันชน WASD); ปุ่มเลือกใน QuestionOverlay label เป็น "1.–4." ให้ตรงกับปุ่มกด
  - **ทดสอบ (headless):** `scripts/m4-{smoke,combat,reconnect}.ts` ต่อ WS จริงผ่าน `host:skip` เร่ง phase. รัน server แล้ว `npx tsx scripts/m4-smoke.ts` (loop→ชนะ), `m4-combat` (วาง/ดาบ/แพ้), `m4-reconnect` (หลุด→ต่อใหม่ inv คงเดิม). (preview headless throttle rAF → HUD ต่อเฟรมไม่ขยับ แต่ overlay/inventory ที่ event-driven ทำงาน; การคลิก/คีย์ที่ inject เข้าหน้า :8888 cross-origin ไม่ถึง handler — อ่าน DOM ได้อย่างเดียว)
- M3 ที่ทำแล้ว (ซอมบี้ + คอมแบต + ฐาน):
  - `shared/physics.ts`: `moveAABB` รับ `BlockSource {getBlock}` (ไม่ใช่ World เต็ม) → server `ServerWorld` (มี `getBlock`) ใช้ได้
  - `shared/gameRules.ts`: `ZOMBIE_SIM` (speed/hp/aggro/attackRange/maxAlive/spawnInterval) + `SWORD` (M3 ใช้จริง)
  - server `ZombieAI.ts`: spawn ขอบสนาม (cap maxAlive, trickle), หาเป้า = ผู้เล่นใกล้สุดใน aggro (role player เท่านั้น — **host ถูกเมิน**) ไม่งั้นเล็งฐานกลาง, เดินด้วย `moveAABB` + auto-hop + knockback (kx/kz decay), melee ตามจังหวะ; `attack()` ตรวจระยะ+คืน hit/kill
  - `Room`: tick ที่ `SERVER_TICK_HZ` (sim) broadcast snapshot ทุก `SNAPSHOT_EVERY` tick; `attack` intent → ตรวจ cooldown (`SWORD.cooldownSec`, **spam ไม่ช่วย**) + range; player HP + ตาย→respawn ทันที + ส่ง `correction`; base HP ลดเมื่อซอมบี้ถึงฐาน; snapshot มี zombies[] + hp จริง
  - client: `net/RemoteZombies.ts` (โมเดลซอมบี้ box เขียว + interpolation + `pickTarget` สำหรับเล็ง), `NetClient` (zombies view, `findAttackTarget`/`sendAttack`, รับ snapshot hp ตัวเอง + `correction`→teleport), `ui/mp/BaseHPBar.ts` (แถบเลือดฐานบน + เลือดผู้เล่นล่าง), `main.ts` left-click: เล็งซอมบี้ในระยะ→`sendAttack` ไม่งั้น→ทุบบล็อก
- โครงสร้าง: `src/shared/` (pure TS, ใช้ทั้ง client+server), `src/client/` (โค้ดเกมเดิมทั้งหมด), `src/server/` (Node host)
  - ไฟล์เดิมที่ย้ายเข้า `shared/` (coords/physics/registry/Generator/Chunk/World) ทิ้ง **re-export shim** ไว้ที่เดิมใน client/ (`export * from '../../shared/x'`) → import เดิมไม่พัง
- **กฎเหล็ก:** `shared/` และ `server/` **ห้าม import Three.js / DOM** เด็ดขาด (physics ใช้ `Vec3 {x,y,z}` interface; THREE.Vector3 structurally compatible)
- **server-authoritative:** ทุก gameplay decision (ดาเมจ/รางวัล/ตาย/เวฟ/คำตอบ) ตัดสินที่ server แล้ว broadcast — client แค่แสดงผล + ส่ง intent
- ตัวเลขเกมเพลย์ทุกตัวอยู่ใน `shared/gameRules.ts` ที่เดียว (HP/ดาเมจ/knockback/wave scaling/tick rate) ห้าม hardcode กระจาย
- protocol อยู่ที่ `shared/protocol.ts` (discriminated union `{t}`), encode/decode JSON ที่เดียว
- การแก้บล็อกฝั่ง client ยังต้องวิ่งผ่าน funnel เดิม (`World.setBlock`→`markDirty`→`notifyEdit`) ห้ามทางลัด
- M1 ที่ทำแล้ว: `server/Room.ts` (ห้องเดียว/รหัส 4 หลัก/host=`?host=1` หรือ connection แรก/phase lobby→build),
  `client/net/Connection.ts` (WS + reconnect), `client/ui/mp/{JoinScreen,LobbyScreen,HostLanding,MultiplayerFlow}.ts`
  (HostLanding ใช้ `qrcode`), ปุ่ม Multiplayer ใน `MainMenu`, boot `?host=1`→HostLanding ใน `main.ts`
- M2 ที่ทำแล้ว (arena + เห็นตัวกัน):
  - `shared/arena.ts`: geometry สนามแบบ deterministic (`arenaBlockAt`/`arenaSpawn`/`ARENA` 128×128, กำแพง bedrock, ฐานกลาง+glowstone) — client+server สร้างตรงกันเป๊ะ
  - `Generator.setArena(true)` → `generateArenaColumn` (ใช้ arenaBlockAt), `ChunkManager`: `reset()`/`setArena(half)`/`ensureArenaLoaded()` (โหลดทั้งสนามตอนเข้า ไม่ stream), `Lighting.clear()`
  - server: `ServerWorld.ts` (edits map + validate break/place + `allEdits()` replay), `Room` snapshot loop 12Hz (`SNAPSHOT_HZ`) + move handler + `timeOfDay` + block sync
  - client: `net/RemotePlayers.ts` (Avatar ต่อผู้เล่น + interpolation ~100ms จาก snapshot, สกินจาก lobby roster), `net/NetClient.ts` (setup arena, ส่ง `move` 20Hz, apply `blockSet` ผ่าน funnel เดิม, chat, รับ timeOfDay)
  - `main.ts`: `let net`; ตอน host start → `startMultiplayer` (เคลียร์ม็อบ SP, ตั้ง net, เข้า playing). ในลูป/ทุบ-วาง/chat มี branch `if (net)` (ส่ง intent ไป server, ใช้ server time, ปิด entities/candle/save ฝั่ง SP)
  - **กฎ M2:** ทุบ/วางฝั่ง client = ส่ง `break`/`place` intent เท่านั้น (ไม่ apply เอง) → server echo `blockSet` → apply ผ่าน funnel เดิมให้ทุกคนตรงกัน. local player ใช้ Avatar เดิม, remote ใช้ Avatar คนละตัว
- รัน: `npm run server` (เสิร์ฟ `dist/` + WS ที่ :8888) หรือ `npm run dev:mp` (build แล้ว serve). อาจารย์เปิด `:8888/?host=1`
- build: `tsc --noEmit && tsc -p tsconfig.server.json && vite build` (server มี tsconfig แยก, `exclude src/server` ใน tsconfig หลัก)

## กฎการทำงาน
- ทำทีละเฟสตาม `PLAN.md` ห้ามข้ามเฟส
- หลังแก้โค้ดทุกครั้งต้องรัน `npm run build` ให้ผ่าน (ไม่มี TS error)
- คุณ (Claude) มองภาพที่เรนเดอร์ไม่เห็น เมื่อจบเฟสให้สรุป "เกณฑ์ผ่าน"
  ของเฟสนั้น แล้วบอกผู้ใช้ให้เปิด localhost เช็คด้วยตา
- ห้ามสร้าง mesh แยกต่อบล็อก — ใช้ face culling เท่านั้น (ดู `src/mesh/Mesher.ts`)
- meshing ต้องอยู่ใน Web Worker (`src/mesh/mesher.worker.ts`)

## โครงสร้าง
ดู section 3 ใน `PLAN.md` ห้ามวางไฟล์ผิดโฟลเดอร์

## Code style
- TypeScript strict mode, ไม่มี `any` ที่ไม่จำเป็น
- ฟังก์ชันแปลงพิกัด world/chunk/local อยู่ที่เดียว: `src/world/coords.ts` (อย่าเขียนซ้ำ)

## หมายเหตุการตัดสินใจที่ต่างจาก PLAN เล็กน้อย
- ใช้ Web Worker แบบ native (`new Worker(new URL(...))`) แทน Comlink
  → ลด dependency, ส่ง geometry กลับเป็น transferable ArrayBuffer ตามสเปก
- chunk เก็บแบบ 16×16×16 keyed `"cx,cy,cz"` แต่ generate ทีละ "คอลัมน์"
  (8 sub-chunks พร้อมกัน) เพื่อให้ภูเขา/ต้นไม้/น้ำ ต่อเนื่องข้ามขอบ chunk
- texture เป็น procedural atlas (วาดด้วย canvas) ไม่ต้องมีไฟล์ภาพภายนอก

## คำสั่ง
- `npm run dev`     → dev server (เปิด URL ที่ขึ้นมา)
- `npm run build`   → type-check + production build
- `npm run preview` → ดู production build
