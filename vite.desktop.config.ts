import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

/**
 * Dedicated Vite build configuration for the standalone Electron Windows Desktop app.
 * Outputs to dist-desktop/ with relative asset paths (base: './') and excludes VitePWA
 * because Electron manages its own local files and SQLite offline storage natively.
 */
const stubPwaRegisterPlugin = {
  name: 'stub-pwa-register-desktop',
  resolveId(id: string) {
    if (id === 'virtual:pwa-register') return '\0virtual:pwa-register';
    return null;
  },
  load(id: string) {
    if (id === '\0virtual:pwa-register') {
      return 'export function registerSW() { return () => Promise.resolve(); }';
    }
    return null;
  },
};

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), stubPwaRegisterPlugin],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, '.'),
    },
  },
  build: {
    outDir: 'dist-desktop',
    emptyOutDir: true,
    sourcemap: false,
  },
});
