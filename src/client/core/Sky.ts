import * as THREE from 'three';

const RADIUS = 420; // celestial sphere radius (< camera far 1200)
const CLOUD_Y = 116;
const STAR_COUNT = 900;

function discTexture(inner: string, outer: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, inner);
  g.addColorStop(0.7, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function cloudTexture(): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, S, S);
  // deterministic-ish puffs kept away from edges for near-seamless tiling
  let seed = 1337;
  const rnd = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < 26; i++) {
    const x = 30 + rnd() * (S - 60);
    const y = 30 + rnd() * (S - 60);
    const r = 14 + rnd() * 30;
    const g = ctx.createRadialGradient(x, y, 1, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.9)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.needsUpdate = true;
  return tex;
}

/** Sun, moon, stars (follow the camera, infinitely far) + a drifting cloud layer. */
export class Sky {
  private readonly group = new THREE.Group(); // sun/moon/stars, recentred on camera
  private readonly sun: THREE.Sprite;
  private readonly moon: THREE.Sprite;
  private readonly stars: THREE.Points;
  private readonly clouds: THREE.Mesh;
  private readonly sunMat: THREE.SpriteMaterial;
  private readonly moonMat: THREE.SpriteMaterial;
  private readonly starMat: THREE.PointsMaterial;
  private readonly cloudMat: THREE.MeshBasicMaterial;
  private readonly cloudTex: THREE.CanvasTexture;
  /** Fast mode: hide the cloud layer + stars for a flatter, cheaper sky. */
  private simple = false;

  constructor(scene: THREE.Scene) {
    this.sunMat = new THREE.SpriteMaterial({
      map: discTexture('rgba(255,247,214,1)', 'rgba(255,210,120,0)'),
      fog: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.AdditiveBlending,
    });
    this.sun = new THREE.Sprite(this.sunMat);
    this.sun.scale.set(70, 70, 1);

    this.moonMat = new THREE.SpriteMaterial({
      map: discTexture('rgba(228,234,246,1)', 'rgba(200,210,230,0)'),
      fog: false,
      depthWrite: false,
      transparent: true,
    });
    this.moon = new THREE.Sprite(this.moonMat);
    this.moon.scale.set(48, 48, 1);

    // stars on a sphere
    const positions = new Float32Array(STAR_COUNT * 3);
    let seed = 9001;
    const rnd = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let i = 0; i < STAR_COUNT; i++) {
      const u = rnd() * 2 - 1;
      const theta = rnd() * Math.PI * 2;
      const r = Math.sqrt(1 - u * u);
      positions[i * 3] = Math.cos(theta) * r * RADIUS * 0.95;
      positions[i * 3 + 1] = Math.abs(u) * RADIUS * 0.95; // upper hemisphere
      positions[i * 3 + 2] = Math.sin(theta) * r * RADIUS * 0.95;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.starMat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 2.6,
      sizeAttenuation: false,
      fog: false,
      transparent: true,
      depthWrite: false,
    });
    this.stars = new THREE.Points(starGeo, this.starMat);

    this.group.add(this.sun, this.moon, this.stars);
    scene.add(this.group);

    // cloud layer
    this.cloudTex = cloudTexture();
    this.cloudMat = new THREE.MeshBasicMaterial({
      map: this.cloudTex,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
    });
    this.clouds = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), this.cloudMat);
    this.clouds.rotation.x = -Math.PI / 2;
    this.clouds.renderOrder = -1;
    scene.add(this.clouds);
  }

  /** Toggle the flat/cheap sky (Fast graphics): no clouds, no stars. */
  setSimple(simple: boolean): void {
    this.simple = simple;
    this.clouds.visible = !simple;
  }

  update(dt: number, timeOfDay: number, cameraPos: THREE.Vector3, daylight: number): void {
    this.group.position.copy(cameraPos);

    // sun arc: sunrise at t=0.25, overhead at 0.5, sunset at 0.75
    const a = (timeOfDay - 0.25) * Math.PI * 2;
    const sx = Math.cos(a);
    const sy = Math.sin(a);
    this.sun.position.set(sx * RADIUS, sy * RADIUS, 0.15 * RADIUS);
    this.moon.position.set(-sx * RADIUS, -sy * RADIUS, -0.15 * RADIUS);

    // fade each body below the horizon
    this.sunMat.opacity = THREE.MathUtils.clamp(sy * 4 + 0.2, 0, 1);
    this.moonMat.opacity = THREE.MathUtils.clamp(-sy * 4 + 0.2, 0, 1) * 0.9;

    // stars fade in at night and slowly wheel overhead (skipped in simple mode)
    this.starMat.opacity = THREE.MathUtils.clamp(1 - daylight * 1.6, 0, 1);
    this.stars.visible = !this.simple && this.starMat.opacity > 0.02;
    this.stars.rotation.z = a;

    if (this.simple) return; // flat sky: no cloud drift / overdraw

    // clouds follow horizontally, drift, dim at night
    this.clouds.position.set(cameraPos.x, CLOUD_Y, cameraPos.z);
    this.cloudTex.offset.x = (this.cloudTex.offset.x + dt * 0.004) % 1;
    this.cloudMat.opacity = 0.35 + daylight * 0.45;
  }
}
