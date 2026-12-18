import { act, renderHook, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import type { ReactNode } from 'react';
import { expect } from 'vitest';
import { CatalogProvider, type CatalogProviderProps } from '../../src/state/CatalogProvider';
import type { CatalogApi } from '../../src/state/catalogContext';
import { useCatalog } from '../../src/state/useCatalog';
import type { CatalogRecord, CatalogSeed, ImportKind, ImportResult, FairPurchase } from '../../src/types';

export function rec(id: string, over: Partial<CatalogRecord> = {}): CatalogRecord {
  const source = (over.source ?? (id.startsWith('wishlist') ? 'wishlist' : 'owned')) as CatalogRecord['source'];
  return {
    id,
    source,
    title: id,
    author: '',
    illustrator: '',
    publisher: '',
    language: 'English',
    bookFormat: '',
    genre: '',
    ageGroups: [],
    copyCount: source === 'owned' ? 1 : 0,
    note: '',
    origin: source === 'owned' ? 'English' : 'Books to buy',
    dupCount: 1,
    srNos: [],
    ownedMatches: [],
    ...over,
  };
}

export const SEED: CatalogSeed = {
  generatedAt: '2026-01-01T00:00:00Z',
  sources: { owned: 3, wishlist: 4 },
  records: [
    rec('owned:telugu:1', { title: 'Nene Buddigane Unta', author: 'Siri Mallika', language: 'Telugu', ageGroups: ['B'], origin: 'Telugu' }),
    rec('owned:english:1', { title: 'The Circus Ship', author: 'Chris Van Dusen', publisher: 'Candlewick', copyCount: 2 }),
    rec('owned:new:1', { title: 'Grihabhangam', author: 'Kodavatiganti', language: 'Telugu', origin: 'new' }),
    rec('wishlist:1', { title: 'Habber Jabber Law', author: 'Sukumar Ray', bookFormat: 'poetry', srNos: [1] }),
    rec('wishlist:2', {
      title: 'The Circus Ship',
      author: 'Chris Van Dusen',
      bookFormat: 'picture_book',
      srNos: [2],
      ownedMatches: [{ id: 'owned:english:1', kind: 'exact', score: 1 }],
    }),
    rec('wishlist:3', { title: 'Tales From Shakespeare', author: 'Charles Lamb', bookFormat: 'chapter_book', srNos: [3] }),
    rec('wishlist:4', { title: 'Pinocchio', author: 'Carlo Collodi', language: 'Bilingual', srNos: [4] }),
  ],
};

/** Fresh, empty IndexedDB (call in beforeEach). */
export function freshIndexedDB(): void {
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
}

/** Shared deterministic clock + id source; reuse one across remounts of the same test. */
export function makeEnv(start = new Date(2026, 11, 18, 11, 0, 0).getTime()) {
  let t = start;
  let n = 0;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
    newId: () => `id${++n}`,
  };
}
export type Env = ReturnType<typeof makeEnv>;

export function mount(env: Env, props: Partial<CatalogProviderProps> = {}, seed: CatalogSeed = SEED) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <CatalogProvider loadSeed={async () => seed} now={env.now} newId={env.newId} {...props}>
      {children}
    </CatalogProvider>
  );
  return renderHook(() => useCatalog(), { wrapper });
}

export async function mountReady(env: Env, props: Partial<CatalogProviderProps> = {}, seed: CatalogSeed = SEED) {
  const hook = mount(env, props, seed);
  await waitFor(() => expect(hook.result.current.status).not.toBe('loading'));
  return hook;
}

/** Runs an async action inside act() and returns what it resolved to (rethrows rejections). */
export async function call<T>(fn: () => Promise<T>): Promise<T> {
  let out!: T;
  await act(async () => {
    out = await fn();
  });
  return out;
}

export function importOf(kind: ImportKind, records: Partial<CatalogRecord>[], extra: Partial<ImportResult> = {}): ImportResult {
  return {
    kind,
    records: records.map((r, i) =>
      rec((r.id as string) ?? `${kind === 'wishlist' ? 'wishlist' : 'owned'}:csv:${i + 1}`, {
        source: kind === 'wishlist' ? 'wishlist' : 'owned',
        ...r,
      }),
    ),
    purchases: [],
    skipped: 0,
    warnings: [],
    ...extra,
  };
}

export function purchaseOf(over: Partial<FairPurchase> = {}): FairPurchase {
  return {
    id: 'imp1',
    recordId: null,
    title: 'Imported Find',
    author: '',
    publisher: '',
    language: '',
    stall: '',
    price: '',
    boughtAt: new Date(2026, 11, 17, 15, 0, 0).getTime(),
    unlisted: true,
    ...over,
  };
}

export type Api = CatalogApi;
