import { defineConfig } from 'vite';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Build STAMP (timestamp + git short hash + dirty flag), computed once per vite run.
// Injected into the CLIENT via `define` (shown on the main menu) AND written to
// dist/build-info.json, which the SERVER reads at startup from the very folder it serves
// (see src/server/main.ts) — so the console stamp can never disagree with what clients
// load, and there is no generated source file to commit or to break a fresh checkout.
function buildStamp(): { version: string; commit: string; time: string; dirty: boolean } {
  const git = (args: string): string => {
    try {
      return execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] })
        .toString()
        .trim();
    } catch {
      return '';
    }
  };
  const commit = git('rev-parse --short HEAD') || 'nogit';
  const dirty = git('status --porcelain').length > 0;
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return { version: `${stamp} · ${commit}${dirty ? ' (dirty)' : ''}`, commit, time: d.toISOString(), dirty };
}
const BUILD = buildStamp();

// Game loop is driven by requestAnimationFrame (see core/Engine.ts), not a
// framework render cycle — so no UI plugin is needed here. Meshing runs in a
// Web Worker that Vite bundles natively via `new Worker(new URL(...))`.
export default defineConfig({
  define: {
    __BUILD_VERSION__: JSON.stringify(BUILD.version),
    __BUILD_TIME__: JSON.stringify(BUILD.time),
  },
  plugins: [
    {
      name: 'emit-build-info',
      // Write build-info.json beside index.html so the server (dev OR the packaged exe,
      // which serves a copy of dist/) can report the exact build it is serving.
      writeBundle(options) {
        const dir = options.dir ?? path.resolve('dist');
        fs.writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify(BUILD, null, 2));
      },
    },
  ],
  build: {
    target: 'esnext',
  },
  worker: {
    format: 'es',
  },
});
