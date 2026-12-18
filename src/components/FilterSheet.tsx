// How filters are presented. Phone: a 'Filters (n)' button beside the search field opens a bottom
// sheet whose big footer button shows the live result count ('Show 312 books'), so one thumb tap
// closes it. md and up: the same panel sits permanently in a left rail.
// Only ONE of the two is mounted at a time (useIsWide), so the controls never exist twice.

import { SlidersHorizontal } from 'lucide-react';
import { useSyncExternalStore, type ReactNode } from 'react';
import { formatCount } from '../lib/format';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';

const WIDE_QUERY = '(min-width: 48rem)';

function subscribeWide(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => undefined;
  const mq = window.matchMedia(WIDE_QUERY);
  mq.addEventListener?.('change', onChange);
  return () => mq.removeEventListener?.('change', onChange);
}

function wideNow(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(WIDE_QUERY).matches;
}

/** True from the md breakpoint up (tablet / laptop). The phone layout is the default. */
export function useIsWide(): boolean {
  return useSyncExternalStore(subscribeWide, wideNow, () => false);
}

export interface FilterButtonProps {
  /** how many filter groups are narrowing the list right now */
  count: number;
  onClick: () => void;
  expanded?: boolean;
}

/** 48px square-ish button for the sticky toolbar. Icon + count always; the word 'Filters' unless the screen is tiny. */
export function FilterButton({ count, onClick, expanded }: FilterButtonProps) {
  const active = count > 0;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      aria-label={active ? `Filters (${count})` : 'Filters'}
      className={`press flex h-12 min-w-12 shrink-0 items-center justify-center gap-1.5 rounded-xl border-2 px-3 text-[0.9375rem] font-bold leading-none ${
        active ? 'border-navy bg-navy text-white active:bg-navy-deep' : 'border-hairline-strong bg-white text-navy active:bg-navy-tint'
      }`}
    >
      <SlidersHorizontal aria-hidden="true" size={22} />
      {/* the word steps aside on small phones once a count needs the room, so the search field stays wide */}
      <span aria-hidden="true" className={active ? 'hidden min-[26rem]:inline' : 'hidden min-[21rem]:inline'}>
        Filters
      </span>
      {active ? (
        <span aria-hidden="true" className="font-mono tabular">
          {`(${count})`}
        </span>
      ) : null}
    </button>
  );
}

export interface FilterSheetProps {
  open: boolean;
  onClose: () => void;
  /** results with the current filters, shown in the footer button */
  resultCount: number;
  /** singular / plural noun for the footer button (default 'book' / 'books') */
  noun?: [string, string];
  activeCount: number;
  onClear: () => void;
  children: ReactNode;
}

/** The phone presentation: a bottom sheet with Clear all + 'Show N books' in the thumb zone. */
export function FilterSheet({ open, onClose, resultCount, noun = ['book', 'books'], activeCount, onClear, children }: FilterSheetProps) {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Filters"
      footer={
        <div className="flex gap-2">
          {activeCount > 0 ? (
            <Button size="lg" variant="secondary" className="flex-1" onClick={onClear}>
              Clear all
            </Button>
          ) : null}
          <Button size="lg" className="flex-[2]" onClick={onClose}>
            {resultCount === 0 ? 'No books match' : `Show ${formatCount(resultCount)} ${resultCount === 1 ? noun[0] : noun[1]}`}
          </Button>
        </div>
      }
    >
      {children}
    </BottomSheet>
  );
}

export interface FilterRailProps {
  activeCount: number;
  onClear: () => void;
  children: ReactNode;
}

/** The desktop presentation: a persistent rail that scrolls on its own when it is taller than the window. */
export function FilterRail({ activeCount, onClear, children }: FilterRailProps) {
  return (
    <aside aria-label="Filters" className="sticky top-28 max-h-[calc(100dvh-8rem)] overflow-y-auto overscroll-contain pb-6 pr-1">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-semibold">Filters</h2>
        {activeCount > 0 ? (
          <Button variant="quiet" onClick={onClear} className="min-h-11">
            Clear all
          </Button>
        ) : null}
      </div>
      {children}
    </aside>
  );
}
