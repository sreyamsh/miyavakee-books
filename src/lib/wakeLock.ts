// 'Keep screen on at the fair': the Screen Wake Lock API behind a small external store.
// Feature-detected (the control is hidden where unsupported), off by default, remembered in
// localStorage, and re-acquired whenever the page becomes visible again (the browser releases
// the lock whenever the page is hidden).
//
//   const { supported, enabled, active, error, set } = useKeepAwake();

import { useSyncExternalStore } from 'react';

export const KEEP_AWAKE_KEY = 'bookfair.keepAwake';

export interface KeepAwakeState {
  /** this browser has the Screen Wake Lock API */
  supported: boolean;
  /** the user switched it on */
  enabled: boolean;
  /** a lock is held right now */
  active: boolean;
  /** why the phone refused (battery saver, ...); null when fine */
  error: string | null;
}

interface SentinelLike {
  release: () => Promise<void>;
  addEventListener: (type: 'release', listener: () => void) => void;
}

type Listener = () => void;

function detectSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  const wl = (navigator as Navigator & { wakeLock?: { request?: unknown } }).wakeLock;
  return !!wl && typeof wl.request === 'function';
}

function readPreference(): boolean {
  try {
    return localStorage.getItem(KEEP_AWAKE_KEY) === '1';
  } catch {
    return false;
  }
}

function writePreference(on: boolean): void {
  try {
    if (on) localStorage.setItem(KEEP_AWAKE_KEY, '1');
    else localStorage.removeItem(KEEP_AWAKE_KEY);
  } catch {
    /* private mode: the switch still works for this session */
  }
}

let state: KeepAwakeState = { supported: detectSupported(), enabled: readPreference(), active: false, error: null };
const listeners = new Set<Listener>();
let sentinel: SentinelLike | null = null;
let acquiring = false;
let watching = false;

function patch(next: Partial<KeepAwakeState>): void {
  const merged = { ...state, ...next };
  if ((Object.keys(merged) as Array<keyof KeepAwakeState>).every((k) => merged[k] === state[k])) return;
  state = merged;
  listeners.forEach((l) => l());
}

async function acquire(): Promise<void> {
  if (!state.enabled || sentinel || acquiring || !detectSupported()) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  acquiring = true;
  try {
    const lock = (await (navigator as Navigator & { wakeLock: { request: (t: 'screen') => Promise<SentinelLike> } }).wakeLock.request(
      'screen',
    )) as SentinelLike;
    if (!state.enabled) {
      // switched off while the phone was deciding
      await lock.release().catch(() => undefined);
      return;
    }
    sentinel = lock;
    lock.addEventListener('release', () => {
      if (sentinel === lock) {
        sentinel = null;
        patch({ active: false });
      }
    });
    patch({ active: true, error: null });
  } catch {
    patch({ active: false, error: 'Your phone would not keep the screen on. Battery saver can block this.' });
  } finally {
    acquiring = false;
  }
}

async function release(): Promise<void> {
  const lock = sentinel;
  sentinel = null;
  patch({ active: false });
  if (lock) await lock.release().catch(() => undefined);
}

function watchVisibility(): void {
  if (watching || typeof document === 'undefined') return;
  watching = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void acquire();
  });
}

/** Switch it on or off. Remembered across visits. */
export async function setKeepAwake(on: boolean): Promise<void> {
  writePreference(on);
  patch({ enabled: on, error: null, supported: detectSupported() });
  watchVisibility();
  if (on) await acquire();
  else await release();
}

/** At startup: if the user left it on last time, take the lock again. */
export function restoreKeepAwake(): void {
  patch({ supported: detectSupported(), enabled: readPreference() });
  if (state.enabled && state.supported) {
    watchVisibility();
    void acquire();
  }
}

export function getKeepAwakeState(): KeepAwakeState {
  const supported = detectSupported();
  if (supported !== state.supported) patch({ supported });
  return state;
}

export function subscribeKeepAwake(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useKeepAwake(): KeepAwakeState & { set: (on: boolean) => Promise<void> } {
  const s = useSyncExternalStore(subscribeKeepAwake, getKeepAwakeState, getKeepAwakeState);
  return { ...s, set: setKeepAwake };
}
