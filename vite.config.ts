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
  },
});
