// Building blocks for a filter panel:
//   <FilterGroup title="Format">...</FilterGroup>   a titled block (heading + controls)
//   <FilterOptionList .../>                          a long multi-select list (publishers) with a
//                                                    search box and a 'Show all N' fold

import { Check, Search } from 'lucide-react';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { formatCount } from '../lib/format';
import { normalizeText } from '../lib/normalize';

export function FilterGroup({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="border-b border-hairline py-3 last:border-b-0">
      <h3 id={id} className="mb-1 text-sm font-bold uppercase tracking-wide text-sepia">
        {title}
      </h3>
      {children}
    </section>
  );
}

export interface FilterListOption {
  value: string;
  label: string;
  count: number;
}

export interface FilterOptionListProps {
  /** accessible name of the list, e.g. 'Publisher' */
  label: string;
  options: ReadonlyArray<FilterListOption>;
  selected: ReadonlyArray<string>;
  onChange: (selected: string[]) => void;
  /** show the search box when there are more options than this (default 10) */
  searchAbove?: number;
  /** options shown before 'Show all' (default 8); selected ones always show */
  folded?: number;
  searchLabel?: string;
}

/** Multi-select rows, 44px+ tall: a check box, the name, and its count in mono on the right. */
export function FilterOptionList({ label, options, selected, onChange, searchAbove = 10, folded = 8, searchLabel }: FilterOptionListProps) {
  const [term, setTerm] = useState('');
  const [all, setAll] = useState(false);
  const searchable = options.length > searchAbove;
  const needle = normalizeText(term);

  const visible = useMemo(() => {
    if (needle) return options.filter((o) => normalizeText(o.label).includes(needle));
    if (all || !searchable) return options;
    return options.filter((o, i) => i < folded || selected.includes(o.value));
  }, [options, needle, all, searchable, folded, selected]);

  const toggle = (value: string) => onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
  const hidden = options.length - visible.length;

  return (
    <div>
      {searchable ? (
        <div className="relative my-1">
          <Search aria-hidden="true" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sepia" />
          <input
            type="search"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            aria-label={searchLabel ?? `Search ${label.toLowerCase()}`}
            placeholder={searchLabel ?? `Search ${label.toLowerCase()}`}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
            className="block h-12 w-full rounded-lg border border-hairline-strong bg-white pl-9 pr-3 text-base text-ink focus-visible:border-navy"
          />
        </div>
      ) : null}
      <div role="group" aria-label={label} className="flex flex-col">
        {visible.map((o) => {
          const on = selected.includes(o.value);
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(o.value)}
              className={`press flex min-h-11 w-full items-center gap-3 rounded-lg px-1 py-1.5 text-left text-base leading-snug active:bg-linen ${on ? 'font-bold text-navy' : 'font-medium text-ink'}`}
            >
              <span
                aria-hidden="true"
                className={`flex size-6 shrink-0 items-center justify-center rounded border-2 ${on ? 'border-navy bg-navy text-white' : 'border-hairline-strong bg-white'}`}
              >
                {on ? <Check size={16} strokeWidth={3.5} /> : null}
              </span>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{o.label}</span>
              <span className="shrink-0 font-mono tabular text-[0.875rem] font-medium text-sepia">{formatCount(o.count)}</span>
            </button>
          );
        })}
        {visible.length === 0 ? <p className="py-2 text-sm text-sepia">No {label.toLowerCase()} matches &ldquo;{term}&rdquo;.</p> : null}
      </div>
      {searchable && !needle && (hidden > 0 || all) ? (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          aria-expanded={all}
          className="press mt-1 min-h-11 px-1 text-base font-bold text-navy underline underline-offset-4 active:bg-navy-tint"
        >
          {all ? 'Show fewer' : `Show all ${formatCount(options.length)}`}
        </button>
      ) : null}
    </div>
  );
}
