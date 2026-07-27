import { Block } from '../blocks/registry';

export type GameMode = 'creative' | 'survival';

export interface Settings {
  /** creative = instant break, infinite blocks, flight. survival = the mining loop. */
  gamemode: GameMode;
  renderDistance: number;
  fov: number;
  /** look-speed multiplier of the default (0.2..3) */
  mouseSensitivity: number;
  /** master volume 0..1 */
  volume: number;
  /** render resolution scale (pixel ratio); lower = faster on weak GPUs */
  resolution: number;
  /** Fancy = smooth lighting + sun shadows + full sliders; Fast = capped + flat */
  fancy: boolean;
  /** dynamic resolution: auto-scale pixel ratio to hold a smooth frame rate */
  autoPerformance: boolean;
  dayLengthSeconds: number;
  invertY: boolean;
  skinId: string;
  /** slim (Alex, 3px arms) vs classic (Steve, 4px arms) body model */
  slim: boolean;
  /** uploaded 64×64 skin as a data-URL (used when skinId === 'custom') */
  customSkin?: string;
  /** 9 block ids for the hotbar slots */
  hotbar: number[];
}

export const DEFAULT_HOTBAR: number[] = [
  Block.Grass,
  Block.Dirt,
  Block.Stone,
  Block.Cobblestone,
  Block.Planks,
  Block.Log,
  Block.Leaves,
  Block.Sand,
  Block.Glass,
];

export const DEFAULT_SETTINGS: Settings = {
  gamemode: 'creative', // existing worlds are creative; survival is opt-in
  renderDistance: 6,
  fov: 72,
  mouseSensitivity: 1,
  volume: 0.6,
  resolution: 1.0,
  fancy: true,
  autoPerformance: true,
  dayLengthSeconds: 180,
  invertY: false,
  skinId: 'classic',
  slim: false,
  hotbar: [...DEFAULT_HOTBAR],
};

function clamp(v: number, lo: number, hi: number): number {
  if (typeof v !== 'number' || Number.isNaN(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

/** Merge stored (possibly partial/old) settings onto the defaults, validated. */
export function mergeSettings(partial: Partial<Settings> | null | undefined): Settings {
  const s: Settings = { ...DEFAULT_SETTINGS, ...(partial ?? {}) };
  if (!Array.isArray(s.hotbar) || s.hotbar.length !== 9) s.hotbar = [...DEFAULT_HOTBAR];
  s.renderDistance = clamp(Math.round(s.renderDistance), 2, 16);
  s.fov = clamp(s.fov, 50, 110);
  s.mouseSensitivity = clamp(s.mouseSensitivity, 0.2, 3);
  s.volume = clamp(s.volume, 0, 1);
  s.resolution = clamp(s.resolution, 0.5, 2);
  s.dayLengthSeconds = clamp(s.dayLengthSeconds, 30, 1200);
  // anything not coerced here survives from IndexedDB verbatim, so a garbage stored value
  // would leak straight into gameplay checks
  s.gamemode = s.gamemode === 'survival' ? 'survival' : 'creative';
  s.fancy = s.fancy !== false;
  s.autoPerformance = s.autoPerformance !== false;
  s.invertY = !!s.invertY;
  s.slim = !!s.slim;
  if (typeof s.skinId !== 'string') s.skinId = DEFAULT_SETTINGS.skinId;
  if (typeof s.customSkin !== 'string') delete s.customSkin;
  return s;
}
