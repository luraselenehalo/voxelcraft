import * as THREE from 'three';

// Screen-space "god ray" / crepuscular light shafts (Fancy only). Renders the
// scene to a target, then a single full-screen pass radially blurs the bright
// (sky/sun) pixels toward the sun's screen position and adds them back as a warm,
// clamped glow — so shafts fan out from the sun through gaps in terrain WITHOUT
// washing the view out or tinting block colours. One extra full-screen pass;
// trivial on a real GPU, and gated off in Fast mode.

const SAMPLES = 30;

export class GodRays {
  enabled = false;

  private readonly rt: THREE.WebGLRenderTarget;
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly mat: THREE.ShaderMaterial;
  private readonly tmp = new THREE.Vector3();

  constructor(w: number, h: number) {
    this.rt = new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
      depthBuffer: true,
      stencilBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.rt.texture },
        uSun: { value: new THREE.Vector2(0.5, 0.5) },
        uIntensity: { value: 0 }, // 0..1 sun visibility (set per frame)
        uDecay: { value: 0.95 },
        uDensity: { value: 0.85 },
        uWeight: { value: 0.1 }, // overall shaft strength
        uThreshold: { value: 0.62 }, // luminance above which a pixel counts as "sky/sun light"
        uMaxAdd: { value: 0.3 }, // hard cap on added brightness → never washes the view out
        uColor: { value: new THREE.Color(1.0, 0.93, 0.74) }, // warm sunlight tint
      },
      vertexShader: `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader: `
        precision highp float;
        uniform sampler2D tScene;
        uniform vec2 uSun;
        uniform float uIntensity, uDecay, uDensity, uWeight, uThreshold, uMaxAdd;
        uniform vec3 uColor;
        varying vec2 vUv;
        void main() {
          // the scene was rendered to a render target in LINEAR space (three forces
          // LinearSRGB output for non-XR targets), so we accumulate / add light in
          // linear here, then sRGB-encode at the very end via <colorspace_fragment>
          // — the same OETF every normal material applies when drawing to the canvas.
          // WITHOUT that encode the composited frame is shown un-gamma-corrected
          // (noticeably darker + more saturated) whenever the god rays kick in.
          vec3 base = texture2D(tScene, vUv).rgb;
          vec3 col = base;
          if (uIntensity > 0.0) {
            vec2 delta = (vUv - uSun) * (uDensity / float(${SAMPLES}));
            vec2 uv = vUv;
            float illum = 1.0;
            float ray = 0.0;
            for (int i = 0; i < ${SAMPLES}; i++) {
              uv -= delta;
              vec3 s = texture2D(tScene, clamp(uv, 0.0, 1.0)).rgb;
              // accumulate a SCALAR amount of light (only bright sky/sun above threshold)
              ray += max(0.0, dot(s, vec3(0.299, 0.587, 0.114)) - uThreshold) * illum;
              illum *= uDecay;
            }
            // warm, clamped additive — keeps block colours intact and never blinds
            float add = min(ray * uWeight, uMaxAdd) * uIntensity;
            col = base + uColor * add;
          }
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  setSize(w: number, h: number): void {
    this.rt.setSize(Math.max(1, Math.floor(w)), Math.max(1, Math.floor(h)));
  }

  /** Tuning knobs. weight = overall strength, threshold = sky cutoff, maxAdd = brightness cap. */
  setParams(weight: number, threshold: number, maxAdd: number): void {
    this.mat.uniforms.uWeight.value = weight;
    this.mat.uniforms.uThreshold.value = threshold;
    this.mat.uniforms.uMaxAdd.value = maxAdd;
  }

  /**
   * Render `scene` to the screen with god rays added. Returns false (rendering
   * nothing) when the sun is behind the camera / below the horizon, so the caller
   * can do the normal cheap render instead.
   */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, sunDir: THREE.Vector3): boolean {
    if (!this.enabled) return false;

    this.tmp.copy(sunDir).multiplyScalar(600).add(camera.position).project(camera);
    if (this.tmp.z > 1) return false; // sun behind the camera

    const elev = THREE.MathUtils.clamp(sunDir.y * 3.0, 0, 1); // fade out near/below horizon
    if (elev <= 0) return false; // sun at/below the horizon (night) → god rays OFF entirely
    const onScreen = THREE.MathUtils.clamp(1.3 - Math.max(Math.abs(this.tmp.x), Math.abs(this.tmp.y)), 0, 1);
    const intensity = elev * (0.4 + 0.6 * onScreen);
    if (!(intensity > 0.01)) return false; // also rejects NaN (degenerate projection)

    this.mat.uniforms.uIntensity.value = intensity;
    (this.mat.uniforms.uSun.value as THREE.Vector2).set(this.tmp.x * 0.5 + 0.5, this.tmp.y * 0.5 + 0.5);

    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.rt);
    renderer.render(scene, camera);
    renderer.setRenderTarget(prev);
    renderer.render(this.scene, this.cam);
    return true;
  }

  dispose(): void {
    this.rt.dispose();
    this.mat.dispose();
  }
}
