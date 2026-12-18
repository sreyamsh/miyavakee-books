import { IDBFactory, IDBOpenDBRequest } from 'fake-indexeddb';
import { openDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMemoryStore,
  DB_NAME,
  DB_VERSION,
  emptyOverlay,
  MIGRATIONS,
  openStore,
  requestPersistentStorage,
  StorageError,
  storageFailure,
  type Migration,
} from '../src/lib/db';
import type { CatalogRecord, FairPurchase } from '../src/types';

function purchase(id: string, over: Partial<FairPurchase> = {}): FairPurchase {
  return {
    id,
    recordId: `wishlist:${id}`,
    title: `Book ${id}`,
    author: 'Someone',
    publisher: '',
    language: 'English',
    stall: '',
    price: '',
    boughtAt: 1_700_000_000_000,
    unlisted: false,
    ...over,
  };
}

function record(id: string, over: Partial<CatalogRecord> = {}): CatalogRecord {
  return {
    id,
    source: 'owned',
    title: `Title ${id}`,
    author: '',
    illustrator: '',
    publisher: '',
    language: 'English',
    bookFormat: '',
    genre: '',
    ageGroups: [],
    copyCount: 1,
    note: '',
    origin: 'user',
    dupCount: 1,
    srNos: [],
    ownedMatches: [],
    ...over,
  };
}

beforeEach(() => {
  // a brand-new, empty IndexedDB for every test
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('openStore (IndexedDB)', () => {
  it('creates the schema on first open and loads an empty snapshot', async () => {
    const { store, snapshot, fallbackReason } = await openStore();
    expect(store.persistent).toBe(true);
    expect(fallbackReason).toBeUndefined();
    expect(snapshot.fair).toEqual([]);
    expect(snapshot.overlay).toEqual(emptyOverlay());
    expect(snapshot.schemaVersion).toBe(DB_VERSION);
    expect(typeof snapshot.createdAt).toBe('number');
    store.close();

    const raw = await openDB(DB_NAME);
    expect([...raw.objectStoreNames].sort()).toEqual(['fair', 'meta', 'overlay']);
    expect(raw.version).toBe(DB_VERSION);
    expect(await raw.get('meta', 'schemaVersion')).toBe(DB_VERSION);
    raw.close();
  });

  it('persists purchases and every overlay key across a reopen', async () => {
    const first = await openStore();
    const overlay = {
      added: [record('owned:user:1')],
      overrides: { 'owned:telugu:2': { copyCount: 3 } },
      removed: ['owned:english:9'],
      replaced: { owned: true, wishlist: false },
    };
    await first.store.apply({ putFair: [purchase('a'), purchase('b')], overlay });
    first.store.close();

    const second = await openStore();
    expect(second.snapshot.fair.map((p) => p.id).sort()).toEqual(['a', 'b']);
    expect(second.snapshot.overlay).toEqual(overlay);
    second.store.close();
  });

  it('applies deletes, clears and partial overlay writes', async () => {
    const { store } = await openStore();
    await store.apply({ putFair: [purchase('a'), purchase('b'), purchase('c')], overlay: { removed: ['x'], added: [record('owned:user:1')] } });
    await store.apply({ deleteFair: ['b'], overlay: { removed: [] } });
    let snap = await store.load();
    expect(snap.fair.map((p) => p.id).sort()).toEqual(['a', 'c']);
    expect(snap.overlay.removed).toEqual([]);
    expect(snap.overlay.added).toHaveLength(1); // untouched key survives

    await store.apply({ clearFair: true, putFair: [purchase('z')] });
    snap = await store.load();
    expect(snap.fair.map((p) => p.id)).toEqual(['z']);
    store.close();
  });

  it('is atomic: a change that fails half way stores nothing', async () => {
    const { store } = await openStore();
    await store.apply({ putFair: [purchase('keep')], overlay: { removed: ['before'] } });

    const poison = { ...purchase('bad'), boom: () => 1 } as unknown as FairPurchase; // not cloneable
    await expect(
      store.apply({ deleteFair: ['keep'], putFair: [purchase('new'), poison], overlay: { removed: ['after'] } }),
    ).rejects.toBeInstanceOf(StorageError);

    const snap = await store.load();
    expect(snap.fair.map((p) => p.id)).toEqual(['keep']);
    expect(snap.overlay.removed).toEqual(['before']);
    store.close();
  });

  it('rejects writes after close() with a StorageError', async () => {
    const { store } = await openStore();
    store.close();
    await expect(store.apply({ putFair: [purchase('a')] })).rejects.toBeInstanceOf(StorageError);
  });

  it('ignores corrupt rows instead of crashing', async () => {
    const first = await openStore();
    first.store.close();
    const raw = await openDB(DB_NAME);
    await raw.put('fair', { id: 'half' }); // missing fields
    await raw.put('fair', purchase('ok'));
    await raw.put('overlay', [record('owned:user:1'), { id: 5 }, null, record('fair:no', { source: 'fair_addition' })], 'added');
    await raw.put('overlay', 'nope', 'overrides');
    await raw.put('overlay', [1, 'owned:a'], 'removed');
    await raw.put('overlay', { owned: 'yes' }, 'replaced');
    raw.close();

    const { store, snapshot } = await openStore();
    expect(snapshot.fair.map((p) => p.id)).toEqual(['ok']);
    expect(snapshot.overlay.added.map((r) => r.id)).toEqual(['owned:user:1']);
    expect(snapshot.overlay.overrides).toEqual({});
    expect(snapshot.overlay.removed).toEqual(['owned:a']);
    expect(snapshot.overlay.replaced).toEqual({ owned: false, wishlist: false });
    store.close();
  });
});

describe('schema upgrades', () => {
  it('runs only the missing migrations and keeps existing data', async () => {
    const v1 = await openStore();
    await v1.store.apply({ putFair: [purchase('a')], overlay: { removed: ['r1'] } });
    const created = (await v1.store.load()).createdAt;
    v1.store.close();

    const ran: number[] = [];
    const wrapped: Migration[] = MIGRATIONS.map((m, i) => (db, tx) => {
      ran.push(i);
      m(db, tx);
    });
    const v2: Migration = (_db, tx) => {
      ran.push(1);
      void tx.objectStore('meta').put('hello', 'v2marker');
    };
    const upgraded = await openStore({ migrations: [...wrapped, v2] });

    expect(ran).toEqual([1]); // v0 -> v1 was NOT run again
    expect(upgraded.store.persistent).toBe(true);
    expect(upgraded.snapshot.schemaVersion).toBe(2);
    expect(upgraded.snapshot.createdAt).toBe(created);
    expect(upgraded.snapshot.fair.map((p) => p.id)).toEqual(['a']);
    expect(upgraded.snapshot.overlay.removed).toEqual(['r1']);
    upgraded.store.close();

    const raw = await openDB(DB_NAME);
    expect(raw.version).toBe(2);
    expect(await raw.get('meta', 'v2marker')).toBe('hello');
    raw.close();
  });
});

describe('memory fallback', () => {
  it('uses memory when indexedDB does not exist', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const { store, snapshot, fallbackReason } = await openStore();
    expect(store.persistent).toBe(false);
    expect(fallbackReason).toMatch(/not available/i);
    expect(snapshot.fair).toEqual([]);
    await store.apply({ putFair: [purchase('a')], overlay: { removed: ['x'] } });
    const again = await store.load();
    expect(again.fair).toHaveLength(1);
    expect(again.overlay.removed).toEqual(['x']);
  });

  it('uses memory when indexedDB.open throws (private mode style)', async () => {
    vi.stubGlobal('indexedDB', {
      open() {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    const { store, fallbackReason } = await openStore();
    expect(store.persistent).toBe(false);
    expect(fallbackReason).toMatch(/denied/);
  });

  it('uses memory when opening never finishes', async () => {
    vi.stubGlobal('indexedDB', {
      open: () => new IDBOpenDBRequest(), // a request that never fires anything
    });
    const { store, fallbackReason } = await openStore({ timeoutMs: 25 });
    expect(store.persistent).toBe(false);
    expect(fallbackReason).toMatch(/in time/i);
  });

  it('uses memory (and leaves the data alone) when the database is from a newer app version', async () => {
    const future = await openDB(DB_NAME, 7, {
      upgrade(db) {
        db.createObjectStore('fair', { keyPath: 'id' }).put(purchase('precious'));
        db.createObjectStore('overlay');
        db.createObjectStore('meta');
      },
    });
    future.close();

    const { store, fallbackReason } = await openStore();
    expect(store.persistent).toBe(false);
    expect(fallbackReason).toBeTruthy();
    await store.apply({ clearFair: true }); // would be destructive if it hit the real database

    const raw = await openDB(DB_NAME);
    expect(raw.version).toBe(7);
    expect((await raw.getAll('fair')).map((p) => p.id)).toEqual(['precious']);
    raw.close();
  });

  it('createMemoryStore starts from an optional snapshot', async () => {
    const store = createMemoryStore({ fair: [purchase('a')] });
    expect((await store.load()).fair).toHaveLength(1);
    await store.apply({ deleteFair: ['a'] });
    expect((await store.load()).fair).toHaveLength(0);
  });
});

describe('helpers', () => {
  it('requestPersistentStorage is best effort', async () => {
    expect(await requestPersistentStorage()).toBe(false); // jsdom has no navigator.storage

    const persist = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('navigator', { storage: { persist, persisted: vi.fn().mockResolvedValue(false) } });
    expect(await requestPersistentStorage()).toBe(true);
    expect(persist).toHaveBeenCalledTimes(1);

    vi.stubGlobal('navigator', { storage: { persist: () => Promise.reject(new Error('no')) } });
    expect(await requestPersistentStorage()).toBe(false);
  });

  it('storageFailure gives a friendly message for a full disk', () => {
    const quota = Object.assign(new Error('x'), { name: 'QuotaExceededError' });
    expect(storageFailure(quota).message).toMatch(/out of storage/i);
    const generic = storageFailure(new Error('weird'));
    expect(generic).toBeInstanceOf(StorageError);
    expect(generic.message).toMatch(/weird/);
    const same = new StorageError('already');
    expect(storageFailure(same)).toBe(same);
  });
});
