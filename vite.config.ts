import { execSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const rootDir = dirname(fileURLToPath(import.meta.url));

function resolveBuildSha(): string {
  const envSha = process.env.MFC_BUILD_SHA?.trim();
  if (envSha) return envSha.slice(0, 12);
  try {
    const sha = execSync('git rev-parse --short HEAD', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return sha || 'local';
  } catch {
    return 'local';
  }
}

const buildSha = resolveBuildSha();
const buildTime = process.env.MFC_BUILD_TIME?.trim() || new Date().toISOString();

export default defineConfig({
  plugins: [react()],
  define: {
    __MFC_LAB_BUILD_SHA__: JSON.stringify(buildSha),
    __MFC_LAB_BUILD_TIME__: JSON.stringify(buildTime),
  },
  worker: {
    format: 'es',
  },
  build: {
    // Emit maps for private archival/triage without exposing sourceMappingURL in public JS bundles.
    sourcemap: 'hidden',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: {
        index: resolve(rootDir, 'index.html'),
        docs: resolve(rootDir, 'docs/index.html'),
      },
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (normalized.includes('vite/preload-helper')) {
            return 'vendor-react';
          }
          if (!normalized.includes('/node_modules/')) return undefined;
          if (
            normalized.includes('/node_modules/react/') ||
            normalized.includes('/node_modules/react-dom/') ||
            normalized.includes('/node_modules/scheduler/')
          ) {
            return 'vendor-react';
          }
          if (
            normalized.includes('/node_modules/@react-three/') ||
            normalized.includes('/node_modules/react-reconciler/') ||
            normalized.includes('/node_modules/zustand/') ||
            normalized.includes('/node_modules/its-fine/') ||
            normalized.includes('/node_modules/suspend-react/') ||
            normalized.includes('/node_modules/react-use-measure/') ||
            normalized.includes('/node_modules/tunnel-rat/') ||
            normalized.includes('/node_modules/use-sync-external-store/')
          ) {
            return 'vendor-r3f';
          }
          if (normalized.includes('/node_modules/three/examples/jsm/exporters/')) {
            return undefined;
          }
          if (
            normalized.includes('/node_modules/three/') ||
            normalized.includes('/node_modules/three-stdlib/') ||
            normalized.includes('/node_modules/three-mesh-bvh/') ||
            normalized.includes('/node_modules/@monogrid/gainmap-js/') ||
            normalized.includes('/node_modules/troika-') ||
            normalized.includes('/node_modules/maath/') ||
            normalized.includes('/node_modules/camera-controls/') ||
            normalized.includes('/node_modules/meshline/') ||
            normalized.includes('/node_modules/webgl-constants/')
          ) {
            return 'vendor-three';
          }
          return undefined;
        },
      },
    },
  },
});
