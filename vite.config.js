import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const projectRoot = dirname(fileURLToPath(import.meta.url));
const distDir = resolve(projectRoot, 'dist');
const flatPwaAssets = [
  'service-worker.js', 'manifest.webmanifest', 'app-icon.svg', 'app-icon-maskable.svg',
  'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png'
];

function copyFlatPwaAssets() {
  return {
    name: 'copy-flat-pwa-assets',
    apply: 'build',
    closeBundle() {
      const builtHtml = readFileSync(resolve(distDir, 'index.html'), 'utf8');
      const cacheVersion = createHash('sha256').update(builtHtml).digest('hex').slice(0, 12);

      for (const file of flatPwaAssets) {
        const destination = resolve(distDir, file);
        if (file === 'service-worker.js') {
          const source = readFileSync(resolve(projectRoot, file), 'utf8');
          const versionedWorker = source.replace(
            /const CACHE_NAME = 'surveydraft-ng-[^']+';/,
            "const CACHE_NAME = 'surveydraft-ng-" + cacheVersion + "';"
          );
          if (versionedWorker === source) {
            throw new Error('Could not find the service-worker cache name to version.');
          }
          writeFileSync(destination, versionedWorker);
        } else {
          copyFileSync(resolve(projectRoot, file), destination);
        }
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
