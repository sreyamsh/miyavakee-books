import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { openMemoryStore, openStore as openDefaultStore, type OpenedStore } from '../lib/db';
import { buildIndex } from '../lib/search';
import { sameBooks } from '../lib/sync/books';
import { viewBooks } from '../lib/sync/engine';
import type { SheetBook, SyncDoc } from '../lib/sync/types';
import type { CatalogSeed } from '../types';
import { CatalogContext, type CatalogApi } from './catalogContext';
import { CatalogController } from './controller';
import {
  boughtIdSet,
  computeStats,
  effectiveRecords,
  EMPTY_RECORDS,
  emptyState,
  foldOwned,
  stateFromSnapshot,
  type PersistedState,
} from './overlay';
import { useSheetSync } from './useSheetSync';

/** Code-split: the ~1 MB seed is only fetched when the provider mounts. */
async function defaultLoadSeed(): Promise<CatalogSeed> {
  const mod = await import('../data/catalog.json');
  return ((mod as { default?: unknown }).default ?? mod) as unknown as CatalogSeed;
}

export interface CatalogProviderProps {
  children: ReactNode;
  /** test seam: where the seed catalog comes from (read once, at mount) */
  loadSeed?: () => Promise<CatalogSeed>;
  /** test seam: how the local store is opened (read once, at mount) */
  openStore?: () => Promise<OpenedStore>;
  now?: () => number;
  newId?: () => string;
}

type Boot =
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | { status: 'ready'; seed: CatalogSeed };

const LOADING: Boot = { status: 'loading' };

function messageOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message : String(e);
}

/** The synced owned library, or null. The same array while its content is, so no index rebuild. */
function useSyncedBooks(sync: SyncDoc | null): SheetBook[] | null {
  const last = useRef<SheetBook[] | null>(null);
  return useMemo(() => {
    const next = sync ? viewBooks(sync) : null;
    if (!next || !last.current || !sameBooks(last.current, next)) last.current = next;
    return last.current;
  }, [sync]);
}

export function CatalogProvider({ children, loadSeed, openStore, now, newId }: CatalogProviderProps) {
  const [boot, setBoot] = useState<Boot>(LOADING);
  const [state, setState] = useState<PersistedState>(emptyState);
  const [persistent, setPersistent] = useState(true);
  const [writeError, setWriteError] = useState<string | null>(null);

  // Everything configurable is read once; the controller outlives re-renders.
  const [controller] = useState(() => new CatalogController({ onState: setState, onWriteError: setWriteError, now, newId }));
  const [loaders] = useState(() => ({ loadSeed: loadSeed ?? defaultLoadSeed, openStore: openStore ?? openDefaultStore }));

  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      const settle = <T,>(make: () => Promise<T>) => Promise.resolve().then(make); // sync throws become rejections
      const [stored, seeded] = await Promise.allSettled([settle(loaders.openStore), settle(loaders.loadSeed)]);
      let opened: OpenedStore | null = stored.status === 'fulfilled' ? stored.value : null;
      if (cancelled) {
        opened?.store.close();
        return;
      }
      if (seeded.status === 'rejected') {
        opened?.store.close();
        setBoot({ status: 'error', error: `Could not load the book catalog: ${messageOf(seeded.reason)}` });
        return;
      }
      opened ??= await openMemoryStore(messageOf((stored as PromiseRejectedResult).reason));
      if (cancelled) {
        opened.store.close();
        return;
      }
      const initial = stateFromSnapshot(opened.snapshot);
      controller.attach(opened.store, seeded.value, initial);
      // one batch -> one render -> one index build
      setState(initial);
      setPersistent(opened.store.persistent);
      setBoot({ status: 'ready', seed: seeded.value });
    };
    boot().catch((e) => {
      if (!cancelled) setBoot({ status: 'error', error: `Could not start the app: ${messageOf(e)}` });
    });
    return () => {
      cancelled = true;
      controller.detach();
    };
  }, [controller, loaders]);

  const dismissWriteError = useCallback(() => setWriteError(null), []);

  const seed = boot.status === 'ready' ? boot.seed : null;
  const owned = useSyncedBooks(state.sync);
  const records = useMemo(
    () => (seed ? effectiveRecords(seed, owned ? foldOwned(state.overlay, owned) : state.overlay, state.additions) : EMPTY_RECORDS),
    // `fair` is deliberately absent: marking a book bought must not rebuild the catalog or its index.
    [seed, owned, state.overlay, state.additions],
  );
  const index = useMemo(() => buildIndex(records), [records]);
  const boughtIds = useMemo(() => boughtIdSet(state.fair), [state.fair]);
  const stats = useMemo(() => computeStats(records, state.fair, boughtIds), [records, state.fair, boughtIds]);
  const sheet = useSheetSync(controller, state.sync, state.config, boot.status === 'ready');

  const api = useMemo<CatalogApi>(
    () => ({
      status: boot.status,
      error: boot.status === 'error' ? boot.error : undefined,
      persistent,
      writeError,
      dismissWriteError,
      records,
      index,
      byId: index.byId,
      fair: state.fair,
      boughtIds,
      stats,
      markBought: controller.markBought,
      logUnlisted: controller.logUnlisted,
      undoPurchase: controller.undoPurchase,
      updatePurchase: controller.updatePurchase,
      addLibraryBook: controller.addLibraryBook,
      updateLibraryBook: controller.updateLibraryBook,
      removeLibraryBook: controller.removeLibraryBook,
      restoreLibraryBook: controller.restoreLibraryBook,
      applyImport: controller.applyImport,
      clearFair: controller.clearFair,
      exportBackupJson: controller.exportBackupJson,
      restoreBackupJson: controller.restoreBackupJson,
      resetToSeed: controller.resetToSeed,
      sheet,
    }),
    [boot, persistent, writeError, dismissWriteError, records, index, state.fair, boughtIds, stats, sheet, controller],
  );

  return <CatalogContext.Provider value={api}>{children}</CatalogContext.Provider>;
}
