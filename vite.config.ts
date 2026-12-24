import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(() => {
  const disableHmr = process.env.DISABLE_HMR === 'true';

  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: !disableHmr,
      allowedHosts: [
        'vietnam-life-online-production.up.railway.app',
        '.up.railway.app',
        'localhost',
        '127.0.0.1',
      ],
      // On local Windows/macOS/Linux dev, exclude large binary 3D assets from chokidar
      // to prevent EBUSY file-locking errors on .fbx/.glb uploads and save CPU/RAM.
      watch: disableHmr
        ? null
        : {
            ignored: [
              '**/public/assets/mixamo/**',
              '**/public/assets/city/**',
              '**/public/assets/models/**',
              '**/public/assets/textures/**',
              '**/public/assets/hdri/**',
              '**/backups/**',
              '**/*.fbx',
              '**/*.glb',
              '**/*.gltf',
              '**/*.bin',
              '**/*.hdr',
              '**/*.tmp',
            ],
            awaitWriteFinish: {
              stabilityThreshold: 250,
              pollInterval: 100,
            },
          },
    },
  };
});
