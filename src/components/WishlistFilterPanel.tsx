// The Wishlist filters: status, format, language, genre (only when the data has genres).
// Option lists come from the data (no empty options); the mono numbers are live counts for
// what each option would show given the OTHER filters. The same panel fills the phone sheet and
// the desktop rail.

import { useMemo } from 'react';
import { countFacets, facetTotals, type Facet } from './FilterModel';
import { FilterGroup, FilterOptionList, type FilterListOption } from './FilterGroup';
import { SegmentedFilter, type FilterOption } from './SegmentedFilter';
import {
  FACET,
  formatOptionLabel,
  STATUS_LABELS,
  toSelection,
  type StatusFilter,
  type WishlistFilters,
  type WishlistItem,
} from './WishlistModel';

export interface WishlistFilterPanelProps {
  /** every wishlist title: the option lists come from here, so they stay put while you type */
  allItems: ReadonlyArray<WishlistItem>;
  /** the titles matching the search text: the live counts come from here */
  items: ReadonlyArray<WishlistItem>;
  facets: ReadonlyArray<Facet<WishlistItem>>;
  filters: WishlistFilters;
  onChange: (next: WishlistFilters) => void;
}

function optionsFrom(totals: Map<string, number>, counts: Map<string, number>, label: (v: string) => string): FilterListOption[] {
  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([value]) => ({ value, label: label(value), count: counts.get(value) ?? 0 }));
}

export function WishlistFilterPanel({ allItems, items, facets, filters, onChange }: WishlistFilterPanelProps) {
  const selection = useMemo(() => toSelection(filters), [filters]);
  const counts = useMemo(() => countFacets(items, facets, selection), [items, facets, selection]);
  const totals = useMemo(() => {
    const byId = (id: string) => facets.find((f) => f.id === id)!;
    return {
      format: facetTotals(allItems, byId(FACET.format)),
      language: facetTotals(allItems, byId(FACET.language)),
      genre: facetTotals(allItems, byId(FACET.genre)),
    };
  }, [allItems, facets]);

  const statusCounts = counts[FACET.status];
  const todo = statusCounts.get('todo') ?? 0;
  const bought = statusCounts.get('bought') ?? 0;
  const status: FilterOption<StatusFilter>[] = [
    { value: 'all', label: STATUS_LABELS.all, count: todo + bought },
    { value: 'todo', label: STATUS_LABELS.todo, count: todo },
    { value: 'bought', label: STATUS_LABELS.bought, count: bought },
  ];
  const genreOptions = optionsFrom(totals.genre, counts[FACET.genre], (v) => (v === '~none' ? 'No genre' : v));
  const hasGenres = genreOptions.some((o) => o.value !== '~none');

  return (
    <div>
      <FilterGroup title="Status">
        <SegmentedFilter label="Status" variant="fill" options={status} value={filters.status} onChange={(v) => onChange({ ...filters, status: v })} />
      </FilterGroup>
      <FilterGroup title="Format">
        <FilterOptionList
          label="Format"
          options={optionsFrom(totals.format, counts[FACET.format], formatOptionLabel)}
          selected={filters.format}
          onChange={(v) => onChange({ ...filters, format: v })}
        />
      </FilterGroup>
      {totals.language.size > 1 ? (
        <FilterGroup title="Language">
          <FilterOptionList
            label="Language"
            options={optionsFrom(totals.language, counts[FACET.language], (v) => v)}
            selected={filters.language}
            onChange={(v) => onChange({ ...filters, language: v })}
          />
        </FilterGroup>
      ) : null}
      {hasGenres ? (
        <FilterGroup title="Genre">
          <FilterOptionList
            label="Genre"
            options={genreOptions}
            selected={filters.genre}
            onChange={(v) => onChange({ ...filters, genre: v })}
          />
        </FilterGroup>
      ) : null}
    </div>
  );
}
