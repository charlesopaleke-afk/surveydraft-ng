import { copyFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const projectRoot = dirname(fileURLToPath(import.meta.url));
const flatPwaAssets = ['service-worker.js', 'manifest.webmanifest', 'app-icon.svg'];

function copyFlatPwaAssets() {
  return {
    name: 'copy-flat-pwa-assets',
    apply: 'build',
    closeBundle() {
      for (const file of flatPwaAssets) {
        copyFileSync(resolve(projectRoot, file), resolve(projectRoot, 'dist', file));
      }
    }
  };
}

export default defineConfig({
  plugins: [react(), copyFlatPwaAssets()],
  base: './',
  build: {
    outDir: 'dist',
    assetsDir: '.',
    emptyOutDir: true
  }
});
