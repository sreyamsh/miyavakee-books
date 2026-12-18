import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { pwaOptions } from './config/pwa.ts';

// base './' so the build works from any sub-path (GitHub Pages project sites).
// Manifest and Workbox settings live in config/pwa.ts.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), VitePWA(pwaOptions)],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    // The catalog sweeps run thousands of searches; shared 2-core CI runners are several times slower
    // than a laptop and tripped the 5 s default.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
