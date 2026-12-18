// @ts-ignore node built-in; @types/node is not installed in this project
import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_PRECACHE_FILE_BYTES, NAVIGATION_ALLOWLIST, pwaOptions } from '../config/pwa';

// Runs from the project root (npm test). Checks the manifest, the icon files and index.html
// that the installed app and the offline cache depend on.

const root: string = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
const publicFile = (name: string) => `${root}/public/${name}`;
const readBytes = (path: string): Uint8Array => readFileSync(path);
const readText = (path: string): string => readFileSync(path, 'utf8');

/** width and height from a PNG's IHDR chunk (bytes 16..23, big-endian) after checking the signature. */
function pngSize(path: string): { width: number; height: number } {
  const b = readBytes(path);
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  signature.forEach((byte, i) => expect(b[i], `${path} byte ${i}`).toBe(byte));
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

describe('web app manifest', () => {
  const m = pwaOptions.manifest;

  it('names the app and starts it full screen in portrait', () => {
    expect(m.name).toBe('Miyavakee Book Fair Companion');
    expect(m.short_name).toBe('Book Fair');
    expect(m.display).toBe('standalone');
    expect(m.orientation).toBe('portrait-primary');
  });

  it('uses the palette for the splash screen and toolbar', () => {
    expect(m.theme_color).toBe('#1E3A5F');
    expect(m.background_color).toBe('#FAF7F2');
  });

  it('works from any sub-path (GitHub Pages) with a stable id', () => {
    expect(m.start_url).toBe('./');
    expect(m.scope).toBe('./');
    expect(m.id).toMatch(/^[a-z0-9-]+$/);
    expect(m.categories.length).toBeGreaterThan(0);
  });

  it('declares 192 and 512 icons for any, and a 512 maskable icon', () => {
    const icon = (size: string, purpose: string) => m.icons.find((i) => i.sizes === size && i.purpose === purpose);
    expect(icon('192x192', 'any')).toBeDefined();
    expect(icon('512x512', 'any')).toBeDefined();
    expect(icon('512x512', 'maskable')).toBeDefined();
    for (const i of m.icons) expect(i.type).toBe('image/png');
  });

  it('every declared icon exists and has exactly the declared pixel size', () => {
    for (const i of m.icons) {
      expect(existsSync(publicFile(i.src)), i.src).toBe(true);
      const [w, h] = i.sizes.split('x').map(Number);
      expect(pngSize(publicFile(i.src)), i.src).toEqual({ width: w, height: h });
    }
  });
});

describe('icons', () => {
  it('apple-touch-icon is 180x180 and opaque (iOS draws its own corners)', () => {
    expect(pngSize(publicFile('apple-touch-icon.png'))).toEqual({ width: 180, height: 180 });
    const colorType = readBytes(publicFile('apple-touch-icon.png'))[25]; // IHDR colour type: 2 = RGB, 6 = RGBA
    expect(colorType).toBe(2);
  });

  it('the maskable icon is full bleed: stored as RGB, so it has no transparent corners', () => {
    expect(pngSize(publicFile('icon-maskable-512.png'))).toEqual({ width: 512, height: 512 });
    expect(readBytes(publicFile('icon-maskable-512.png'))[25]).toBe(2);
    // the rounded 'any' icons do use transparency
    expect(readBytes(publicFile('icon-512.png'))[25]).toBe(6);
  });

  it('favicon.ico holds 16, 32 and 48 pixel images', () => {
    const b = readBytes(publicFile('favicon.ico'));
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    expect(view.getUint16(0, true)).toBe(0); // reserved
    expect(view.getUint16(2, true)).toBe(1); // type: icon
    const count = view.getUint16(4, true);
    const sizes = Array.from({ length: count }, (_, i) => b[6 + i * 16] || 256).sort((a, c) => a - c);
    expect(sizes).toEqual([16, 32, 48]);
  });

  it('favicon.svg is a real svg drawn in the palette', () => {
    const svg = readText(publicFile('favicon.svg'));
    expect(svg).toMatch(/^<svg[^>]+viewBox="0 0 64 64"/);
    expect(svg).toContain('#1e3a5f');
    expect(svg).toContain('#faf7f2');
  });
});

describe('index.html', () => {
  const html = readText(`${root}/index.html`);

  it('links the icons and sets the mobile web-app meta tags', () => {
    expect(html).toMatch(/rel="icon"[^>]+favicon\.svg/);
    expect(html).toMatch(/rel="icon"[^>]+favicon\.ico/);
    expect(html).toMatch(/rel="apple-touch-icon"[^>]+apple-touch-icon\.png/);
    expect(html).toMatch(/name="apple-mobile-web-app-capable" content="yes"/);
    expect(html).toMatch(/name="apple-mobile-web-app-title" content="Book Fair"/);
  });

  it('uses the manifest theme colour and fills the notch (viewport-fit=cover)', () => {
    expect(html).toContain(`<meta name="theme-color" content="${pwaOptions.manifest.theme_color}"`);
    expect(html).toContain('viewport-fit=cover');
    expect(html).not.toMatch(/user-scalable=no|maximum-scale/); // pinch zoom stays available
  });
});

describe('service worker precache', () => {
  const w = pwaOptions.workbox;
  const pattern = w.globPatterns.join(',');

  it('caches code, styles, pages, data, fonts and images so the app opens with no signal', () => {
    for (const ext of ['js', 'css', 'html', 'json', 'woff2', 'png', 'svg', 'ico']) expect(pattern, ext).toContain(ext);
  });

  it('serves index.html for any navigation and cleans up old caches', () => {
    expect(w.navigateFallback).toBe('index.html');
    expect(w.cleanupOutdatedCaches).toBe(true);
  });

  it('answers only the app\'s own addresses with index.html (a deep URL must not become a blank page)', () => {
    expect(w.navigateFallbackAllowlist).toEqual([NAVIGATION_ALLOWLIST]);
    for (const ok of ['/', '/repo', '/repo/', '/repo/index.html', '/index.html', '/repo/?source=pwa', '/index.html?utm=x']) {
      expect(NAVIGATION_ALLOWLIST.test(ok), ok).toBe(true);
    }
    for (const bad of ['/some/deep/path', '/repo/foo/', '/repo/foo/index.html', '/a/b', '/repo/assets/x.js']) {
      expect(NAVIGATION_ALLOWLIST.test(bad), bad).toBe(false);
    }
    // '/index.html?source=pwa' and '/?utm=x' hit the precached page
    expect(w.ignoreURLParametersMatching.some((re) => re.test('source'))).toBe(true);
  });

  it('lets a new version wait for the Refresh tap instead of reloading mid-search', () => {
    expect(pwaOptions.registerType).toBe('prompt');
    expect(w.skipWaiting).toBe(false);
    expect(w.clientsClaim).toBe(true);
  });

  it('allows files as big as the catalog chunk (the seed json is its source)', () => {
    const catalog = statSync(`${root}/src/data/catalog.json`).size;
    expect(w.maximumFileSizeToCacheInBytes).toBe(MAX_PRECACHE_FILE_BYTES);
    expect(catalog).toBeLessThan(MAX_PRECACHE_FILE_BYTES);
  });
});
