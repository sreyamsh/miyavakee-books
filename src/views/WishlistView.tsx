// Wishlist tab: browse every 'Books to buy' title (about 2,700), narrow it with filters, mark
// books bought. Phone first: one search field + a 'Filters' button in the sticky header, big cards,
// filters in a bottom sheet. md and up: a persistent filter rail and a quick-stats header.

import { SearchX } from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { FilterButton, FilterRail, FilterSheet, useIsWide } from '../components/FilterSheet';
import { PagedList } from '../components/PagedList';
import { StatLine } from '../components/StatLine';
import { StickyToolbar } from '../components/StickyToolbar';
import { useToast } from '../components/Toast';
import { haptic } from '../components/viewport';
import { WishlistFilterPanel } from '../components/WishlistFilterPanel';
import {
  activeCount,
  buildWishlistModel,
  filterSummary,
  filterWishlist,
  NO_FILTERS,
  toSelection,
  wishlistFacets,
  type WishlistFilters,
  type WishlistItem,
} from '../components/WishlistModel';
import { WishlistRow } from '../components/WishlistRow';
import { WishlistSortToggle } from '../components/WishlistSortToggle';
import { formatCount, truncate } from '../lib/format';
import { CONFIDENT_SCORE, searchRecords } from '../lib/search';
import { useCatalog } from '../state';
import type { CatalogRecord, FairPurchase } from '../types';
import { StallPriceSheet } from './check/Sheets';
import { SearchField } from './check/SearchField';

const NO_PINS: ReadonlySet<string> = new Set();
const SEARCH_LIMIT = 3000;

function messageOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.';
}

export default function WishlistView() {
  const { index, records, byId, fair, boughtIds, stats, markBought, undoPurchase, updatePurchase } = useCatalog();
  const toast = useToast();
  const wide = useIsWide();
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query);
  const q = deferred.trim();
  const [filters, setFilters] = useState<WishlistFilters>(NO_FILTERS);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [noteId, setNoteId] = useState<string | null>(null);
  const [pins, setPins] = useState<{ key: string; ids: ReadonlySet<string> }>({ key: '', ids: NO_PINS });
  const inputRef = useRef<HTMLInputElement>(null);
  const marking = useRef(new Set<string>());

  const model = useMemo(() => buildWishlistModel(records, byId), [records, byId]);
  const facets = useMemo(() => wishlistFacets(boughtIds), [boughtIds]);
  const selection = useMemo(() => toSelection(filters), [filters]);
  const filterCount = activeCount(filters);
  const filterKey = JSON.stringify([q, filters]);
  const keyRef = useRef(filterKey);
  keyRef.current = filterKey;

  // text filter: best match first; plain A-Z when the box is empty
  const base = useMemo<ReadonlyArray<WishlistItem>>(() => {
    if (!q) return model.items;
    const out: WishlistItem[] = [];
    for (const hit of searchRecords(index, q, { sources: ['wishlist'], limit: SEARCH_LIMIT })) {
      if (hit.score < CONFIDENT_SCORE) continue;
      const item = model.byId.get(hit.record.id);
      if (item) out.push(item);
    }
    return out;
  }, [q, index, model]);

  // pins belong to one search + filter combination; a different one forgets them for good
  const pinned = pins.key === filterKey ? pins.ids : NO_PINS;
  if (pins.key !== filterKey && pins.ids.size > 0) setPins({ key: filterKey, ids: NO_PINS });
  const visible = useMemo(
    () => filterWishlist(base, facets, selection, pinned, filters.dupFirst),
    [base, facets, selection, pinned, filters.dupFirst],
  );

  // a new search or filter starts at the top of the list
  const firstKey = useRef(true);
  useEffect(() => {
    if (firstKey.current) {
      firstKey.current = false;
      return;
    }
    if (window.scrollY > 0) window.scrollTo({ top: 0 });
  }, [filterKey]);

  const pin = useCallback((id: string) => {
    setPins((s) => {
      const ids = new Set(s.key === keyRef.current ? s.ids : NO_PINS);
      ids.add(id);
      return { key: keyRef.current, ids };
    });
  }, []);

  const purchaseOf = useMemo(() => {
    const m = new Map<string, FairPurchase>();
    for (const p of fair) if (p.recordId) m.set(p.recordId, p);
    return m;
  }, [fair]);

  const undo = useCallback(
    async (purchase: FairPurchase, quiet = false) => {
      haptic();
      if (purchase.recordId) pin(purchase.recordId);
      try {
        await undoPurchase(purchase.id);
        if (!quiet) toast.show({ message: `Removed from your bag: ${truncate(purchase.title)}` });
      } catch (e) {
        toast.show({ message: messageOf(e), tone: 'error' });
      }
    },
    [undoPurchase, toast, pin],
  );

  const mark = useCallback(
    async (record: CatalogRecord) => {
      if (marking.current.has(record.id)) return;
      marking.current.add(record.id);
      haptic();
      pin(record.id);
      try {
        const purchase = await markBought(record.id);
        toast.show({
          message: `In your bag: ${truncate(purchase.title)}`,
          action: { label: 'Undo', onClick: () => void undo(purchase, true) },
          secondaryAction: { label: 'Add stall / price', onClick: () => setNoteId(purchase.id) },
        });
      } catch (e) {
        toast.show({ message: messageOf(e), tone: 'error' });
      } finally {
        marking.current.delete(record.id);
      }
    },
    [markBought, toast, undo, pin],
  );

  const openNote = useCallback((p: FairPurchase) => setNoteId(p.id), []);
  const onUndoRow = useCallback((p: FairPurchase) => void undo(p), [undo]);
  const noteTarget = noteId ? fair.find((p) => p.id === noteId) : undefined;

  // a toast would sit on top of the sheet's 'Show N books' button, so opening the sheet clears it
  const openFilters = () => {
    toast.dismiss();
    setSheetOpen(true);
  };
  const clearFilters = () => setFilters((f) => ({ ...NO_FILTERS, dupFirst: f.dupFirst }));
  const clearAll = () => {
    setQuery('');
    clearFilters();
  };

  const total = model.items.length;
  const summary = filterSummary(filters);
  const panel = <WishlistFilterPanel allItems={model.items} items={base} facets={facets} filters={filters} onChange={setFilters} />;

  let list;
  if (visible.length === 0) {
    const bagOnly = filters.status === 'bought' && !q && filterCount === 1;
    list = (
      <EmptyState
        icon={<SearchX size={36} />}
        title={bagOnly ? 'Nothing in your bag yet' : 'No wishlist books match'}
        description={bagOnly ? 'Books you mark as bought show up here.' : 'Try fewer filters or a different spelling.'}
        action={
          bagOnly ? undefined : (
            <Button variant="secondary" onClick={clearAll}>
              Clear search and filters
            </Button>
          )
        }
      />
    );
  } else {
    list = (
      <PagedList
        label="Wishlist books"
        items={visible}
        getKey={(i) => i.record.id}
        resetKey={filterKey}
        autoLoad
        className="flex flex-col gap-4"
        renderItem={(item) => (
          <WishlistRow item={item} purchase={purchaseOf.get(item.record.id)} onMark={mark} onUndo={onUndoRow} onNote={openNote} />
        )}
      />
    );
  }

  return (
    <>
      <StickyToolbar>
        <div className="flex gap-2 md:max-w-2xl">
          <div className="min-w-0 flex-1">
            <SearchField value={query} onChange={setQuery} inputRef={inputRef} label="Search wishlist" placeholder="Search wishlist" />
          </div>
          {!wide ? <FilterButton count={filterCount} onClick={openFilters} expanded={sheetOpen} /> : null}
        </div>
      </StickyToolbar>

      <div className="pt-2 md:grid md:grid-cols-[17rem_minmax(0,1fr)] md:items-start md:gap-6 md:pt-4">
        {wide ? (
          <FilterRail activeCount={filterCount} onClear={clearFilters}>
            {panel}
          </FilterRail>
        ) : null}

        <div className="min-w-0">
          <h2 className="sr-only">Wishlist</h2>
          {wide ? (
            <StatLine
              size="sm"
              className="mb-3 rounded-xl border border-hairline bg-linen py-3"
              items={[
                { label: 'on wishlist', value: total },
                { label: 'still to buy', value: stats.wishlistLeft },
                { label: 'in your bag', value: stats.bought },
                { label: 'possible duplicates', value: model.duplicates },
              ]}
            />
          ) : null}

          <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2">
            <p role="status" className="py-2 text-[0.9375rem] leading-snug text-sepia">
              <span className="font-mono tabular font-semibold text-ink">{formatCount(visible.length)}</span> of{' '}
              <span className="font-mono tabular">{formatCount(total)}</span> books
            </p>
            {model.duplicates > 0 ? (
              <WishlistSortToggle on={filters.dupFirst} count={model.duplicates} onChange={(on) => setFilters((f) => ({ ...f, dupFirst: on }))} />
            ) : null}
          </div>

          {summary.length > 0 ? (
            <div className="mb-2 flex items-center justify-between gap-2 border-y border-hairline py-0.5">
              <p className="min-w-0 text-sm leading-snug text-ink">
                <span className="text-sepia">Showing: </span>
                <span className="font-semibold">{summary.join(' · ')}</span>
              </p>
              <Button variant="quiet" onClick={clearFilters} className="min-h-11 shrink-0">
                Clear
              </Button>
            </div>
          ) : null}

          {list}
        </div>
      </div>

      {!wide ? (
        <FilterSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          resultCount={visible.length}
          activeCount={filterCount}
          onClear={clearFilters}
        >
          {panel}
        </FilterSheet>
      ) : null}

      {noteTarget ? (
        <StallPriceSheet
          purchase={noteTarget}
          onSave={async (patch) => {
            await updatePurchase(noteTarget.id, patch);
            setNoteId(null);
            toast.show({ message: 'Stall and price saved' });
          }}
          onClose={() => setNoteId(null)}
        />
      ) : null}
    </>
  );
}
