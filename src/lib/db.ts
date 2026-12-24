// Local persistence for the book-fair companion.
//
// IndexedDB database 'book-fair-companion':
//   fair    - FairPurchase keyed by id
//   overlay - single-key documents: 'added' | 'overrides' | 'removed' | 'replaced', and for the
//             Google Sheet sync 'sync' | 'syncConfig' (no schema change: absent until connected)
//   meta    - 'schemaVersion', 'createdAt'
//
// If IndexedDB is missing, blocked, times out or fails to load, openStore() resolves with an
// in-memory store (persistent === false) instead of throwing, so the app keeps working.

import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb';
import type { CatalogRecord, FairPurchase } from '../types';
import { sanitizeConfig, sanitizeSyncDoc } from './sync/sanitize';
import type { SyncConfig, SyncDoc } from './sync/types';

export const DB_NAME = 'book-fair-companion';

/** Overlay = every local change layered over the bundled seed catalog. */
export interface OverlayDoc {
  /** user-added or imported records (source 'owned' | 'wishlist') */
  added: CatalogRecord[];
  /** field edits to seed records, keyed by record id */
  overrides: Record<string, Partial<CatalogRecord>>;
  /** seed record ids hidden by the user */
  removed: string[];
  /** a whole seed source was replaced by an import */
  replaced: { owned: boolean; wishlist: boolean };
}

export type OverlayKey = keyof OverlayDoc;
export const OVERLAY_KEYS: readonly OverlayKey[] = ['added', 'overrides', 'removed', 'replaced'];

export function emptyOverlay(): OverlayDoc {
  return { added: [], overrides: {}, removed: [], replaced: { owned: false, wishlist: false } };
}

export interface StoreSnapshot {
  fair: FairPurchase[];
  overlay: OverlayDoc;
  /** Google Sheet sync, never part of the overlay, so never in backups or CSV */
  sync?: SyncDoc;
  syncConfig?: SyncConfig;
  schemaVersion: number;
  createdAt: number | null;
}

/** One atomic write. Applied in a single transaction: clear, then delete, then put. */
export interface StoreChange {
  clearFair?: boolean;
  deleteFair?: string[];
  putFair?: FairPurchase[];
  /** overlay keys to overwrite with the given whole values */
  overlay?: Partial<OverlayDoc>;
  /** whole values; null deletes the key */
  sync?: SyncDoc | null;
  syncConfig?: SyncConfig | null;
}

export interface BookStore {
  /** false for the in-memory fallback: nothing survives a reload */
  readonly persistent: boolean;
  load(): Promise<StoreSnapshot>;
  /** Atomic: either every part of the change is stored or none is. Rejects with StorageError. */
  apply(change: StoreChange): Promise<void>;
  close(): void;
}

export interface OpenedStore {
  store: BookStore;
  snapshot: StoreSnapshot;
  /** why the in-memory fallback was used (undefined for a real IndexedDB store) */
  fallbackReason?: string;
}

export class StorageError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'StorageError';
  }
}

function describeError(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  return String(e ?? 'unknown error');
}

export function storageFailure(e: unknown): StorageError {
  if (e instanceof StorageError) return e;
  const name = (e as { name?: string } | null)?.name;
  if (name === 'QuotaExceededError') {
    return new StorageError('This device is out of storage, so the change could not be saved.', e);
  }
  return new StorageError(`Could not save to this device's storage (${describeError(e)}).`, e);
}

// ---------- schema + migrations ----------

interface BookDB extends DBSchema {
  fair: { key: string; value: FairPurchase };
  overlay: { key: string; value: unknown };
  meta: { key: string; value: unknown };
}

type UpgradeTx = IDBPTransaction<BookDB, StoreNames<BookDB>[], 'versionchange'>;

/** MIGRATIONS[n] upgrades a database from version n to n + 1. Append only, never edit. */
export type Migration = (db: IDBPDatabase<BookDB>, tx: UpgradeTx) => void;

export const MIGRATIONS: Migration[] = [
  // v0 -> v1: initial stores
  (db, tx) => {
    db.createObjectStore('fair', { keyPath: 'id' });
    db.createObjectStore('overlay');
    db.createObjectStore('meta');
    void tx.objectStore('meta').put(Date.now(), 'createdAt');
  },
];

export const DB_VERSION = MIGRATIONS.length;

// ---------- snapshot sanitising (never trust what is on disk) ----------

function isRecordLike(v: unknown): v is CatalogRecord {
  if (!v || typeof v !== 'object') return false;
  const r = v as Partial<CatalogRecord>;
  return (
    typeof r.id === 'string' &&
    typeof r.title === 'string' &&
    (r.source === 'owned' || r.source === 'wishlist')
  );
}

function isPurchaseLike(v: unknown): v is FairPurchase {
  if (!v || typeof v !== 'object') return false;
  const p = v as Partial<FairPurchase>;
  return (
    typeof p.id === 'string' &&
    typeof p.title === 'string' &&
    typeof p.boughtAt === 'number' &&
    typeof p.unlisted === 'boolean'
  );
}

export function sanitizeOverlay(raw: Partial<Record<OverlayKey, unknown>>): OverlayDoc {
  const out = emptyOverlay();
  if (Array.isArray(raw.added)) out.added = raw.added.filter(isRecordLike);
  if (raw.overrides && typeof raw.overrides === 'object' && !Array.isArray(raw.overrides)) {
    for (const [id, patch] of Object.entries(raw.overrides)) {
      if (patch && typeof patch === 'object' && !Array.isArray(patch)) out.overrides[id] = patch;
    }
  }
  if (Array.isArray(raw.removed)) out.removed = raw.removed.filter((x): x is string => typeof x === 'string');
  const rep = raw.replaced as Partial<OverlayDoc['replaced']> | undefined;
  if (rep && typeof rep === 'object') {
    out.replaced = { owned: rep.owned === true, wishlist: rep.wishlist === true };
  }
  return out;
}

export function sanitizeFair(raw: unknown[]): FairPurchase[] {
  return raw.filter(isPurchaseLike);
}

// ---------- in-memory store (fallback and test double) ----------

export function createMemoryStore(initial?: Partial<StoreSnapshot>): BookStore {
  const fair = new Map<string, FairPurchase>((initial?.fair ?? []).map((p) => [p.id, p]));
  let overlay: OverlayDoc = { ...emptyOverlay(), ...initial?.overlay };
  let sync = initial?.sync;
  let syncConfig = initial?.syncConfig;
  const createdAt = initial?.createdAt ?? Date.now();
  return {
    persistent: false,
    async load() {
      return {
        fair: [...fair.values()],
        overlay: { ...overlay },
        ...(sync && { sync }),
        ...(syncConfig && { syncConfig }),
        schemaVersion: DB_VERSION,
        createdAt,
      };
    },
    async apply(change) {
      if (change.clearFair) fair.clear();
      for (const id of change.deleteFair ?? []) fair.delete(id);
      for (const p of change.putFair ?? []) fair.set(p.id, p);
      if (change.overlay) overlay = { ...overlay, ...change.overlay };
      if (change.sync !== undefined) sync = change.sync ?? undefined;
      if (change.syncConfig !== undefined) syncConfig = change.syncConfig ?? undefined;
    },
    close() {},
  };
}

export async function openMemoryStore(reason?: string): Promise<OpenedStore> {
  const store = createMemoryStore();
  return { store, snapshot: await store.load(), fallbackReason: reason };
}

// ---------- IndexedDB store ----------

async function openIdbStore(name: string, migrations: Migration[]): Promise<BookStore> {
  let closed = false;
  const db = await openDB<BookDB>(name, migrations.length, {
    upgrade(database, oldVersion, newVersion, tx) {
      const target = newVersion ?? migrations.length;
      for (let v = oldVersion; v < target; v++) migrations[v]?.(database, tx);
      void tx.objectStore('meta').put(target, 'schemaVersion');
    },
    // Another tab (or a test) wants to upgrade/delete the database: let go of it.
    blocking() {
      closed = true;
      db.close();
    },
    terminated() {
      closed = true;
    },
  });

  const alive = () => {
    if (closed) throw new StorageError('The local database connection was closed.');
  };

  return {
    persistent: true,
    async load() {
      alive();
      const tx = db.transaction(['fair', 'overlay', 'meta'], 'readonly');
      const overlayStore = tx.objectStore('overlay');
      const metaStore = tx.objectStore('meta');
      const [fair, added, overrides, removed, replaced, rawSync, rawConfig, schemaVersion, createdAt] = await Promise.all([
        tx.objectStore('fair').getAll(),
        overlayStore.get('added'),
        overlayStore.get('overrides'),
        overlayStore.get('removed'),
        overlayStore.get('replaced'),
        overlayStore.get('sync'),
        overlayStore.get('syncConfig'),
        metaStore.get('schemaVersion'),
        metaStore.get('createdAt'),
        tx.done,
      ]);
      const sync = sanitizeSyncDoc(rawSync);
      const syncConfig = sanitizeConfig(rawConfig);
      return {
        fair: sanitizeFair(fair),
        overlay: sanitizeOverlay({ added, overrides, removed, replaced }),
        ...(sync && { sync }),
        ...(syncConfig && { syncConfig }),
        schemaVersion: typeof schemaVersion === 'number' ? schemaVersion : DB_VERSION,
        createdAt: typeof createdAt === 'number' ? createdAt : null,
      };
    },
    async apply(change) {
      let tx: IDBPTransaction<BookDB, ('fair' | 'overlay')[], 'readwrite'> | null = null;
      try {
        alive();
        const t = (tx = db.transaction(['fair', 'overlay'], 'readwrite'));
        const fairStore = t.objectStore('fair');
        const overlayStore = t.objectStore('overlay');
        const ops: Promise<unknown>[] = [];
        // Every request promise is watched, so an aborted transaction never leaves an unhandled rejection.
        const track = (p: Promise<unknown>) => {
          p.catch(() => undefined);
          ops.push(p);
        };
        track(t.done);
        if (change.clearFair) track(fairStore.clear());
        for (const id of change.deleteFair ?? []) track(fairStore.delete(id));
        for (const p of change.putFair ?? []) track(fairStore.put(p));
        for (const key of OVERLAY_KEYS) {
          const value = change.overlay?.[key];
          if (value !== undefined) track(overlayStore.put(value, key));
        }
        for (const key of ['sync', 'syncConfig'] as const) {
          const value = change[key];
          if (value !== undefined) track(value === null ? overlayStore.delete(key) : overlayStore.put(value, key));
        }
        await Promise.all(ops);
      } catch (e) {
        // A synchronous failure (e.g. DataCloneError) would otherwise still commit the earlier
        // operations of this transaction: abort it so the change is all-or-nothing.
        try {
          tx?.abort();
        } catch {
          /* already finished */
        }
        throw storageFailure(e);
      }
    },
    close() {
      if (!closed) {
        closed = true;
        db.close();
      }
    },
  };
}

export interface OpenOptions {
  name?: string;
  migrations?: Migration[];
  /** give up on IndexedDB after this long and use memory instead (default 4000) */
  timeoutMs?: number;
}

function withTimeout<T>(p: Promise<T>, ms: number, onLate: (v: T) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      reject(new Error('IndexedDB did not open in time'));
    }, ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        if (settled) onLate(v);
        else resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        if (!settled) reject(e);
      },
    );
  });
}

/** Opens IndexedDB and loads the snapshot, or falls back to memory. Never rejects. */
export async function openStore(opts: OpenOptions = {}): Promise<OpenedStore> {
  const { name = DB_NAME, migrations = MIGRATIONS, timeoutMs = 4000 } = opts;
  try {
    if (typeof indexedDB === 'undefined' || !indexedDB) throw new Error('IndexedDB is not available');
    const store = await withTimeout(openIdbStore(name, migrations), timeoutMs, (late) => late.close());
    try {
      return { store, snapshot: await store.load() };
    } catch (e) {
      // Never write on top of data we could not read.
      store.close();
      throw e;
    }
  } catch (e) {
    return openMemoryStore(describeError(e));
  }
}

/**
 * Asks the browser not to evict our storage (iOS Safari / Chrome do under pressure).
 * Best effort; resolves false when unsupported or refused.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!storage?.persist) return false;
    if (storage.persisted && (await storage.persisted())) return true;
    return await storage.persist();
  } catch {
    return false;
  }
}
