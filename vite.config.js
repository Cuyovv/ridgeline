import { defineConfig } from 'vite';
import { writeFileSync } from 'node:fs';

// One id per build: baked into the client and written to dist/build.json for
// the server, so pages left open on an older build can be told to refresh.
// Render provides the commit being deployed; locally it's the build time.
const BUILD = (process.env.RENDER_GIT_COMMIT || '').slice(0, 12) || Date.now().toString(36);

export default defineConfig({
  root: 'client',
  publicDir: 'public',
  define: { __BUILD__: JSON.stringify(BUILD) },
  build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
  server: {
    port: 5173,
    proxy: { '/ws': { target: 'ws://localhost:8080', ws: true } },
  },
  plugins: [
    {
      name: 'build-id',
      apply: 'build',
      closeBundle() {
        writeFileSync(new URL('./dist/build.json', import.meta.url), JSON.stringify({ build: BUILD }));
      },
    },
  ],
});
