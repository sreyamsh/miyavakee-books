// Renders long lists 50 at a time: a 'Show more' button (always) plus an optional
// IntersectionObserver that keeps loading as you scroll. Never mounts thousands of rows.
//   <PagedList items={books} getKey={(b) => b.id} renderItem={(b) => <BookCard .../>} resetKey={filterKey} />
// `resetKey` changes (query, filters) put the list back on its first page.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatCount } from '../lib/format';

export interface PagedListProps<T> {
  items: ReadonlyArray<T>;
  getKey: (item: T, index: number) => string;
  /** return the card; PagedList wraps it in an <li> */
  renderItem: (item: T, index: number) => ReactNode;
  /** default 50 */
  pageSize?: number;
  /** change it to go back to the first page */
  resetKey?: string | number;
  /** also load the next page when the end scrolls into view */
  autoLoad?: boolean;
  /** accessible name of the list */
  label?: string;
  /** classes for the <ul>; default is a 12px-gap column */
  className?: string;
}

export function PagedList<T>({
  items,
  getKey,
  renderItem,
  pageSize = 50,
  resetKey,
  autoLoad = false,
  label,
  className = 'flex flex-col gap-3',
}: PagedListProps<T>) {
  const [state, setState] = useState({ key: resetKey, count: pageSize });
  let count = state.count;
  if (state.key !== resetKey) {
    count = pageSize;
    setState({ key: resetKey, count: pageSize });
  }
  const shown = Math.min(count, items.length);
  const remaining = items.length - shown;
  const sentinel = useRef<HTMLDivElement>(null);

  const more = () => setState((s) => ({ key: s.key, count: Math.min(items.length, s.count + pageSize) }));

  useEffect(() => {
    const el = sentinel.current;
    if (!autoLoad || !el || remaining <= 0 || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setState((s) => ({ key: s.key, count: Math.min(items.length, s.count + pageSize) }));
      },
      { rootMargin: '600px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [autoLoad, remaining, shown, items.length, pageSize]);

  return (
    <>
      <ul aria-label={label} className={className}>
        {items.slice(0, shown).map((item, i) => (
          <li key={getKey(item, i)}>{renderItem(item, i)}</li>
        ))}
      </ul>
      {remaining > 0 ? (
        <>
          <div ref={sentinel} aria-hidden="true" className="h-px" />
          <button
            type="button"
            onClick={more}
            className="press mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-lg border border-hairline-strong bg-paper px-4 text-base font-bold text-navy active:bg-linen"
          >
            Show {formatCount(Math.min(pageSize, remaining))} more
            <span className="font-mono tabular text-[0.875rem] font-medium text-sepia">{formatCount(remaining)} left</span>
          </button>
        </>
      ) : null}
    </>
  );
}
