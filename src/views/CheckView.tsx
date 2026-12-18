// THE primary screen: type a few letters at a stall, read the verdict in one glance.
//   Already Owned - Do not buy  >  Bought Today - In your bag  >  On Your Wishlist - Safe to buy
// A wishlist book that resembles something owned says 'Possible Duplicate in Library' first.
// The query lives in the App (optional props) so it survives switching tabs.

import { Keyboard, PackagePlus, SearchX } from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { LoadingState } from '../components/LoadingState';
import { PagedList } from '../components/PagedList';
import { StickyToolbar } from '../components/StickyToolbar';
import { useToast } from '../components/Toast';
import { VerdictBanner } from '../components/VerdictBanner';
import { haptic } from '../components/viewport';
import { truncate } from '../lib/format';
import { checkQuery, warmSearch } from '../lib/search';
import { useCatalog } from '../state';
import type { FairPurchase, SearchHit, UnlistedDraft } from '../types';
import {
  buildCheckModel,
  hasExactEntry,
  keepOrder,
  queryHint,
  slotOrder,
  summarySegments,
  type CheckModel,
  type Entry,
} from './check/checkModel';
import { HaulSummary, LibraryStats } from './check/HaulSummary';
import { entryKey, EntryCard } from './check/ResultCards';
import { SearchField } from './check/SearchField';
import { LogUnlistedSheet, StallPriceSheet } from './check/Sheets';
import { VerdictSummary } from './check/VerdictSummary';

export interface CheckViewProps {
  /** controlled query (the App keeps it so it survives tab switches); omit to keep it inside */
  query?: string;
  onQueryChange?: (query: string) => void;
}

type Sheet = { kind: 'unlisted' } | { kind: 'note'; id: string } | null;

const HINTS = ['cricus', 'sutayev', 'manchi'];
const PAGE = 10;

function messageOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.';
}

export default function CheckView({ query: controlled, onQueryChange }: CheckViewProps = {}) {
  const { status, error, index, byId, fair, stats, markBought, undoPurchase, logUnlisted, updatePurchase } = useCatalog();
  const toast = useToast();
  const [inner, setInner] = useState('');
  const query = controlled ?? inner;
  const setQuery = onQueryChange ?? setInner;
  const deferred = useDeferredValue(query);
  const trimmed = deferred.trim();
  const ready = status === 'ready';
  const [sheet, setSheet] = useState<Sheet>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const marking = useRef(new Set<string>());
  /** where each entry sat when this query's results first appeared; Mark Bought flips a card in place */
  const placed = useRef<{ query: string; slots: Map<string, number> } | null>(null);

  // desktop only: start with the cursor in the box (on a phone that would raise the keyboard at launch)
  useEffect(() => {
    if (typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 48rem)').matches) inputRef.current?.focus();
  }, []);

  // build the typo-net while the phone is idle, so the first mistyped search is as fast as the rest
  useEffect(() => {
    if (!ready) return;
    const warm = () => warmSearch(index);
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(warm, { timeout: 4000 });
      return () => cancelIdleCallback(id);
    }
    const t = setTimeout(warm, 1500);
    return () => clearTimeout(t);
  }, [ready, index]);

  const model = useMemo((): CheckModel | null => {
    if (!ready || !trimmed) {
      placed.current = null;
      return null;
    }
    const m = buildCheckModel(checkQuery(index, trimmed, fair), byId);
    if (placed.current?.query !== trimmed) placed.current = { query: trimmed, slots: slotOrder(m.entries) };
    return { ...m, entries: keepOrder(m.entries, placed.current.slots) };
  }, [ready, trimmed, index, fair, byId]);
  const hint = queryHint(trimmed);

  const undo = useCallback(
    async (purchase: FairPurchase, quiet = false) => {
      haptic();
      try {
        await undoPurchase(purchase.id);
        if (!quiet) toast.show({ message: `Removed from your bag: ${truncate(purchase.title)}` });
      } catch (e) {
        toast.show({ message: messageOf(e), tone: 'error' });
      }
    },
    [undoPurchase, toast],
  );

  const announceBought = useCallback(
    (purchase: FairPurchase) => {
      toast.show({
        message: `In your bag: ${truncate(purchase.title)}`,
        action: { label: 'Undo', onClick: () => void undo(purchase, true) },
        secondaryAction: { label: 'Add stall / price', onClick: () => setSheet({ kind: 'note', id: purchase.id }) },
      });
    },
    [toast, undo],
  );

  const mark = useCallback(
    async (hit: SearchHit) => {
      const id = hit.record.id;
      if (marking.current.has(id)) return;
      marking.current.add(id);
      haptic();
      try {
        announceBought(await markBought(id));
      } catch (e) {
        toast.show({ message: messageOf(e), tone: 'error' });
      } finally {
        marking.current.delete(id);
      }
    },
    [markBought, announceBought, toast],
  );

  const saveUnlisted = useCallback(
    async (draft: UnlistedDraft) => {
      haptic();
      const purchase = await logUnlisted(draft);
      setSheet(null);
      setQuery(purchase.title);
      announceBought(purchase);
    },
    [logUnlisted, announceBought, setQuery],
  );

  const noteTarget = sheet?.kind === 'note' ? fair.find((p) => p.id === sheet.id) : undefined;
  const openNote = useCallback((p: FairPurchase) => setSheet({ kind: 'note', id: p.id }), []);
  const renderEntry = (e: Entry) => <EntryCard entry={e} onMark={mark} onUndo={(p) => void undo(p)} onEditNote={openNote} />;
  const renderGuess = (e: Entry) => <EntryCard guess entry={e} onMark={mark} onUndo={(p) => void undo(p)} onEditNote={openNote} />;

  let body;
  if (status === 'error') {
    body = (
      <EmptyState
        tone="caution"
        icon={<SearchX size={36} />}
        title="The library would not open"
        description={error ?? 'Reload the page to try again.'}
        action={<Button onClick={() => window.location.reload()}>Reload</Button>}
      />
    );
  } else if (!ready) {
    body = <LoadingState />;
  } else if (!trimmed) {
    body = (
      <div className="flex flex-col gap-5">
        <LibraryStats stats={stats} />
        <section aria-label="Try a search">
          <p className="text-base text-sepia">Type part of a title, author or publisher. Rough spelling is fine. Try:</p>
          <div className="-ml-2 flex flex-wrap">
            {HINTS.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => {
                  setQuery(h);
                  inputRef.current?.focus();
                }}
                className="press min-h-11 px-2 font-mono text-base font-semibold text-navy underline underline-offset-4 active:bg-navy-tint"
              >
                {h}
              </button>
            ))}
          </div>
        </section>
        <div className="lg:hidden">
          <HaulSummary fair={fair} stats={stats} onUndo={(p) => void undo(p)} />
        </div>
      </div>
    );
  } else if (model && model.entries.length > 0 && !(hint === 'short' && !hasExactEntry(model.entries))) {
    body = (
      <div>
        <VerdictSummary segments={summarySegments(model.counts)} />
        <PagedList
          label="Matches"
          items={model.entries}
          pageSize={PAGE}
          resetKey={trimmed}
          getKey={entryKey}
          renderItem={renderEntry}
          className="flex flex-col gap-4"
        />
        <div className="mt-4 flex flex-col gap-2 border-t border-hairline pt-3">
          <p className="text-sm text-sepia">Holding a book that is not here?</p>
          <Button variant="secondary" icon={<PackagePlus size={22} />} onClick={() => setSheet({ kind: 'unlisted' })}>
            Log Unlisted Purchase
          </Button>
        </div>
      </div>
    );
  } else if (hint) {
    body = (
      <section role="status" aria-label="Keep typing" className="rounded-xl border border-hairline-strong bg-linen px-4 py-4">
        <p className="flex items-center gap-2 font-display text-lg font-semibold">
          <Keyboard aria-hidden="true" size={22} className="shrink-0 text-navy" />
          {hint === 'short' ? 'Keep typing' : 'Type the title in English letters'}
        </p>
        <p className="mt-1 text-base leading-snug text-ink/80">
          {hint === 'short'
            ? 'One or two letters match too many books to give an honest answer. Type at least three.'
            : 'Every list here is spelled in English letters, for example nene buddigane unta. A title in Telugu or Hindi script cannot be matched, so there is no verdict yet.'}
        </p>
        {hint === 'script' ? (
          <div className="mt-3">
            <Button size="lg" variant="secondary" icon={<PackagePlus size={22} />} onClick={() => setSheet({ kind: 'unlisted' })}>
              Log Unlisted Purchase
            </Button>
          </div>
        ) : null}
      </section>
    );
  } else if (model) {
    body = (
      <div>
        <section role="status" aria-label="No match" className="overflow-hidden rounded-xl border border-hairline-strong bg-linen">
          <VerdictBanner variant="none" label="Not in your library or wishlist" />
          <div className="flex flex-col gap-3 px-4 pb-4 pt-3">
            <p className="text-base leading-snug text-ink/80">
              Nothing close to &ldquo;<span className="font-semibold [overflow-wrap:anywhere]">{trimmed}</span>&rdquo;. Check the spelling, or log it if you buy it.
            </p>
            <Button size="lg" icon={<PackagePlus size={22} />} onClick={() => setSheet({ kind: 'unlisted' })}>
              Log Unlisted Purchase
            </Button>
          </div>
        </section>
        {model.guesses.length > 0 ? (
          <section aria-label="Closest guesses" className="mt-6">
            <h2 className="font-display text-lg font-semibold">Closest guesses</h2>
            <p className="pb-2 text-sm text-sepia">Not exact matches. Check before you decide.</p>
            <PagedList
              items={model.guesses}
              pageSize={PAGE}
              resetKey={trimmed}
              getKey={entryKey}
              renderItem={renderGuess}
              className="flex flex-col gap-4"
            />
          </section>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <StickyToolbar>
        <div className="md:max-w-2xl">
          <SearchField value={query} onChange={setQuery} inputRef={inputRef} />
        </div>
      </StickyToolbar>
      <div className="pt-3 lg:grid lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start lg:gap-8">
        <div className="min-w-0">{body}</div>
        {ready ? (
          <aside className="hidden lg:block">
            <HaulSummary fair={fair} stats={stats} onUndo={(p) => void undo(p)} />
          </aside>
        ) : null}
      </div>
      {sheet?.kind === 'unlisted' ? (
        <LogUnlistedSheet initialTitle={query} onSave={saveUnlisted} onClose={() => setSheet(null)} />
      ) : null}
      {noteTarget ? (
        <StallPriceSheet
          purchase={noteTarget}
          onSave={async (patch) => {
            await updatePurchase(noteTarget.id, patch);
            setSheet(null);
            toast.show({ message: 'Stall and price saved' });
          }}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </>
  );
}
