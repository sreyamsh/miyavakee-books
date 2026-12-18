// The Library filters: source (incl. 'Bought at this fair'), language, age group, publisher.
// Same panel in the phone sheet and the desktop rail. Option lists come from the data; the mono
// numbers are live counts given the other filters. Publishers get a searchable, folded list.

import { useMemo } from 'react';
import { AGE_LABELS } from '../lib/labels';
import { countFacets, facetTotals, withFacet, type Selection } from './FilterModel';
import { FilterGroup, FilterOptionList, type FilterListOption } from './FilterGroup';
import {
  ageLabel,
  FACET,
  languageLabel,
  libraryFacets,
  NO_VALUE,
  ORIGIN_ORDER,
  originLabel,
  publisherLabel,
  type LibraryItem,
} from './LibraryModel';

export interface LibraryFilterPanelProps {
  /** every library item (owned + fair): the option lists come from here */
  allItems: ReadonlyArray<LibraryItem>;
  /** the items matching the search text: the live counts come from here */
  items: ReadonlyArray<LibraryItem>;
  selection: Selection;
  onChange: (next: Selection) => void;
}

const AGE_ORDER = ['B', 'K', 'M', 'T', 'A', 'C', NO_VALUE];

function ordered(values: string[], order: string[]): string[] {
  return [...values].sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || (a < b ? -1 : 1);
  });
}

export function LibraryFilterPanel({ allItems, items, selection, onChange }: LibraryFilterPanelProps) {
  const counts = useMemo(() => countFacets(items, libraryFacets, selection), [items, selection]);
  const totals = useMemo(() => {
    const t: Record<string, Map<string, number>> = {};
    for (const f of libraryFacets) t[f.id] = facetTotals(allItems, f);
    return t;
  }, [allItems]);
  // the library's own values (fair-only values show up only while they have something to show)
  const ownedTotals = useMemo(() => {
    const t: Record<string, Map<string, number>> = {};
    const owned = allItems.filter((i) => i.kind === 'owned');
    for (const f of libraryFacets) t[f.id] = facetTotals(owned, f);
    return t;
  }, [allItems]);

  const options = (facet: string, label: (v: string) => string, sort: (values: string[]) => string[]): FilterListOption[] => {
    const selected = selection[facet] ?? [];
    const values = [...totals[facet].keys()].filter((v) => ownedTotals[facet].has(v) || (counts[facet].get(v) ?? 0) > 0 || selected.includes(v));
    return sort(values).map((value) => ({ value, label: label(value), count: counts[facet].get(value) ?? 0 }));
  };
  const byCount = (facet: string) => (values: string[]) =>
    [...values].sort((a, b) => (totals[facet].get(b) ?? 0) - (totals[facet].get(a) ?? 0) || (a < b ? -1 : 1));

  const set = (facet: string) => (values: string[]) => onChange(withFacet(selection, facet, values));
  const originOptions = options(FACET.origin, originLabel, (v) => ordered(v, ORIGIN_ORDER));
  const languageOptions = options(FACET.language, languageLabel, byCount(FACET.language));
  const ageOptions = options(FACET.age, ageLabel, (v) => ordered(v, AGE_ORDER));
  const publisherOptions = options(FACET.publisher, publisherLabel, byCount(FACET.publisher));

  return (
    <div>
      {originOptions.length > 1 ? (
        <FilterGroup title="Source">
          <FilterOptionList label="Source" options={originOptions} selected={selection[FACET.origin] ?? []} onChange={set(FACET.origin)} />
        </FilterGroup>
      ) : null}
      {languageOptions.length > 1 ? (
        <FilterGroup title="Language">
          <FilterOptionList label="Language" options={languageOptions} selected={selection[FACET.language] ?? []} onChange={set(FACET.language)} />
        </FilterGroup>
      ) : null}
      <FilterGroup title="Age group">
        <FilterOptionList
          label="Age group"
          options={ageOptions.map((o) => ({ ...o, label: o.value === NO_VALUE ? o.label : (AGE_LABELS as Record<string, string>)[o.value] ?? o.label }))}
          selected={selection[FACET.age] ?? []}
          onChange={set(FACET.age)}
        />
      </FilterGroup>
      {publisherOptions.length > 0 ? (
        <FilterGroup title="Publisher">
          <FilterOptionList
            label="Publisher"
            searchLabel="Search publishers"
            options={publisherOptions}
            selected={selection[FACET.publisher] ?? []}
            onChange={set(FACET.publisher)}
          />
        </FilterGroup>
      ) : null}
    </div>
  );
}
