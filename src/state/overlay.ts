// Pure helpers that turn (seed + overlay + purchases) into the effective catalog.
// Nothing in here touches React, IndexedDB or the clock.

import {
  emptyOverlay,
  OVERLAY_KEYS,
  type OverlayDoc,
  type StoreChange,
  type StoreSnapshot,
} from '../lib/db';
import { toRecord } from '../lib/sync/books';
import { viewBooks } from '../lib/sync/engine';
import type { SheetBook, SyncConfig, SyncDoc } from '../lib/sync/types';
import type { CatalogRecord, CatalogSeed, FairPurchase, Source } from '../types';

/** Everything that is persisted, plus the fair_addition records derived from unlisted purchases. */
export interface PersistedState {
  /** newest first */
  fair: FairPurchase[];
  overlay: OverlayDoc;
  /** one 'fair:<purchase id>' record per unlisted purchase; identity-stable while unchanged */
  additions: CatalogRecord[];
  /** Google Sheet sync document; while it exists the owned library comes from it, not the overlay */
  sync: SyncDoc | null;
  /** script address and passphrase; null when never connected or disconnected */
  config: SyncConfig | null;
}

export function emptyState(): PersistedState {
  return { fair: [], overlay: emptyOverlay(), additions: [], sync: null, config: null };
}

export const EMPTY_RECORDS: CatalogRecord[] = [];

// ---------- purchases ----------

export function compareFair(a: FairPurchase, b: FairPurchase): number {
  return b.boughtAt - a.boughtAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function sortFair(list: FairPurchase[]): FairPurchase[] {
  return [...list].sort(compareFair);
}

export function additionFromPurchase(p: FairPurchase): CatalogRecord {
  return {
    id: `fair:${p.id}`,
    source: 'fair_addition',
    title: p.title,
    author: p.author,
    illustrator: '',
    publisher: p.publisher,
    language: p.language,
    bookFormat: '',
    genre: '',
    ageGroups: [],
    copyCount: 1,
    note: '',
    origin: 'fair',
    dupCount: 1,
    srNos: [],
    ownedMatches: [],
  };
}

function sameAddition(a: CatalogRecord, b: CatalogRecord): boolean {
  return (
    a.id === b.id &&
    a.title === b.title &&
    a.author === b.author &&
    a.publisher === b.publisher &&
    a.language === b.language
  );
}

/** Derives the fair_addition records, returning `prev` itself when nothing relevant changed. */
export function deriveAdditions(fair: FairPurchase[], prev: CatalogRecord[]): CatalogRecord[] {
  const next = fair.filter((p) => p.unlisted).map(additionFromPurchase);
  if (next.length === prev.length && next.every((r, i) => sameAddition(r, prev[i]))) return prev;
  return next;
}

/** New state with a new purchase list (sorted newest first). Keeps `additions` identity if possible. */
export function withFair(state: PersistedState, fair: FairPurchase[]): PersistedState {
  const sorted = sortFair(fair);
  return { ...state, fair: sorted, additions: deriveAdditions(sorted, state.additions) };
}

export function stateFromSnapshot(snap: StoreSnapshot): PersistedState {
  const sync = snap.sync ?? null;
  const config = snap.syncConfig ?? null;
  return withFair({ fair: [], overlay: snap.overlay, additions: [], sync, config }, snap.fair);
}

// ---------- effective catalog ----------

export function isSourceReplaced(overlay: OverlayDoc, source: Source): boolean {
  return (source === 'owned' && overlay.replaced.owned) || (source === 'wishlist' && overlay.replaced.wishlist);
}

/** seed records still visible: not removed, source not replaced, overrides applied */
function visibleSeedRecord(overlay: OverlayDoc, removed: Set<string>, r: CatalogRecord): CatalogRecord | null {
  if (removed.has(r.id) || isSourceReplaced(overlay, r.source)) return null;
  const patch = overlay.overrides[r.id];
  return patch ? { ...r, ...patch, id: r.id, source: r.source } : r;
}

/**
 * seed (minus removed ids and replaced sources, plus overrides) + overlay.added + additions.
 * Ids are unique (first one wins). Wishlist ownedMatches that point to a record that no longer
 * exists are dropped so the UI never has to chase a dangling id.
 */
export function effectiveRecords(
  seed: CatalogSeed,
  overlay: OverlayDoc,
  additions: CatalogRecord[],
): CatalogRecord[] {
  const removed = new Set(overlay.removed);
  const seen = new Set<string>();
  const out: CatalogRecord[] = [];
  const push = (r: CatalogRecord | null) => {
    if (!r || seen.has(r.id)) return;
    seen.add(r.id);
    out.push(r);
  };
  for (const r of seed.records) push(visibleSeedRecord(overlay, removed, r));
  for (const r of overlay.added) push(r);
  for (const r of additions) push(r);

  const ownedIds = new Set<string>();
  for (const r of out) if (r.source === 'owned') ownedIds.add(r.id);
  for (let i = 0; i < out.length; i++) {
    const r = out[i];
    if (r.ownedMatches.length === 0) continue;
    const kept = r.ownedMatches.filter((m) => ownedIds.has(m.id));
    if (kept.length !== r.ownedMatches.length) out[i] = { ...r, ownedMatches: kept };
  }
  return out;
}

/** The overlay with the owned library taken from `books`: everything owned in it or the seed is hidden. */
export function foldOwned(overlay: OverlayDoc, books: readonly SheetBook[]): OverlayDoc {
  return {
    added: [...overlay.added.filter((r) => r.source !== 'owned'), ...books.map(toRecord)],
    overrides: Object.fromEntries(Object.entries(overlay.overrides).filter(([id]) => !id.startsWith('owned:'))),
    removed: overlay.removed.filter((id) => !id.startsWith('owned:')),
    replaced: { ...overlay.replaced, owned: true },
  };
}

/** The overlay that describes the library as it is now, synced or not. */
export function libraryOverlay(s: Pick<PersistedState, 'overlay' | 'sync'>): OverlayDoc {
  return s.sync ? foldOwned(s.overlay, viewBooks(s.sync)) : s.overlay;
}

export interface Lookup {
  seedById: Map<string, CatalogRecord>;
}

/** Finds one effective record without rebuilding the whole list. */
export function resolveRecord(lookup: Lookup, state: PersistedState, id: string): CatalogRecord | undefined {
  const overlay = libraryOverlay(state);
  const added = overlay.added.find((r) => r.id === id);
  if (added) return added;
  const seeded = lookup.seedById.get(id);
  if (seeded) {
    return visibleSeedRecord(overlay, new Set(overlay.removed), seeded) ?? undefined;
  }
  return state.additions.find((r) => r.id === id);
}

// ---------- persistence diff ----------

/** The StoreChange that turns what `prev` persisted into `next`. Compares by identity. */
export function diffState(prev: PersistedState, next: PersistedState): StoreChange {
  const change: StoreChange = {};
  if (prev.fair !== next.fair) {
    const before = new Map(prev.fair.map((p) => [p.id, p]));
    const nextIds = new Set<string>();
    const put: FairPurchase[] = [];
    for (const p of next.fair) {
      nextIds.add(p.id);
      if (before.get(p.id) !== p) put.push(p);
    }
    const del = prev.fair.filter((p) => !nextIds.has(p.id)).map((p) => p.id);
    if (put.length) change.putFair = put;
    if (del.length) change.deleteFair = del;
  }
  if (prev.overlay !== next.overlay) {
    const patch: Record<string, unknown> = {};
    for (const key of OVERLAY_KEYS) {
      if (prev.overlay[key] !== next.overlay[key]) patch[key] = next.overlay[key];
    }
    if (Object.keys(patch).length) change.overlay = patch as Partial<OverlayDoc>;
  }
  if (prev.sync !== next.sync) change.sync = next.sync;
  if (prev.config !== next.config) change.syncConfig = next.config;
  return change;
}

export function isEmptyChange(change: StoreChange): boolean {
  const sync = change.sync !== undefined || change.syncConfig !== undefined;
  return !sync && !change.clearFair && !change.putFair?.length && !change.deleteFair?.length && !change.overlay;
}

// ---------- stats ----------

export interface CatalogStats {
  /** titles in the owned library */
  owned: number;
  /** titles on the wishlist (all of them, bought or not) */
  wishlist: number;
  /** wishlist titles not bought yet */
  wishlistLeft: number;
  /** fair purchases linked to a catalog record */
  bought: number;
  /** fair purchases that are not in the catalog */
  unlisted: number;
  /** everything bought at the fair: bought + unlisted */
  haul: number;
}

export function computeStats(records: CatalogRecord[], fair: FairPurchase[], boughtIds: Set<string>): CatalogStats {
  let owned = 0;
  let wishlist = 0;
  let wishlistLeft = 0;
  for (const r of records) {
    if (r.source === 'owned') owned++;
    else if (r.source === 'wishlist') {
      wishlist++;
      if (!boughtIds.has(r.id)) wishlistLeft++;
    }
  }
  const unlisted = fair.filter((p) => p.unlisted).length;
  return { owned, wishlist, wishlistLeft, bought: fair.length - unlisted, unlisted, haul: fair.length };
}

export function boughtIdSet(fair: FairPurchase[]): Set<string> {
  const ids = new Set<string>();
  for (const p of fair) if (p.recordId) ids.add(p.recordId);
  return ids;
}
