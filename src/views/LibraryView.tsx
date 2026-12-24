// Library tab: the books you own (Books of Miyavakee), searchable and filterable, with Add,
// Edit and Delete. Books bought at this fair are listed here too, under the 'Bought at this
// fair' source. Phone first, like the rest: search + 'Filters' in the sticky header, full-width
// buttons on the cards, filters in a bottom sheet; md and up gets the filter rail.

import { Plus, SearchX } from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { activeFacetCount, matchesFacets, passesFacet, type Selection } from '../components/FilterModel';
import { FilterButton, FilterRail, FilterSheet, useIsWide } from '../components/FilterSheet';
import { LibraryBookSheet } from '../components/LibraryBookSheet';
import { LibraryDeleteSheet } from '../components/LibraryDeleteSheet';
import { LibraryFilterPanel } from '../components/LibraryFilterPanel';
import {
  activeLibraryFilters,
  buildLibraryModel,
  FACET,
  libraryFacets,
  libraryPatch,
  type LibraryItem,
} from '../components/LibraryModel';
import { LibraryRow } from '../components/LibraryRow';
import { LibraryStatsHeader } from '../components/LibraryStatsHeader';
import { PagedList } from '../components/PagedList';
import { StickyToolbar } from '../components/StickyToolbar';
import { useToast } from '../components/Toast';
import { formatCount, truncate } from '../lib/format';
import { CONFIDENT_SCORE, searchRecords } from '../lib/search';
import { useCatalog } from '../state';
import type { CatalogRecord, LibraryDraft } from '../types';
import { SearchField } from './check/SearchField';

const NO_SELECTION: Selection = {};

type Form = { mode: 'add'; title?: string } | { mode: 'edit'; book: CatalogRecord } | null;

function messageOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.';
}

export default function LibraryView() {
  const { index, records, byId, fair, addLibraryBook, updateLibraryBook, removeLibraryBook, restoreLibraryBook } = useCatalog();
  const toast = useToast();
  const wide = useIsWide();
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query);
  const q = deferred.trim();
  const [selection, setSelection] = useState<Selection>(NO_SELECTION);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [form, setForm] = useState<Form>(null);
  const [removing, setRemoving] = useState<CatalogRecord | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const lib = useMemo(() => buildLibraryModel(records, fair, byId), [records, fair, byId]);
  const filterCount = activeFacetCount(selection);
  const filterKey = JSON.stringify([q, selection]);

  // text filter: best match first; A-Z (then the fair haul) when the box is empty
  const base = useMemo<ReadonlyArray<LibraryItem>>(() => {
    if (!q) return lib.all;
    const rank = new Map<string, number>();
    const hits = searchRecords(index, q, { sources: fair.length > 0 ? undefined : ['owned'], limit: Math.max(1, index.records.length) });
    hits.forEach((h, i) => {
      if (h.score >= CONFIDENT_SCORE && !rank.has(h.record.id)) rank.set(h.record.id, i);
    });
    return lib.all.filter((i) => rank.has(i.searchKey)).sort((a, b) => rank.get(a.searchKey)! - rank.get(b.searchKey)!);
  }, [q, index, lib, fair.length]);

  const visible = useMemo(() => base.filter((i) => matchesFacets(libraryFacets, i, selection)), [base, selection]);
  // the 'y' of 'x of y books': the books in the chosen source(s), the whole library when none is chosen
  const universe = useMemo(() => {
    const origin = libraryFacets.find((f) => f.id === FACET.origin)!;
    return lib.all.reduce((n, i) => n + (passesFacet(origin, i, selection) ? 1 : 0), 0);
  }, [lib, selection]);

  // a new search or filter starts at the top of the list
  const firstKey = useRef(true);
  useEffect(() => {
    if (firstKey.current) {
      firstKey.current = false;
      return;
    }
    if (window.scrollY > 0) window.scrollTo({ top: 0 });
  }, [filterKey]);

  const saveBook = useCallback(
    async (draft: LibraryDraft) => {
      if (form?.mode === 'edit') {
        const patch = libraryPatch(form.book, draft);
        // the book as this sheet opened with it goes along, so a sync since then is not overwritten
        if (Object.keys(patch).length > 0) await updateLibraryBook(form.book.id, patch, form.book);
        setForm(null);
        toast.show({ message: `Saved: ${truncate(draft.title.trim() || form.book.title)}` });
        return;
      }
      const added = await addLibraryBook(draft);
      setForm(null);
      toast.show({
        message: `Added to your library: ${truncate(added.title)}`,
        action: {
          label: 'Show it',
          onClick: () => {
            setSelection(NO_SELECTION);
            setQuery(added.title);
          },
        },
      });
    },
    [form, addLibraryBook, updateLibraryBook, toast],
  );

  const restore = useCallback(
    async (book: CatalogRecord) => {
      try {
        const back = await restoreLibraryBook(book);
        toast.show({ message: `Back in your library: ${truncate(back.title)}` });
      } catch (e) {
        toast.show({ message: messageOf(e), tone: 'error' });
      }
    },
    [restoreLibraryBook, toast],
  );

  const confirmRemove = useCallback(async () => {
    if (!removing) return;
    const book = removing;
    await removeLibraryBook(book.id, book);
    setRemoving(null);
    toast.show({
      message: `Removed: ${truncate(book.title)}`,
      action: { label: 'Undo', onClick: () => void restore(book) },
      durationMs: 8000,
    });
  }, [removing, removeLibraryBook, toast, restore]);

  // a toast would sit on top of a sheet's footer buttons, so any open sheet clears it first
  const openForm = useCallback(
    (next: Form) => {
      toast.dismiss();
      setForm(next);
    },
    [toast],
  );
  const onEdit = useCallback((book: CatalogRecord) => openForm({ mode: 'edit', book }), [openForm]);
  const onDelete = useCallback(
    (book: CatalogRecord) => {
      toast.dismiss();
      setRemoving(book);
    },
    [toast],
  );
  const openFilters = () => {
    toast.dismiss();
    setSheetOpen(true);
  };

  const clearFilters = () => setSelection(NO_SELECTION);
  const clearAll = () => {
    setQuery('');
    clearFilters();
  };
  const owned = lib.owned.length;
  const summary = activeLibraryFilters(selection);
  const panel = <LibraryFilterPanel allItems={lib.all} items={base} selection={selection} onChange={setSelection} />;
  const addButton = (
    <Button size="lg" icon={<Plus size={22} />} onClick={() => openForm({ mode: 'add' })}>
      Add book
    </Button>
  );

  let list;
  if (visible.length === 0) {
    const empty = owned === 0 && !q && filterCount === 0;
    list = (
      <EmptyState
        icon={<SearchX size={36} />}
        title={empty ? 'Your library is empty' : 'No books match'}
        description={empty ? 'Add the first book, or restore a backup.' : 'Try fewer filters or a different spelling.'}
        action={
          empty ? undefined : (
            <div className="flex flex-col gap-2">
              {q ? (
                <Button icon={<Plus size={22} />} onClick={() => openForm({ mode: 'add', title: query })}>
                  Add this book
                </Button>
              ) : null}
              <Button variant="secondary" onClick={clearAll}>
                Clear search and filters
              </Button>
            </div>
          )
        }
      />
    );
  } else {
    list = (
      <PagedList
        label="Library books"
        items={visible}
        getKey={(i) => i.key}
        resetKey={filterKey}
        autoLoad
        className="flex flex-col gap-4"
        renderItem={(item) => <LibraryRow item={item} onEdit={onEdit} onDelete={onDelete} />}
      />
    );
  }

  return (
    <>
      <StickyToolbar>
        <div className="flex gap-2 md:max-w-2xl">
          <div className="min-w-0 flex-1">
            <SearchField value={query} onChange={setQuery} inputRef={inputRef} label="Search library" placeholder="Search library" />
          </div>
          {!wide ? <FilterButton count={filterCount} onClick={openFilters} expanded={sheetOpen} /> : null}
        </div>
      </StickyToolbar>

      <div className="pt-3 md:grid md:grid-cols-[17rem_minmax(0,1fr)] md:items-start md:gap-6 md:pt-4">
        {wide ? (
          <FilterRail activeCount={filterCount} onClear={clearFilters}>
            {panel}
          </FilterRail>
        ) : null}

        <div className="min-w-0">
          <h2 className="sr-only">Library</h2>
          <div className="flex flex-col gap-3 md:flex-row md:items-stretch md:gap-4">
            {/* the totals step aside while searching or filtering, so the results start right under the header */}
            {!q && filterCount === 0 ? (
              <div className="md:flex-1">
                <LibraryStatsHeader titles={owned} copies={lib.copies} languages={lib.languages} />
              </div>
            ) : null}
            <div className="md:w-48 md:shrink-0 md:self-center">{addButton}</div>
          </div>

          <p role="status" className="pb-1 pt-3 text-[0.9375rem] leading-snug text-sepia">
            <span className="font-mono tabular font-semibold text-ink">{formatCount(visible.length)}</span> of{' '}
            <span className="font-mono tabular">{formatCount(universe)}</span> {universe === 1 ? 'book' : 'books'}
          </p>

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
        <FilterSheet open={sheetOpen} onClose={() => setSheetOpen(false)} resultCount={visible.length} activeCount={filterCount} onClear={clearFilters}>
          {panel}
        </FilterSheet>
      ) : null}

      {form ? (
        <LibraryBookSheet
          key={form.mode === 'edit' ? form.book.id : 'add'}
          book={form.mode === 'edit' ? form.book : undefined}
          initialTitle={form.mode === 'add' ? form.title : undefined}
          publishers={lib.publishers}
          onSave={saveBook}
          onClose={() => setForm(null)}
        />
      ) : null}
      {removing ? <LibraryDeleteSheet book={removing} onConfirm={confirmRemove} onClose={() => setRemoving(null)} /> : null}
    </>
  );
}
