import * as THREE from 'three';
import { Clock } from './Clock';
import { GodRays } from './GodRays';

// Use baked vertex colours / textures exactly as authored (no sRGB surprises).
THREE.ColorManagement.enabled = false;

const SHADOW_EXTENT = 52; // half-size of the sun shadow ortho frustum (blocks)
const SUN_DIST = 140; // how far the shadow light sits from the player along the sun dir
const AUTO_MIN_RES = 0.5; // dynamic-resolution floor
const AUTO_INTERVAL = 0.5; // seconds between dynamic-resolution adjustments
const AUTO_FPS_LOW = 50; // below this (smoothed) → drop resolution
const AUTO_FPS_HIGH = 58; // above this with headroom → raise resolution
const SHADOW_MOVE_SQ = 0.5; // re-render the shadow map once the player moves this far (blocks²)

/**
 * Owns the renderer, scene, camera and the requestAnimationFrame loop.
 * Knows nothing about game logic — it just calls the update callback each frame.
 */
export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly clock = new Clock();

  // Terrain uses MeshBasicMaterial (baked light); the sun also shades entities
  // (mobs) via Lambert AND, in Fancy mode, casts a real shadow map sampled by the
  // terrain shader.
  readonly sun = new THREE.DirectionalLight(0xffffff, 1.4);
  readonly hemi = new THREE.HemisphereLight(0xffffff, 0x556070, 1.0);
  private sunShadowEnabled = false;
  // movement-based shadow refresh: only re-render the shadow map when it matters
  private readonly lastShadowCenter = new THREE.Vector3(Infinity, Infinity, Infinity);
  private readonly lastShadowDir = new THREE.Vector3();
  private shadowDirty = false;

  // screen-space sun shafts (Fancy only)
  private readonly godRays: GodRays;
  private readonly curSunDir = new THREE.Vector3(0, 1, 0);

  // separate overlay pass for the first-person hand so it never clips into blocks
  readonly viewmodelScene = new THREE.Scene();
  private readonly viewmodelCamera: THREE.PerspectiveCamera;
  private viewmodel: THREE.Object3D | null = null;

  private update: ((dt: number) => void) | null = null;
  private running = false;

  // dynamic resolution: renderScale is what's applied, autoMax is the user ceiling
  private renderScale = 1.0;
  private autoMax = 1.0;
  private autoRes = false;
  private fpsEma = 60;
  private autoTimer = 0;

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(this.renderScale);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 1200);
    this.camera.position.set(0, 80, 0);

    this.scene.background = new THREE.Color(0x8fc7ff);
    this.scene.fog = new THREE.Fog(0x8fc7ff, 60, 150);

    this.sun.position.set(0.5, 1, 0.3);
    this.scene.add(this.sun, this.hemi, this.sun.target);

    // sun shadow map (used only in Fancy mode). Orthographic frustum follows the
    // player, sized to a local area so cost is bounded regardless of render distance.
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    const sc = this.sun.shadow.camera;
    sc.near = 1;
    sc.far = 320;
    sc.left = -SHADOW_EXTENT;
    sc.right = SHADOW_EXTENT;
    sc.top = SHADOW_EXTENT;
    sc.bottom = -SHADOW_EXTENT;
    sc.updateProjectionMatrix();
    this.renderer.shadowMap.enabled = false;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.viewmodelCamera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.01, 10);
    const vmHemi = new THREE.HemisphereLight(0xffffff, 0x707070, 1.3);
    const vmDir = new THREE.DirectionalLight(0xffffff, 0.7);
    vmDir.position.set(0.4, 0.7, 1);
    this.viewmodelScene.add(vmHemi, vmDir);

    const dbs = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.godRays = new GodRays(dbs.x, dbs.y);

    window.addEventListener('resize', this.handleResize);
  }

  private syncGodRaySize(): void {
    const dbs = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.godRays.setSize(dbs.x, dbs.y);
  }

  /** Enable/disable screen-space sun shafts (Fancy vs Fast). */
  setGodRays(enabled: boolean): void {
    this.godRays.enabled = enabled;
  }

  /** Tune the god-ray look (strength / sky cutoff / brightness cap). */
  setGodRayParams(weight: number, threshold: number, maxAdd: number): void {
    this.godRays.setParams(weight, threshold, maxAdd);
  }

  /** Set (or clear) the first-person viewmodel object (e.g. the hand). */
  setViewmodel(obj: THREE.Object3D | null): void {
    if (this.viewmodel) this.viewmodelScene.remove(this.viewmodel);
    this.viewmodel = obj;
    if (obj) this.viewmodelScene.add(obj);
  }

  get domElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  setFov(fov: number): void {
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  /** Apply a pixel-ratio (only touches the framebuffer when it actually changes). */
  private applyScale(scale: number): void {
    const s = Math.max(0.5, Math.min(2, scale));
    if (s === this.renderScale) return;
    this.renderScale = s;
    this.renderer.setPixelRatio(s);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.syncGodRaySize();
  }

  /**
   * User resolution = the *ceiling*. With auto off it's applied directly; with
   * auto on, dynamic resolution scales between AUTO_MIN_RES and this ceiling.
   */
  setResolution(scale: number): void {
    this.autoMax = Math.max(0.5, Math.min(2, scale));
    this.applyScale(this.autoRes ? Math.min(this.renderScale, this.autoMax) : this.autoMax);
  }

  /** Toggle dynamic resolution (auto-performance). */
  setAutoResolution(enabled: boolean): void {
    this.autoRes = enabled;
    this.autoTimer = 0;
    if (!enabled) this.applyScale(this.autoMax); // snap back to the user's ceiling
  }

  /** Current applied pixel ratio (for the debug HUD). */
  getRenderScale(): number {
    return this.renderScale;
  }

  /**
   * Nudge the render resolution toward a target FPS. Cheap: adjusts at most once
   * per AUTO_INTERVAL and only reallocates the buffer on an actual step change.
   */
  tickAutoResolution(dt: number): void {
    if (!this.autoRes || dt <= 0) return;
    this.fpsEma += (1 / dt - this.fpsEma) * 0.1;
    this.autoTimer -= dt;
    if (this.autoTimer > 0) return;
    this.autoTimer = AUTO_INTERVAL;
    if (this.fpsEma < AUTO_FPS_LOW && this.renderScale > AUTO_MIN_RES) {
      this.applyScale(this.renderScale - 0.1);
    } else if (this.fpsEma > AUTO_FPS_HIGH && this.renderScale < this.autoMax) {
      this.applyScale(this.renderScale + 0.1);
    }
  }

  /** Enable/disable the sun shadow-map pass (Fancy vs Fast). */
  setSunShadows(enabled: boolean): void {
    this.sunShadowEnabled = enabled;
    this.sun.castShadow = enabled;
    this.renderer.shadowMap.enabled = enabled;
    // we drive shadow re-renders ourselves (on movement), not every frame
    this.renderer.shadowMap.autoUpdate = false;
    this.lastShadowCenter.set(Infinity, Infinity, Infinity); // force a refresh next updateSun
  }

  /**
   * Point the sun light from `sunDir`, centred on `center` (the player). The light
   * direction stays exactly `sunDir`, so mob (Lambert) shading is unchanged. The
   * shadow map is only re-rendered when the player or sun moved enough to matter —
   * so standing still costs nothing and walking refreshes a few times a second.
   */
  updateSun(sunDir: THREE.Vector3, center: THREE.Vector3, godRayDir: THREE.Vector3 = sunDir): void {
    // god rays use the REAL sun dir (dips below the horizon at night → they switch off),
    // while the shadow light keeps the clamped `sunDir` so mob/terrain lighting is unchanged.
    this.curSunDir.copy(godRayDir); // drives the god-ray screen position + horizon gate
    this.sun.position.set(center.x + sunDir.x * SUN_DIST, center.y + sunDir.y * SUN_DIST, center.z + sunDir.z * SUN_DIST);
    this.sun.target.position.copy(center);
    this.shadowDirty = false;
    if (!this.sunShadowEnabled) return;
    const moved = center.distanceToSquared(this.lastShadowCenter) > SHADOW_MOVE_SQ;
    const turned = sunDir.distanceToSquared(this.lastShadowDir) > 1e-5;
    if (!moved && !turned) return; // reuse the frozen shadow map + matrix
    this.sun.updateMatrixWorld();
    this.sun.target.updateMatrixWorld();
    this.sun.shadow.updateMatrices(this.sun);
    // three's WebGLShadowMap gates on the MANAGER's needsUpdate (not the light's);
    // with autoUpdate off we must set this or the shadow map never re-renders.
    this.renderer.shadowMap.needsUpdate = true;
    this.lastShadowCenter.copy(center);
    this.lastShadowDir.copy(sunDir);
    this.shadowDirty = true;
  }

  /** True on frames where the shadow map/matrix changed (feed the terrain uniform then). */
  get shadowUniformDirty(): boolean {
    return this.shadowDirty;
  }

  /** Shadow-map depth texture (null until the first shadow render). */
  get sunShadowMap(): THREE.Texture | null {
    return this.sun.shadow.map?.texture ?? null;
  }

  /** World→shadow-UV matrix matching the current shadow camera. */
  get sunShadowMatrix(): THREE.Matrix4 {
    return this.sun.shadow.matrix;
  }

  get sunShadowTexel(): number {
    return 1 / this.sun.shadow.mapSize.x;
  }

  setFog(near: number, far: number): void {
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = near;
      this.scene.fog.far = far;
    }
  }

  setSkyColor(color: THREE.Color): void {
    (this.scene.background as THREE.Color).copy(color);
    if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.copy(color);
  }

  start(update: (dt: number) => void): void {
    this.update = update;
    this.running = true;
    requestAnimationFrame(this.frame);
  }

  private frame = (): void => {
    if (!this.running) return;
    // pause rendering while the tab/app is hidden (most browsers already throttle
    // rAF to ~0; this also covers those that don't). The clock keeps its `last`, so
    // the first frame back has a clamped dt — no physics spike or net-spam burst.
    if (typeof document !== 'undefined' && document.hidden) {
      this.clock.tick(); // advance `last` so the resume dt is this frame, not the whole hidden span
      requestAnimationFrame(this.frame);
      return;
    }
    const dt = this.clock.tick();
    this.update?.(dt);
    // Fancy god rays render the scene themselves (to a target, then composite);
    // returns false (cheap fall-through) when disabled or the sun isn't visible.
    if (!this.godRays.render(this.renderer, this.scene, this.camera, this.curSunDir)) {
      this.renderer.render(this.scene, this.camera);
    }
    if (this.viewmodel) {
      this.renderer.autoClear = false;
      this.renderer.clearDepth();
      this.renderer.render(this.viewmodelScene, this.viewmodelCamera);
      this.renderer.autoClear = true;
    }
    requestAnimationFrame(this.frame);
  };

  private handleResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.viewmodelCamera.aspect = window.innerWidth / window.innerHeight;
    this.viewmodelCamera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.syncGodRaySize();
  };
}
