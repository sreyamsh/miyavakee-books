// Service-worker registration plus a tiny external store, so any component (UpdateToast,
// OfflineBadge, InstallPrompt) can react to PWA events without touching main.tsx.
//
//   main.tsx          registerPwa()
//   UpdateToast       const { needRefresh, updateNow } = usePwaStatus()
//   OfflineBadge      const { online, offlineReady } = usePwaStatus()
//   InstallPrompt     const { canInstall, installed } = usePwaStatus();  promptInstall()
//
// The install event (beforeinstallprompt) can fire long before the Backup tab is opened, so its
// listener is attached when this module loads, not when a component mounts.

import { useSyncExternalStore } from 'react';
import { restoreKeepAwake } from './wakeLock';

export interface PwaStatus {
  /** a new version is downloaded and waiting */
  needRefresh: boolean;
  /** everything is cached: the app now opens with no network */
  offlineReady: boolean;
  /** navigator.onLine */
  online: boolean;
  /** the browser offered an install prompt (Chrome / Edge / Android); call promptInstall() */
  canInstall: boolean;
  /** already running as an installed app (standalone window or the iOS home-screen icon) */
  installed: boolean;
}

export type InstallOutcome = 'accepted' | 'dismissed' | 'unavailable';

/** The non-standard Chromium install event. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

type Listener = () => void;

/** True when the page runs as an installed app rather than in a browser tab. */
export function isStandalone(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return true;
  const modes = ['standalone', 'fullscreen', 'minimal-ui', 'window-controls-overlay'];
  return modes.some((m) => window.matchMedia?.(`(display-mode: ${m})`)?.matches === true);
}

/** iPhone / iPad / iPod (iPadOS 13+ reports itself as a Mac with a touch screen). */
export function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent ?? '';
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  return !/Android/i.test(ua) && navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1;
}

let status: PwaStatus = {
  needRefresh: false,
  offlineReady: false,
  online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  canInstall: false,
  installed: isStandalone(),
};
const listeners = new Set<Listener>();
let updater: ((reloadPage?: boolean) => Promise<void>) | null = null;
let installEvent: BeforeInstallPromptEvent | null = null;
let listening = false;

function set(patch: Partial<PwaStatus>): void {
  const next = { ...status, ...patch };
  const changed = (Object.keys(next) as Array<keyof PwaStatus>).some((k) => next[k] !== status[k]);
  if (!changed) return;
  status = next;
  listeners.forEach((l) => l());
}

function listen(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('online', () => set({ online: true }));
  window.addEventListener('offline', () => set({ online: false }));
  window.addEventListener('beforeinstallprompt', (e) => {
    // keep the event so the Backup tab can offer a proper 'Install app' button
    e.preventDefault();
    installEvent = e as BeforeInstallPromptEvent;
    set({ canInstall: true });
  });
  window.addEventListener('appinstalled', () => {
    installEvent = null;
    set({ canInstall: false, installed: true });
  });
}

listen();

export function getPwaStatus(): PwaStatus {
  return status;
}

export function subscribePwa(listener: Listener): () => void {
  listen();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Look for a new version when the app comes back to the front (at most every 15 minutes). */
function checkForUpdatesOnResume(registration: ServiceWorkerRegistration): void {
  const MIN_GAP_MS = 15 * 60 * 1000;
  let last = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || navigator.onLine === false) return;
    if (Date.now() - last < MIN_GAP_MS) return;
    last = Date.now();
    registration.update().catch(() => undefined);
  });
}

/**
 * Registers the service worker (a no-op where unsupported, e.g. tests). Optional callbacks fire
 * in addition to the status store. Never throws: the app must run without a service worker.
 */
export async function registerPwa(onNeedRefresh?: () => void, onOfflineReady?: () => void): Promise<void> {
  listen();
  // a setting the user switched on earlier (screen stays awake); needs no service worker
  restoreKeepAwake();
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const { registerSW } = await import('virtual:pwa-register');
    updater = registerSW({
      immediate: true,
      onNeedRefresh() {
        set({ needRefresh: true });
        onNeedRefresh?.();
      },
      onOfflineReady() {
        set({ offlineReady: true });
        onOfflineReady?.();
      },
      onRegisteredSW(_url, registration) {
        if (registration) checkForUpdatesOnResume(registration);
      },
    });
    // an active worker means its precache finished: later visits are ready offline too
    void navigator.serviceWorker.ready.then(() => set({ offlineReady: true }), () => undefined);
  } catch (e) {
    console.warn('Service worker not registered:', e);
  }
}

/** Activates the waiting service worker and reloads into the new version. */
export async function updateNow(): Promise<void> {
  if (updater) await updater(true);
}

export function dismissNeedRefresh(): void {
  set({ needRefresh: false });
}

export function dismissOfflineReady(): void {
  set({ offlineReady: false });
}

/**
 * Shows the browser's own install dialog (Chrome / Edge / Android). The event works once;
 * 'unavailable' means the browser has not offered installing (or the app already is).
 */
export async function promptInstall(): Promise<InstallOutcome> {
  const event = installEvent;
  if (!event) return 'unavailable';
  installEvent = null;
  set({ canInstall: false });
  try {
    await event.prompt();
    const choice = await event.userChoice;
    return choice.outcome;
  } catch {
    return 'unavailable';
  }
}

/** React hook over the PWA status store. */
export function usePwaStatus(): PwaStatus & {
  updateNow: () => Promise<void>;
  dismissNeedRefresh: () => void;
  dismissOfflineReady: () => void;
} {
  const s = useSyncExternalStore(subscribePwa, getPwaStatus, getPwaStatus);
  return { ...s, updateNow, dismissNeedRefresh, dismissOfflineReady };
}
