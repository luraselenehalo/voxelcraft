import { defineConfig } from 'vite';

// Game loop is driven by requestAnimationFrame (see core/Engine.ts), not a
// framework render cycle — so no UI plugin is needed here. Meshing runs in a
// Web Worker that Vite bundles natively via `new Worker(new URL(...))`.
export default defineConfig({
  build: {
    target: 'esnext',
  },
  worker: {
    format: 'es',
  },
});
