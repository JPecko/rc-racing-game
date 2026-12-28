import { defineConfig } from 'vite';

// base relativo para funcionar no GitHub Pages (https://<user>.github.io/rc-racing-game/)
export default defineConfig({
  base: './',
  build: { chunkSizeWarningLimit: 1000 },
});
