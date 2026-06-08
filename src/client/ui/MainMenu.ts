import type { AtlasResult } from '../mesh/TextureAtlas';
import { Tile } from '../blocks/registry';

// Build stamp injected by Vite `define` (see vite.config.ts) — replaced with string
// literals at build time. Declared here (the only consumer) so there's no separate file.
declare const __BUILD_VERSION__: string;
declare const __BUILD_TIME__: string;

export interface MainMenuCallbacks {
  onPlay: () => void;
  onMultiplayer: () => void;
  onSkins: () => void;
  onSettings: () => void;
  onNewWorld: () => void;
}

/** Minecraft-style title screen shown before the world loads. */
export class MainMenu {
  private readonly root: HTMLDivElement;

  constructor(parent: HTMLElement, atlas: AtlasResult, cb: MainMenuCallbacks) {
    this.root = document.createElement('div');
    this.root.id = 'mainmenu';
    this.root.className = 'screen';

    // tiled-dirt background from the atlas, darkened
    const tile = document.createElement('canvas');
    tile.width = 16;
    tile.height = 16;
    const tctx = tile.getContext('2d')!;
    tctx.imageSmoothingEnabled = false;
    const sx = (Tile.Dirt % atlas.info.cols) * atlas.tilePx;
    const sy = Math.floor(Tile.Dirt / atlas.info.cols) * atlas.tilePx;
    tctx.drawImage(atlas.canvas, sx, sy, atlas.tilePx, atlas.tilePx, 0, 0, 16, 16);
    const url = tile.toDataURL();
    this.root.style.backgroundImage = `linear-gradient(rgba(8,12,18,0.62), rgba(8,12,18,0.72)), url(${url})`;
    this.root.style.backgroundSize = `auto, 64px 64px`;
    this.root.style.imageRendering = 'pixelated';

    const title = document.createElement('h1');
    title.className = 'menu-title';
    title.textContent = 'VoxelCraft';

    const sub = document.createElement('div');
    sub.className = 'menu-sub';
    sub.textContent = 'Creative Mode';

    const menu = document.createElement('div');
    menu.className = 'menu-buttons';

    const play = button('Singleplayer', cb.onPlay);
    const multi = button('Multiplayer', cb.onMultiplayer);
    const badge = document.createElement('span');
    badge.className = 'soon coop';
    badge.textContent = 'Co-op';
    multi.appendChild(badge);

    const row = document.createElement('div');
    row.className = 'menu-row';
    row.append(button('Skins', cb.onSkins), button('Settings', cb.onSettings));

    menu.append(play, multi, row, button('New World', cb.onNewWorld, 'danger'));

    const footer = document.createElement('div');
    footer.className = 'menu-footer';
    footer.textContent = 'WASD move · Mouse look · F fly · E inventory · Esc menu';

    // build stamp (bottom-right): which build is actually running — injected by vite.config.ts.
    // If this isn't the build you just made, you're on a stale copy (hard-refresh / rebuild the host).
    const build = document.createElement('div');
    build.className = 'menu-build';
    build.textContent = `build ${__BUILD_VERSION__}`;
    build.title = `Built ${__BUILD_TIME__}`;

    this.root.append(title, sub, menu, footer, build);
    parent.appendChild(this.root);
  }

  show(): void {
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}

function button(label: string, onClick: () => void, variant?: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'menu-btn' + (variant ? ` ${variant}` : '');
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}
