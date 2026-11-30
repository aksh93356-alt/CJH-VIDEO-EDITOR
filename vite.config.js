import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// Vite builds the React interface (the "src" folder).
// Electron loads the result: from the dev server while developing,
// or from the "dist" folder in the installed app.
export default defineConfig({
  plugins: [react()],

  // Relative paths are required so the built app works when
  // Electron opens it from a file on disk (file://).
  base: './',

  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src')
    }
  },

  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true
  },

  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1500
  }
});
