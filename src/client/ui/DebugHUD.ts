import type { Player } from '../player/Player';
import type { RayHit } from '../player/Raycaster';

export interface DebugInfo {
  dt: number;
  player: Player;
  chunkCount: number;
  meshCount: number;
  renderDistance: number;
  /** current applied render resolution scale (pixel ratio) */
  resScale: number;
  hit: RayHit | null;
  timeOfDay: number; // 0..1
  selectedName: string;
  /** baked light at the player's feet — survival only (spawn safety readout) */
  light?: string;
}

/** Top-left overlay: FPS, position, chunk counts, looking-at block. (PLAN Phase 0/7) */
export class DebugHUD {
  private readonly root: HTMLDivElement;
  private fps = 60;
  private visible = true;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'debug';
    parent.appendChild(this.root);
  }

  toggle(): void {
    this.setVisible(!this.visible);
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.root.style.display = v ? 'block' : 'none';
  }

  private clockString(t: number): string {
    const minutes = Math.floor(t * 24 * 60);
    const hh = Math.floor(minutes / 60) % 24;
    const mm = minutes % 60;
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }

  update(info: DebugInfo): void {
    if (!this.visible) return;
    if (info.dt > 0) this.fps += ((1 / info.dt) - this.fps) * 0.1;

    const p = info.player;
    const look = info.hit ? `${info.hit.x}, ${info.hit.y}, ${info.hit.z}` : '—';

    this.root.textContent =
      `VoxelCraft  ${this.fps.toFixed(0)} FPS\n` +
      `xyz  ${p.position.x.toFixed(1)} ${p.position.y.toFixed(1)} ${p.position.z.toFixed(1)}\n` +
      `chunk  ${Math.floor(p.position.x / 16)}, ${Math.floor(p.position.z / 16)}\n` +
      `loaded chunks  ${info.chunkCount}   meshes  ${info.meshCount}\n` +
      `render dist  ${info.renderDistance}   ( [ / ] )   res  ${Math.round(info.resScale * 100)}%\n` +
      `looking at  ${look}\n` +
      `time  ${this.clockString(info.timeOfDay)}\n` +
      `mode  ${p.flying ? 'fly' : 'walk'}   ( F )\n` +
      `holding  ${info.selectedName}` +
      (info.light ? `
light  ${info.light}` : '');
  }
}
