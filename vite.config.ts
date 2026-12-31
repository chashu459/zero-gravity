import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    chunkSizeWarningLimit: 900,
  },
  server: {
    proxy: {
      // Multiplayer WebSocket (run `npm run server` alongside `npm run dev`).
      '/ws': {
        target: 'ws://localhost:8787',
        ws: true,
      },
    },
  },
});
