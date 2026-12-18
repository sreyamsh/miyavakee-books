// PWA settings for vite-plugin-pwa, kept in their own module so tests can read them.
// Used by vite.config.ts: VitePWA(pwaOptions).
//
// Why 'prompt' and not 'autoUpdate': autoUpdate reloads the page by itself as soon as a new
// service worker takes over. At a stall that would throw away the query being typed, and it can
// leave an open page asking for lazy chunks the new worker has already deleted. In 'prompt' mode
// the new version waits until the user taps Refresh in the update toast (src/components/UpdateToast).

import type { VitePWAOptions } from 'vite-plugin-pwa';

/** The catalog chunk is about 1 MB; everything precached must stay under this per-file limit. */
export const MAX_PRECACHE_FILE_BYTES = 6 * 1024 * 1024;

/** pathname + query of a navigation that may be answered with index.html (see workbox.navigateFallbackAllowlist) */
export const NAVIGATION_ALLOWLIST = /^\/(?:[^/.?]+\/?)?(?:index\.html)?(?:\?.*)?$/;

export const pwaOptions = {
  registerType: 'prompt',
  // the icons are in public/ and already match globPatterns
  includeManifestIcons: false,
  manifest: {
    id: 'miyavakee-book-fair-companion',
    name: 'Miyavakee Book Fair Companion',
    short_name: 'Book Fair',
    description: 'Check a book against your library and wishlist at the fair. Works offline.',
    lang: 'en',
    categories: ['books', 'education', 'productivity'],
    display: 'standalone',
    orientation: 'portrait-primary',
    theme_color: '#1E3A5F',
    background_color: '#FAF7F2',
    start_url: './',
    scope: './',
    icons: [
      { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
  workbox: {
    // js covers the lazy catalog chunk; woff2 covers every font subset; html/css/json/png/svg/ico the rest
    globPatterns: ['**/*.{js,css,html,json,woff2,png,svg,ico,webmanifest}'],
    navigateFallback: 'index.html',
    // Only the app's own address gets index.html: the start URL, one path segment (a project page
    // such as /repo/ or /repo) and index.html. A deeper URL has no './assets' to go with it and
    // would show a blank page, so it is left to the network / the browser's own error page.
    navigateFallbackAllowlist: [NAVIGATION_ALLOWLIST],
    // '/index.html?source=pwa' and '/?utm=x' are the same page: match the precache without the query
    ignoreURLParametersMatching: [/.*/],
    cleanupOutdatedCaches: true,
    // first install takes control of the open page at once, so it works offline without a reload;
    // later versions wait for the user's Refresh tap (the page sends SKIP_WAITING)
    clientsClaim: true,
    skipWaiting: false,
    maximumFileSizeToCacheInBytes: MAX_PRECACHE_FILE_BYTES,
  },
} satisfies Partial<VitePWAOptions>;
