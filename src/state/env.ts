import type { CatalogRecord, CatalogSeed } from '../types';

/** Everything a reducer needs besides the persisted state. Injected so tests control time and ids. */
export interface Env {
  seed: CatalogSeed;
  seedById: Map<string, CatalogRecord>;
  now: () => number;
  newId: () => string;
}

export function defaultNewId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  // very old WebViews: good enough for a local-only id
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`;
}
