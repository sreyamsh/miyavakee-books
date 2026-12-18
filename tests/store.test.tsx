import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildIndex } from '../src/lib/search';
import { useCatalog } from '../src/state/useCatalog';
import type { CatalogSeed } from '../src/types';
import { call, freshIndexedDB, makeEnv, mount, mountReady, SEED } from './helpers/storeHarness';

// Real search engine, but spied so we can prove when the index is (not) rebuilt.
vi.mock('../src/lib/search', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/search')>();
  return { ...actual, buildIndex: vi.fn(actual.buildIndex) };
});
const buildIndexSpy = vi.mocked(buildIndex);

beforeEach(() => {
  freshIndexedDB();
  buildIndexSpy.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('loading', () => {
  it('goes loading -> ready with the effective catalog, stats and an index', async () => {
    const env = makeEnv();
    const { result } = mount(env);
    expect(result.current.status).toBe('loading');
    expect(result.current.records).toHaveLength(0);
    expect(result.current.index.records).toHaveLength(0);

    await waitFor(() => expect(result.current.status).toBe('ready'));
    const api = result.current;
    expect(api.persistent).toBe(true);
    expect(api.records).toHaveLength(7);
    expect(api.byId.get('wishlist:1')?.title).toBe('Habber Jabber Law');
    expect(api.index.records).toBe(api.records);
    expect(api.stats).toEqual({ owned: 3, wishlist: 4, wishlistLeft: 4, bought: 0, unlisted: 0, haul: 0 });
    expect(api.fair).toEqual([]);
    expect(api.boughtIds.size).toBe(0);
  });

  it('reports status "error" when the seed cannot be loaded', async () => {
    const { result } = await mountReady(makeEnv(), {
      loadSeed: async () => {
        throw new Error('boom');
      },
    });
    expect(result.current.status).toBe('error');
    expect(result.current.error).toMatch(/boom/);
    await expect(result.current.markBought('wishlist:1')).rejects.toThrow(/still loading/i);
  });

  it('useCatalog throws a clear error outside the provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => renderHook(() => useCatalog())).toThrow(/CatalogProvider/);
  });

  it('works with the real generated catalog.json', async () => {
    const real = (await import('../src/data/catalog.json')).default as unknown as CatalogSeed;
    const { result } = await mountReady(makeEnv(), {}, real);
    const api = result.current;
    expect(api.status).toBe('ready');
    expect(api.records.length).toBe(real.records.length);
    expect(new Set(api.records.map((r) => r.id)).size).toBe(api.records.length);
    expect(api.stats.owned).toBe(real.sources.owned);
    expect(api.stats.wishlist).toBe(real.sources.wishlist);
    const target = real.records.find((r) => r.source === 'wishlist')!;
    const p = await call(() => api.markBought(target.id));
    expect(p.title).toBe(target.title);
  });
});

describe('mark bought / undo', () => {
  it('snapshots the record, trims stall/price and keeps the newest purchase first', async () => {
    const env = makeEnv();
    const { result } = await mountReady(env);
    const first = await call(() => result.current.markBought('wishlist:1', { stall: '  A12 ', price: ' 150 ' }));
    expect(first).toEqual({
      id: 'id1',
      recordId: 'wishlist:1',
      title: 'Habber Jabber Law',
      author: 'Sukumar Ray',
      publisher: '',
      language: 'English',
      stall: 'A12',
      price: '150',
      boughtAt: env.now(),
      unlisted: false,
    });
    env.advance(60_000);
    const second = await call(() => result.current.markBought('wishlist:3'));

    const api = result.current;
    expect(api.fair.map((p) => p.id)).toEqual([second.id, first.id]);
    expect(api.boughtIds).toEqual(new Set(['wishlist:1', 'wishlist:3']));
    expect(api.stats).toMatchObject({ bought: 2, unlisted: 0, haul: 2, wishlist: 4, wishlistLeft: 2 });
  });

  it('is idempotent: marking an already bought book returns the existing purchase', async () => {
    const env = makeEnv();
    const { result } = await mountReady(env);
    const a = await call(() => result.current.markBought('wishlist:1'));
    env.advance(5000);
    const b = await call(() => result.current.markBought('wishlist:1', { stall: 'ignored' }));
    expect(b).toBe(a);
    expect(result.current.fair).toHaveLength(1);
    expect(result.current.fair[0].stall).toBe('');
  });

  it('survives a double tap (two calls in the same tick make one purchase)', async () => {
    const { result } = await mountReady(makeEnv());
    const [a, b] = await call(() => Promise.all([result.current.markBought('wishlist:2'), result.current.markBought('wishlist:2')]));
    expect(a.id).toBe(b.id);
    expect(result.current.fair).toHaveLength(1);
  });

  it('rejects unknown ids and changes nothing', async () => {
    const { result } = await mountReady(makeEnv());
    await expect(result.current.markBought('wishlist:999')).rejects.toThrow(/not in the catalog/i);
    await expect(result.current.markBought('')).rejects.toThrow();
    expect(result.current.fair).toEqual([]);
  });

  it('undo removes the purchase; undoing an unknown id is a no-op; re-marking works again', async () => {
    const { result } = await mountReady(makeEnv());
    const p = await call(() => result.current.markBought('wishlist:4'));
    await call(() => result.current.undoPurchase(p.id));
    expect(result.current.fair).toEqual([]);
    expect(result.current.boughtIds.size).toBe(0);
    await call(() => result.current.undoPurchase(p.id)); // second tap on Undo
    await call(() => result.current.undoPurchase('nope'));
    const again = await call(() => result.current.markBought('wishlist:4'));
    expect(again.id).not.toBe(p.id);
    expect(result.current.fair).toHaveLength(1);
  });

  it('updatePurchase edits stall/price, rejects blank titles and unknown ids', async () => {
    const { result } = await mountReady(makeEnv());
    const p = await call(() => result.current.markBought('wishlist:1'));
    await call(() => result.current.updatePurchase(p.id, { stall: ' B7 ', price: '99' }));
    expect(result.current.fair[0]).toMatchObject({ stall: 'B7', price: '99', title: 'Habber Jabber Law' });
    await expect(result.current.updatePurchase(p.id, { title: '   ' })).rejects.toThrow(/title/i);
    await expect(result.current.updatePurchase('missing', { stall: 'x' })).rejects.toThrow(/no longer exists/i);
    expect(result.current.fair[0].stall).toBe('B7');
  });

  it('keeps the purchase history when the book is later edited or removed from the library', async () => {
    const { result } = await mountReady(makeEnv());
    const p = await call(() => result.current.markBought('owned:telugu:1')); // a second copy of an owned book
    await call(() => result.current.updateLibraryBook('owned:telugu:1', { title: 'Renamed Book' }));
    expect(result.current.byId.get('owned:telugu:1')?.title).toBe('Renamed Book');
    expect(result.current.fair[0].title).toBe('Nene Buddigane Unta');
    await call(() => result.current.removeLibraryBook('owned:telugu:1'));
    expect(result.current.byId.has('owned:telugu:1')).toBe(false);
    expect(result.current.fair.map((x) => x.id)).toEqual([p.id]);
  });
});

describe('search index', () => {
  it('is NOT rebuilt when purchases change, only when the record list does', async () => {
    const { result } = await mountReady(makeEnv());
    const callsAfterLoad = buildIndexSpy.mock.calls.length;
    const { index, records } = result.current;

    const p = await call(() => result.current.markBought('wishlist:1'));
    await call(() => result.current.updatePurchase(p.id, { stall: 'C3' }));
    await call(() => result.current.undoPurchase(p.id));
    await call(() => result.current.markBought('wishlist:2'));
    await call(() => result.current.clearFair());

    expect(buildIndexSpy.mock.calls.length).toBe(callsAfterLoad);
    expect(result.current.index).toBe(index);
    expect(result.current.records).toBe(records);

    await call(() => result.current.logUnlisted({ title: 'Surprise Find' })); // adds a fair_addition record
    expect(buildIndexSpy.mock.calls.length).toBe(callsAfterLoad + 1);
    expect(result.current.index).not.toBe(index);

    await call(() => result.current.addLibraryBook({ title: 'Another' }));
    expect(buildIndexSpy.mock.calls.length).toBe(callsAfterLoad + 2);
  });

  it('is built once at startup, not once per loaded piece', async () => {
    await mountReady(makeEnv());
    // 1 for the empty loading catalog + 1 for the loaded one
    expect(buildIndexSpy.mock.calls.length).toBeLessThanOrEqual(2);
  });
});

describe('unlisted purchases', () => {
  it('trims, stores unlisted:true and exposes a fair_addition record', async () => {
    const { result } = await mountReady(makeEnv());
    const p = await call(() =>
      result.current.logUnlisted({ title: '  The   Little   Prince ', author: ' Saint-Exupery ', stall: ' D4', price: '250' }),
    );
    expect(p).toMatchObject({
      recordId: null,
      unlisted: true,
      title: 'The Little Prince',
      author: 'Saint-Exupery',
      stall: 'D4',
      price: '250',
    });
    const added = result.current.byId.get(`fair:${p.id}`);
    expect(added).toMatchObject({ source: 'fair_addition', origin: 'fair', title: 'The Little Prince', ownedMatches: [] });
    expect(result.current.stats).toMatchObject({ unlisted: 1, bought: 0, haul: 1, owned: 3 });
    expect(result.current.boughtIds.size).toBe(0);
  });

  it('rejects an empty title and keeps the derived record in step with edits and undo', async () => {
    const { result } = await mountReady(makeEnv());
    await expect(result.current.logUnlisted({ title: '   ' })).rejects.toThrow(/title/i);
    expect(result.current.fair).toEqual([]);

    const p = await call(() => result.current.logUnlisted({ title: 'Typo Titel' }));
    await call(() => result.current.updatePurchase(p.id, { title: 'Typo Title' }));
    expect(result.current.byId.get(`fair:${p.id}`)?.title).toBe('Typo Title');

    await call(() => result.current.undoPurchase(p.id));
    expect(result.current.byId.has(`fair:${p.id}`)).toBe(false);
    expect(result.current.records).toHaveLength(7);
  });

  it('marking a fair_addition id as bought just returns its purchase', async () => {
    const { result } = await mountReady(makeEnv());
    const p = await call(() => result.current.logUnlisted({ title: 'Loose Book' }));
    const again = await call(() => result.current.markBought(`fair:${p.id}`));
    expect(again).toBe(result.current.fair[0]);
    expect(result.current.fair).toHaveLength(1);
  });
});

describe('persistence', () => {
  it('survives unmounting and remounting the provider (a page reload)', async () => {
    const env = makeEnv();
    const first = await mountReady(env);
    await call(() => first.result.current.markBought('wishlist:1', { stall: 'A1' }));
    env.advance(1000);
    const unl = await call(() => first.result.current.logUnlisted({ title: 'Pavement Find' }));
    await call(() => first.result.current.addLibraryBook({ title: 'my own book', copyCount: 3 }));
    await call(() => first.result.current.updateLibraryBook('owned:english:1', { copyCount: 5 }));
    await call(() => first.result.current.removeLibraryBook('owned:new:1'));
    const before = { fair: first.result.current.fair, records: first.result.current.records };
    first.unmount();

    const second = await mountReady(env);
    const api = second.result.current;
    expect(api.persistent).toBe(true);
    expect(api.fair).toEqual(before.fair);
    expect(api.fair.map((p) => p.id)).toEqual([unl.id, 'id1']);
    expect(api.records).toEqual(before.records);
    expect(api.byId.get('owned:english:1')?.copyCount).toBe(5);
    expect(api.byId.has('owned:new:1')).toBe(false);
    expect(api.records.some((r) => r.title === 'My Own Book' && r.copyCount === 3)).toBe(true);
    expect(api.byId.has(`fair:${unl.id}`)).toBe(true);
    expect(api.boughtIds.has('wishlist:1')).toBe(true);
  });

  it('persists undo and clearFair too', async () => {
    const env = makeEnv();
    const first = await mountReady(env);
    const a = await call(() => first.result.current.markBought('wishlist:1'));
    await call(() => first.result.current.markBought('wishlist:3'));
    await call(() => first.result.current.undoPurchase(a.id));
    first.unmount();

    const second = await mountReady(env);
    expect(second.result.current.fair.map((p) => p.recordId)).toEqual(['wishlist:3']);
    await call(() => second.result.current.clearFair());
    second.unmount();

    const third = await mountReady(env);
    expect(third.result.current.fair).toEqual([]);
  });

  it('resetToSeed wipes purchases and every local edit, on disk as well', async () => {
    const env = makeEnv();
    const first = await mountReady(env);
    await call(() => first.result.current.markBought('wishlist:1'));
    await call(() => first.result.current.addLibraryBook({ title: 'Mine' }));
    await call(() => first.result.current.removeLibraryBook('owned:new:1'));
    await call(() => first.result.current.resetToSeed());
    expect(first.result.current.records).toEqual(SEED.records);
    expect(first.result.current.fair).toEqual([]);
    first.unmount();

    const second = await mountReady(env);
    expect(second.result.current.records).toEqual(SEED.records);
    expect(second.result.current.fair).toEqual([]);
  });

  it('clearFair empties purchases only', async () => {
    const { result } = await mountReady(makeEnv());
    await call(() => result.current.addLibraryBook({ title: 'Mine' }));
    await call(() => result.current.markBought('wishlist:1'));
    await call(() => result.current.logUnlisted({ title: 'Loose' }));
    await call(() => result.current.clearFair());
    expect(result.current.fair).toEqual([]);
    expect(result.current.records).toHaveLength(8); // 7 seed + 1 added, fair_addition gone
    expect(result.current.byId.size).toBe(8);
  });
});

describe('library edits (overlay)', () => {
  it('addLibraryBook cleans the draft and creates an owned:user record', async () => {
    const { result } = await mountReady(makeEnv());
    const book = await call(() =>
      result.current.addLibraryBook({ title: '  the   little prince ', author: 'saint exupery\ntranslated by x', ageGroups: ['K', 'K', 'Z' as never], publisher: ' Penguin ' }),
    );
    expect(book.id).toMatch(/^owned:user:id\d+$/);
    expect(book).toMatchObject({
      source: 'owned',
      title: 'The Little Prince',
      publisher: 'Penguin',
      copyCount: 1,
      origin: 'user',
      ageGroups: ['K'],
      dupCount: 1,
      ownedMatches: [],
    });
    expect(book.author).not.toContain('\n');
    expect(result.current.byId.get(book.id)).toEqual(book);
    expect(result.current.stats.owned).toBe(4);
    await expect(result.current.addLibraryBook({ title: '  ' })).rejects.toThrow(/title/i);
  });

  it('copyCount defaults to 1, is floored and never below 1 when adding', async () => {
    const { result } = await mountReady(makeEnv());
    const a = await call(() => result.current.addLibraryBook({ title: 'A', copyCount: 0 }));
    const b = await call(() => result.current.addLibraryBook({ title: 'B', copyCount: 2.9 }));
    expect([a.copyCount, b.copyCount]).toEqual([1, 2]);
  });

  it('updates an added book in place and a seed book through an override', async () => {
    const { result } = await mountReady(makeEnv());
    const mine = await call(() => result.current.addLibraryBook({ title: 'Mine' }));
    await call(() => result.current.updateLibraryBook(mine.id, { copyCount: 4, note: 'signed' }));
    expect(result.current.byId.get(mine.id)).toMatchObject({ copyCount: 4, note: 'signed' });

    await call(() => result.current.updateLibraryBook('owned:telugu:1', { publisher: 'Manchi Pusthakam', copyCount: 2 }));
    expect(result.current.byId.get('owned:telugu:1')).toMatchObject({
      publisher: 'Manchi Pusthakam',
      copyCount: 2,
      title: 'Nene Buddigane Unta',
      id: 'owned:telugu:1',
      source: 'owned',
    });
    expect(SEED.records[0].publisher).toBe(''); // the seed object itself is never mutated
  });

  it('refuses to edit or remove things that are not library books', async () => {
    const { result } = await mountReady(makeEnv());
    await expect(result.current.updateLibraryBook('wishlist:1', { note: 'x' })).rejects.toThrow(/not in your library/i);
    await expect(result.current.removeLibraryBook('wishlist:1')).rejects.toThrow(/not in your library/i);
    await expect(result.current.updateLibraryBook('owned:nope:1', { note: 'x' })).rejects.toThrow(/not in your library/i);
    await expect(result.current.updateLibraryBook('owned:telugu:1', { title: ' ' })).rejects.toThrow(/title/i);
  });

  it('removing a seed book hides it; removing an added book deletes it', async () => {
    const { result } = await mountReady(makeEnv());
    const mine = await call(() => result.current.addLibraryBook({ title: 'Mine' }));
    await call(() => result.current.removeLibraryBook(mine.id));
    expect(result.current.byId.has(mine.id)).toBe(false);

    await call(() => result.current.updateLibraryBook('owned:english:1', { note: 'edited' }));
    await call(() => result.current.removeLibraryBook('owned:english:1'));
    expect(result.current.byId.has('owned:english:1')).toBe(false);
    expect(result.current.stats.owned).toBe(2);
    // the wishlist card that pointed at it no longer carries a dangling overlap
    expect(result.current.byId.get('wishlist:2')?.ownedMatches).toEqual([]);
  });

  it('wishlist records are untouched by library edits (same object identity)', async () => {
    const { result } = await mountReady(makeEnv());
    const before = result.current.byId.get('wishlist:1');
    await call(() => result.current.addLibraryBook({ title: 'Mine' }));
    expect(result.current.byId.get('wishlist:1')).toBe(before);
  });
});
