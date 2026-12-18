import { act, renderHook, waitFor } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStore, StorageError, type OpenedStore } from '../src/lib/db';
import { CatalogProvider } from '../src/state/CatalogProvider';
import { isBoughtToday } from '../src/state/dates';
import { useCatalog } from '../src/state/useCatalog';
import { call, freshIndexedDB, makeEnv, mountReady, SEED } from './helpers/storeHarness';

beforeEach(() => freshIndexedDB());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('failures and fallbacks', () => {
  it('falls back to memory when indexedDB is gone: persistent=false, everything still works', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const env = makeEnv();
    const first = await mountReady(env);
    expect(first.result.current.status).toBe('ready');
    expect(first.result.current.persistent).toBe(false);
    await call(() => first.result.current.markBought('wishlist:1'));
    await call(() => first.result.current.addLibraryBook({ title: 'Mine' }));
    expect(first.result.current.fair).toHaveLength(1);
    expect(first.result.current.records).toHaveLength(8);
    first.unmount();

    const second = await mountReady(env);
    expect(second.result.current.persistent).toBe(false);
    expect(second.result.current.fair).toEqual([]); // memory only: gone after a reload
  });

  function failingStore(failWith: () => Error | null) {
    const mem = createMemoryStore();
    const apply = vi.fn(async (change: Parameters<typeof mem.apply>[0]) => {
      const err = failWith();
      if (err) throw err;
      await mem.apply(change);
    });
    const opened = async (): Promise<OpenedStore> => ({
      store: { persistent: true, load: () => mem.load(), apply, close: () => undefined },
      snapshot: await mem.load(),
    });
    return { opened, apply };
  }

  it('rolls back, rejects and surfaces the error when the write fails; recovers afterwards', async () => {
    let failure: Error | null = Object.assign(new Error('x'), { name: 'QuotaExceededError' });
    const { opened } = failingStore(() => failure);
    const { result } = await mountReady(makeEnv(), { openStore: opened });

    let caught: unknown;
    await act(async () => {
      await result.current.markBought('wishlist:1').catch((e) => (caught = e));
    });
    expect(caught).toBeInstanceOf(StorageError);
    expect((caught as Error).message).toMatch(/out of storage/i);
    expect(result.current.fair).toEqual([]);
    expect(result.current.boughtIds.size).toBe(0);
    expect(result.current.writeError).toMatch(/out of storage/i);

    failure = null;
    await call(() => result.current.markBought('wishlist:1'));
    expect(result.current.fair).toHaveLength(1);
    expect(result.current.writeError).toBeNull();
  });

  it('applies the change optimistically before the write finishes', async () => {
    let release!: (e?: Error) => void;
    const mem = createMemoryStore();
    const opened = async (): Promise<OpenedStore> => ({
      store: {
        persistent: true,
        load: () => mem.load(),
        apply: () => new Promise<void>((res, rej) => (release = (e) => (e ? rej(e) : res()))),
        close: () => undefined,
      },
      snapshot: await mem.load(),
    });
    const { result } = await mountReady(makeEnv(), { openStore: opened });

    let pending!: Promise<unknown>;
    act(() => {
      pending = result.current.markBought('wishlist:1').catch(() => undefined);
    });
    await waitFor(() => expect(result.current.fair).toHaveLength(1)); // visible while the write is in flight
    expect(result.current.boughtIds.has('wishlist:1')).toBe(true);

    await act(async () => {
      release(new Error('disk gone'));
      await pending;
    });
    expect(result.current.fair).toEqual([]); // rolled back
    expect(result.current.writeError).toMatch(/disk gone/);
    act(() => result.current.dismissWriteError());
    expect(result.current.writeError).toBeNull();
  });

  it('a failed write does not undo later successful ones (actions are serialized)', async () => {
    let n = 0;
    const { opened } = failingStore(() => (++n === 1 ? new Error('first one fails') : null));
    const { result } = await mountReady(makeEnv(), { openStore: opened });
    let first: unknown;
    await act(async () => {
      const a = result.current.markBought('wishlist:1').catch((e) => (first = e));
      const b = result.current.markBought('wishlist:3');
      await Promise.all([a, b]);
    });
    expect(first).toBeInstanceOf(StorageError);
    expect(result.current.fair.map((p) => p.recordId)).toEqual(['wishlist:3']);
  });
});

describe('store that cannot be opened', () => {
  it('uses memory (persistent=false) when openStore rejects or throws', async () => {
    for (const openStore of [
      () => Promise.reject(new Error('nope')),
      () => {
        throw new Error('sync nope');
      },
    ]) {
      const { result, unmount } = await mountReady(makeEnv(), { openStore });
      expect(result.current.status).toBe('ready');
      expect(result.current.persistent).toBe(false);
      await call(() => result.current.markBought('wishlist:1'));
      expect(result.current.fair).toHaveLength(1);
      unmount();
    }
  });
});

describe('React StrictMode (double mount in dev)', () => {
  it('still ends up ready, persistent and able to save', async () => {
    const env = makeEnv();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <StrictMode>
        <CatalogProvider loadSeed={async () => SEED} now={env.now} newId={env.newId}>
          {children}
        </CatalogProvider>
      </StrictMode>
    );
    const first = renderHook(() => useCatalog(), { wrapper });
    await waitFor(() => expect(first.result.current.status).toBe('ready'));
    expect(first.result.current.persistent).toBe(true);
    await call(() => first.result.current.markBought('wishlist:1'));
    first.unmount();

    const second = renderHook(() => useCatalog(), { wrapper });
    await waitFor(() => expect(second.result.current.status).toBe('ready'));
    expect(second.result.current.fair.map((p) => p.recordId)).toEqual(['wishlist:1']);
  });
});

describe('isBoughtToday', () => {
  it('compares local calendar days, not 24 hour windows', () => {
    const now = new Date(2026, 11, 18, 0, 5).getTime();
    expect(isBoughtToday({ boughtAt: new Date(2026, 11, 18, 23, 59).getTime() }, now)).toBe(true);
    expect(isBoughtToday({ boughtAt: new Date(2026, 11, 17, 23, 59).getTime() }, now)).toBe(false);
    expect(isBoughtToday({ boughtAt: new Date(2026, 10, 18, 12).getTime() }, now)).toBe(false);
    expect(isBoughtToday({ boughtAt: Number.NaN }, now)).toBe(false);
  });
});
