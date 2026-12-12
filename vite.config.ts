import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ command }) => {
  const base = command === 'build' ? (process.env.VITE_BASE_PATH || './') : '/';

  return {
    base,
    worker: {
      format: 'es',
      plugins: () => [{ name: 'piper-worker-single-thread', transform(code, id) { if (id.includes('piper-tts-web')) return code.replace('ort.env.wasm.numThreads = navigator.hardwareConcurrency', 'ort.env.wasm.numThreads = 1'); } }],
    },
    plugins: [
      { name: 'piper-single-thread', transform(code, id) { if (id.includes('piper-tts-web') && code.includes('ort.env.wasm.numThreads = navigator.hardwareConcurrency')) return code.replace('ort.env.wasm.numThreads = navigator.hardwareConcurrency', 'ort.env.wasm.numThreads = 1'); } },
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        manifestFilename: 'manifest.webmanifest',
        includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'],
        manifest: {
          name: 'Meridian — Personal Command Center',
          short_name: 'Meridian',
          description: 'Central de comando pessoal local-first: agenda, lembretes, faculdade e atalhos essenciais.',
          lang: 'pt-BR',
          start_url: './',
          scope: './',
          display: 'standalone',
          orientation: 'any',
          theme_color: '#B3925D',
          background_color: '#FAFAFA',
          icons: [
            {
              src: 'icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'icon-maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
            {
              src: 'icon.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'any',
            },
          ],
        },
        workbox: {
          globIgnores: ['tts/**'],
          runtimeCaching: [{ urlPattern: /\/tts\//, handler: 'CacheFirst', options: { cacheName: 'meridian-tts-runtime-v1' } }],
          globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest}'],
          maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          navigateFallback: 'index.html',
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
  };
});
