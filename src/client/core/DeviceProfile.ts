/**
 * Picks a sensible starting graphics preset for the current device, used only on
 * the very first launch (afterwards the player's saved settings win). Heuristic:
 * CPU cores + device memory + GPU renderer string + mobile UA.
 */
export interface QualityPreset {
  fancy: boolean;
  renderDistance: number;
  resolution: number;
  /** human-readable tier, for logging/debug */
  tier: 'low' | 'medium' | 'high' | 'ultra';
}

/**
 * True on phones/tablets — a coarse (touch) primary pointer, or a mobile UA.
 * Drives on-screen touch controls + forcing the Fast graphics preset.
 */
export function isMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  // QA override: ?touch=1 forces the touch UI on any device (test mobile controls on desktop)
  if (typeof location !== 'undefined' && /[?&]touch=1\b/.test(location.search)) return true;
  const ua = (navigator.userAgent ?? '').toLowerCase();
  if (/android|iphone|ipad|ipod|mobile|silk|kindle/.test(ua)) return true;
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const touch = (navigator.maxTouchPoints ?? 0) > 0 || 'ontouchstart' in window;
  // iPadOS reports a desktop UA but is touch-only with many touch points
  return coarse && touch;
}

function gpuRenderer(): string {
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl') || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return '';
    return String(gl.getParameter((ext as { UNMASKED_RENDERER_WEBGL: number }).UNMASKED_RENDERER_WEBGL) ?? '');
  } catch {
    return '';
  }
}

export function detectQuality(): QualityPreset {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const cores = nav?.hardwareConcurrency || 4;
  const mem = (nav as { deviceMemory?: number } | undefined)?.deviceMemory ?? 4;
  const gpu = gpuRenderer().toLowerCase();
  const ua = (nav?.userAgent ?? '').toLowerCase();

  const software = /swiftshader|llvmpipe|software|basic render|microsoft basic/.test(gpu);
  const mobile = /android|iphone|ipad|ipod|mobile/.test(ua);
  const strongGpu = /rtx|radeon rx|geforce (gtx|rtx)|arc a|apple m\d|quadro/.test(gpu);
  const weakGpu = !strongGpu && /intel|hd graphics|uhd graphics|iris|mali|adreno|powervr|videocore|apple a\d/.test(gpu);

  if (software || cores <= 2 || mem <= 2) {
    return { fancy: false, renderDistance: 4, resolution: 0.7, tier: 'low' };
  }
  if (mobile || cores <= 4 || mem <= 4 || weakGpu) {
    return { fancy: false, renderDistance: 6, resolution: 0.85, tier: 'medium' };
  }
  if (cores <= 8 && !strongGpu) {
    return { fancy: true, renderDistance: 8, resolution: 1.0, tier: 'high' };
  }
  return { fancy: true, renderDistance: 10, resolution: 1.0, tier: 'ultra' };
}
