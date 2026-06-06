import * as THREE from 'three';

const DAY_SKY = new THREE.Color(0x8fc7ff);
const NIGHT_SKY = new THREE.Color(0x05080f);
const SUNSET = new THREE.Color(0xff9b4a);
const DAY_TINT = new THREE.Color(0xffffff);
const NIGHT_TINT = new THREE.Color(0x2a3050);

export interface AtmoState {
  sky: THREE.Color;
  tint: THREE.Color;
  /** sun direction (where light comes FROM), y CLAMPED ≥0.25 so mobs aren't pitch-black */
  sunDir: THREE.Vector3;
  /** TRUE celestial sun direction (y goes negative at night) — for god rays / sky gating */
  sunDirReal: THREE.Vector3;
  sunIntensity: number;
  hemiIntensity: number;
  /** daylight factor 0..1 (used by the sky for star fade etc.) */
  light: number;
}

/**
 * Maps time-of-day (0..1, noon at 0.5) to a sky colour and a world brightness
 * tint multiplied into the block materials. (PLAN Phase 7)
 */
export class Atmosphere {
  private readonly sky = new THREE.Color();
  private readonly tint = new THREE.Color();
  private readonly sunDir = new THREE.Vector3();
  private readonly sunDirReal = new THREE.Vector3();

  sample(timeOfDay: number): AtmoState {
    const sunHeight = Math.sin((timeOfDay * 2 - 0.5) * Math.PI); // -1..1
    const light = THREE.MathUtils.clamp(sunHeight * 1.2 + 0.35, 0.05, 1);

    this.sky.copy(NIGHT_SKY).lerp(DAY_SKY, light);
    // warm the horizon around sunrise/sunset
    const sunset = THREE.MathUtils.clamp(1 - Math.abs(sunHeight) / 0.22, 0, 1) * 0.6;
    this.sky.lerp(SUNSET, sunset);

    this.tint.copy(NIGHT_TINT).lerp(DAY_TINT, light);

    // sun arcs across the sky; the light dir keeps some elevation so mobs aren't pitch
    // black, but the REAL dir dips below the horizon at night (god rays gate on it).
    const a = (timeOfDay - 0.25) * Math.PI * 2;
    this.sunDir.set(Math.cos(a) * 0.5, Math.max(0.25, sunHeight), Math.sin(a) * 0.5).normalize();
    this.sunDirReal.set(Math.cos(a) * 0.5, sunHeight, Math.sin(a) * 0.5).normalize();

    return {
      sky: this.sky,
      tint: this.tint,
      sunDir: this.sunDir,
      sunDirReal: this.sunDirReal,
      sunIntensity: 0.25 + light * 1.25,
      hemiIntensity: 0.35 + light * 0.65,
      light,
    };
  }
}
