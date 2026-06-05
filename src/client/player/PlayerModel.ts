import * as THREE from 'three';
import { getSkin } from './Skins';

function box(w: number, h: number, d: number, color: number): THREE.Mesh {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
}

// ---- Minecraft-style 64×64 skin texturing ----

/** Build a NearestFilter texture from an uploaded skin data-URL (flipY=false → v measured from the top, matching MC pixel coords). */
export function skinTextureFromDataURL(dataURL: string): THREE.Texture {
  const img = new Image();
  const tex = new THREE.Texture(img);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  img.onload = () => {
    tex.needsUpdate = true;
  };
  img.src = dataURL;
  return tex;
}

const TEX = 64;
function setFace(uv: THREE.BufferAttribute, face: number, px: number, py: number, w: number, h: number): void {
  const u0 = px / TEX;
  const u1 = (px + w) / TEX;
  const v0 = py / TEX;
  const v1 = (py + h) / TEX;
  const b = face * 4;
  uv.setXY(b + 0, u0, v0);
  uv.setXY(b + 1, u1, v0);
  uv.setXY(b + 2, u0, v1);
  uv.setXY(b + 3, u1, v1);
}

/**
 * A box UV-unwrapped the Minecraft way. (u,v) is the unwrap's top-left pixel;
 * pw/ph/pd are the box's pixel dimensions. Box faces: 0+X 1-X 2+Y 3-Y 4+Z 5-Z.
 */
function texturedBox(
  w: number,
  h: number,
  d: number,
  u: number,
  v: number,
  pw: number,
  ph: number,
  pd: number,
  mat: THREE.Material,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  setFace(uv, 2, u + pd, v, pw, pd); // top  +Y
  setFace(uv, 3, u + pd + pw, v, pw, pd); // bottom -Y
  setFace(uv, 0, u, v + pd, pd, ph); // right +X
  setFace(uv, 4, u + pd, v + pd, pw, ph); // front +Z
  setFace(uv, 1, u + pd + pw, v + pd, pd, ph); // left -X
  setFace(uv, 5, u + pd + pw + pd, v + pd, pw, ph); // back -Z
  uv.needsUpdate = true;
  return new THREE.Mesh(geo, mat);
}

const OVERLAY_EXPAND = 0.045; // ~0.7px larger box for the 2nd skin layer (snug to base)

function makeSkinMaterials(tex: THREE.Texture): { base: THREE.MeshLambertMaterial; overlay: THREE.MeshLambertMaterial } {
  return {
    base: new THREE.MeshLambertMaterial({ map: tex }),
    // overlay (hat/jacket/sleeves/pants): cutout so transparent pixels vanish.
    // FrontSide (not DoubleSide) so we don't see the inner back-faces through gaps.
    // polygonOffset pulls it slightly toward the camera so the base/overlay layers
    // never z-fight (the "fast flicker while walking" with textured skins).
    overlay: new THREE.MeshLambertMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.5,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    }),
  };
}

type SkinMats = { base: THREE.MeshLambertMaterial; overlay: THREE.MeshLambertMaterial };

/** Head as a turnable group (base + hat overlay), centred at the group origin. */
function addHeadGroup(
  g: THREE.Group,
  mats: SkinMats,
  s: number,
  bu: number,
  bv: number,
  ou: number,
  ov: number,
): THREE.Group {
  const grp = new THREE.Group();
  grp.add(texturedBox(s, s, s, bu, bv, 8, 8, 8, mats.base));
  const e = OVERLAY_EXPAND;
  grp.add(texturedBox(s + e, s + e, s + e, ou, ov, 8, 8, 8, mats.overlay));
  g.add(grp);
  return grp;
}

/**
 * Add a body part: a base box + a slightly larger overlay box (2nd skin layer).
 * baseUV/overlayUV are the unwrap top-left pixels; pw/ph/pd the pixel dims.
 */

function addPart(
  g: THREE.Group,
  mats: SkinMats,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  bu: number,
  bv: number,
  ou: number,
  ov: number,
  pw: number,
  ph: number,
  pd: number,
): THREE.Mesh {
  const base = texturedBox(w, h, d, bu, bv, pw, ph, pd, mats.base);
  base.position.set(x, y, z);
  g.add(base);
  const e = OVERLAY_EXPAND;
  const over = texturedBox(w + e, h + e, d + e, ou, ov, pw, ph, pd, mats.overlay);
  over.position.set(x, y, z);
  g.add(over);
  return base;
}

/** A swingable limb: a pivot at the shoulder/hip with the box hanging below it. */
function addLimb(
  g: THREE.Group,
  mats: SkinMats,
  w: number,
  h: number,
  d: number,
  px: number,
  py: number,
  pz: number,
  bu: number,
  bv: number,
  ou: number,
  ov: number,
  pw: number,
  ph: number,
  pd: number,
): THREE.Group {
  const pivot = new THREE.Group();
  pivot.position.set(px, py, pz);
  const base = texturedBox(w, h, d, bu, bv, pw, ph, pd, mats.base);
  base.position.y = -h / 2;
  pivot.add(base);
  const e = OVERLAY_EXPAND;
  const over = texturedBox(w + e, h + e, d + e, ou, ov, pw, ph, pd, mats.overlay);
  over.position.y = -h / 2;
  pivot.add(over);
  g.add(pivot);
  return pivot;
}

/**
 * Textured player from an uploaded 64×64 skin, with both layers (base + overlay).
 * `slim` → Alex-style 3px arms vs Classic 4px arms. Feet at y=0, facing +Z.
 */
export function buildTexturedPlayerModel(tex: THREE.Texture, slim = false): THREE.Group {
  const mats = makeSkinMaterials(tex);
  const g = new THREE.Group();
  const apx = slim ? 3 : 4;
  const aw = apx / 16;
  const ax = 0.25 + aw / 2;

  const head = addHeadGroup(g, mats, 0.5, 0, 0, 32, 0); // head + hat (turnable)
  head.position.set(0, 1.75, 0);
  addPart(g, mats, 0.5, 0.75, 0.25, 0, 1.125, 0, 16, 16, 16, 32, 8, 12, 4); // body + jacket
  // arms pivot at the shoulder (y=1.5), legs at the hip (y=0.75)
  const rArm = addLimb(g, mats, aw, 0.75, 0.25, ax, 1.5, 0, 40, 16, 40, 32, apx, 12, 4);
  const lArm = addLimb(g, mats, aw, 0.75, 0.25, -ax, 1.5, 0, 32, 48, 48, 48, apx, 12, 4);
  const rLeg = addLimb(g, mats, 0.25, 0.75, 0.25, 0.125, 0.75, 0, 0, 16, 0, 32, 4, 12, 4);
  const lLeg = addLimb(g, mats, 0.25, 0.75, 0.25, -0.125, 0.75, 0, 16, 48, 0, 48, 4, 12, 4);
  g.userData.limbs = [rArm, lArm, rLeg, lLeg];
  g.userData.head = head;

  return g;
}

/**
 * Right arm for the first-person hand (shoulder at origin, +Y). Single layer
 * (no sleeve overlay) on purpose: a base+overlay pair this close to the camera
 * z-fights and flickers while walking, and you barely see the sleeve on your own
 * arm anyway. Uses the SLEEVE texture region if it's opaque, else the base arm.
 */
export function buildTexturedArm(tex: THREE.Texture, slim = false): THREE.Group {
  // depthTest off → first-person arm can never z-fight / flicker (standard FPS viewmodel trick)
  const mat = new THREE.MeshLambertMaterial({ map: tex, depthTest: false, depthWrite: false });
  const g = new THREE.Group();
  const apx = slim ? 3 : 4;
  const w = slim ? 0.24 : 0.3;
  const arm = texturedBox(w, 0.95, 0.3, 40, 16, apx, 12, 4, mat);
  arm.position.set(0, 0.475, 0);
  arm.renderOrder = 1;
  g.add(arm);
  return g;
}

/**
 * Blocky humanoid built from the preset's palette. Feet at y=0, facing +Z.
 * Used for the menu preview (and conceptually for multiplayer avatars later).
 */
export function buildPlayerModel(skinId: string, slim = false): THREE.Group {
  const s = getSkin(skinId);
  const g = new THREE.Group();

  const legH = 0.72;
  const bodyH = 0.72;
  const headS = 0.5;
  const shoulderY = legH + bodyH;
  const armW = slim ? 0.16 : 0.2;
  const armX = 0.25 + armW / 2;

  // legs (pivot at hip)
  const legs: THREE.Group[] = [];
  for (const x of [0.12, -0.12]) {
    const pivot = new THREE.Group();
    pivot.position.set(x, legH, 0);
    const legPart = box(0.22, legH, 0.22, s.pants);
    legPart.position.y = -legH / 2;
    pivot.add(legPart);
    const shoe = box(0.24, 0.12, 0.24, s.shoes);
    shoe.position.y = -legH + 0.06;
    pivot.add(shoe);
    g.add(pivot);
    legs.push(pivot);
  }

  const body = box(0.5, bodyH, 0.26, s.shirt);
  body.position.set(0, legH + bodyH / 2, 0);
  g.add(body);

  // arms (pivot at shoulder)
  const arms: THREE.Group[] = [];
  for (const x of [armX, -armX]) {
    const pivot = new THREE.Group();
    pivot.position.set(x, shoulderY, 0);
    const arm = box(armW, bodyH, 0.2, s.shirt);
    arm.position.y = -bodyH / 2;
    pivot.add(arm);
    const hand = box(armW, 0.16, 0.2, s.skin);
    hand.position.y = -bodyH + 0.08;
    pivot.add(hand);
    g.add(pivot);
    arms.push(pivot);
  }

  // head group (turns with look) — head box + hair + eyes, centred at origin
  const headGroup = new THREE.Group();
  headGroup.position.set(0, legH + bodyH + headS / 2, 0);
  headGroup.add(box(headS, headS, headS, s.skin));
  const hair = box(headS + 0.04, 0.16, headS + 0.04, s.hair);
  hair.position.y = headS / 2 - 0.02;
  headGroup.add(hair);
  for (const x of [-0.12, 0.12]) {
    const eye = box(0.07, 0.07, 0.02, 0x2a2a33);
    eye.position.set(x, 0.04, headS / 2 + 0.005);
    headGroup.add(eye);
  }
  g.add(headGroup);

  // limbs order matches textured model: [rArm, lArm, rLeg, lLeg]
  g.userData.limbs = [arms[0], arms[1], legs[0], legs[1]];
  g.userData.head = headGroup;

  return g;
}

/**
 * Right arm + fist for the first-person viewmodel. The shoulder sits at the
 * group origin and the arm extends along +Y (fist at the far end), so a parent
 * "swing pivot" can rotate it about the shoulder for the punch animation.
 */
export function buildFirstPersonArm(skinId: string): THREE.Group {
  const s = getSkin(skinId);
  const g = new THREE.Group();
  const arm = box(0.3, 0.78, 0.3, s.shirt);
  arm.position.set(0, 0.39, 0);
  g.add(arm);
  const fist = box(0.3, 0.22, 0.3, s.skin);
  fist.position.set(0, 0.86, 0);
  g.add(fist);
  // depthTest off → can never z-fight / flicker against the world or each other
  for (const m of [arm, fist]) {
    const mat = m.material as THREE.MeshLambertMaterial;
    mat.depthTest = false;
    mat.depthWrite = false;
    m.renderOrder = 1;
  }
  return g;
}
