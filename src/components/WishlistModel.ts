// Pure logic of the Wishlist tab: the sorted list, its filters and the narrowing rules.

import { formatLabel } from '../lib/labels';
import { normalizeText } from '../lib/normalize';
import type { CatalogRecord } from '../types';
import { overlapsOf, type Overlap } from '../views/check/checkModel';
import { activeFacetCount, matchesFacets, withFacet, type Facet, type Selection } from './FilterModel';

export interface WishlistItem {
  record: CatalogRecord;
  /** lower-case title used for the A-Z order */
  sortKey: string;
  /** owned books this wishlist title resembles (empty = no caution) */
  overlaps: Overlap[];
}

export interface WishlistModel {
  /** every wishlist title, A-Z */
  items: WishlistItem[];
  byId: Map<string, WishlistItem>;
  /** titles that carry a 'Possible Duplicate in Library' caution */
  duplicates: number;
}

export function buildWishlistModel(records: ReadonlyArray<CatalogRecord>, byId: ReadonlyMap<string, CatalogRecord>): WishlistModel {
  const items: WishlistItem[] = [];
  for (const record of records) {
    if (record.source !== 'wishlist') continue;
    items.push({ record, sortKey: normalizeText(record.title) || record.title.toLowerCase(), overlaps: overlapsOf(record, byId) });
  }
  items.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : a.record.id < b.record.id ? -1 : 1));
  return {
    items,
    byId: new Map(items.map((i) => [i.record.id, i])),
    duplicates: items.reduce((n, i) => n + (i.overlaps.length > 0 ? 1 : 0), 0),
  };
}

// ---------- filters ----------

export type StatusFilter = 'all' | 'todo' | 'bought';

export interface WishlistFilters {
  status: StatusFilter;
  format: string[];
  language: string[];
  genre: string[];
  /** sort the 'Possible Duplicate in Library' titles to the top (to clean the list up) */
  dupFirst: boolean;
}

export const NO_FILTERS: WishlistFilters = { status: 'all', format: [], language: [], genre: [], dupFirst: false };

/** Facet value for the one title with no format. */
export const NO_FORMAT = '~none';

export const FACET = { status: 'status', format: 'format', language: 'language', genre: 'genre' } as const;

export function wishlistFacets(boughtIds: ReadonlySet<string>): Facet<WishlistItem>[] {
  return [
    { id: FACET.status, values: (i) => (boughtIds.has(i.record.id) ? 'bought' : 'todo') },
    { id: FACET.format, values: (i) => i.record.bookFormat || NO_FORMAT },
    { id: FACET.language, values: (i) => String(i.record.language || 'Unknown') },
    { id: FACET.genre, values: (i) => i.record.genre || '~none' },
  ];
}

export function toSelection(f: WishlistFilters): Selection {
  let s: Selection = {};
  if (f.status !== 'all') s = withFacet(s, FACET.status, [f.status]);
  s = withFacet(s, FACET.format, f.format);
  s = withFacet(s, FACET.language, f.language);
  s = withFacet(s, FACET.genre, f.genre);
  return s;
}

/** How many filter groups narrow the list ('Filters (n)'). The sort toggle is not a filter. */
export function activeCount(f: WishlistFilters): number {
  return activeFacetCount(toSelection(f));
}

export function formatOptionLabel(value: string): string {
  return value === NO_FORMAT ? 'Format not listed' : formatLabel(value);
}

export const STATUS_LABELS: Record<StatusFilter, string> = { all: 'All', todo: 'To buy', bought: 'Bought' };

/** The text of the 'Showing: ...' line, one short phrase per active filter. */
export function filterSummary(f: WishlistFilters): string[] {
  const parts: string[] = [];
  if (f.status !== 'all') parts.push(STATUS_LABELS[f.status]);
  parts.push(...f.format.map(formatOptionLabel));
  parts.push(...f.language);
  parts.push(...f.genre.map((g) => (g === '~none' ? 'No genre' : g)));
  return parts;
}

/**
 * The list on screen. `pinned` are titles whose bought state the user just changed: they stay
 * where they are even if the status filter would now hide them, so the rows below never jump
 * under the thumb (a double tap must never mark the NEXT book).
 */
export function filterWishlist(
  base: ReadonlyArray<WishlistItem>,
  facets: ReadonlyArray<Facet<WishlistItem>>,
  selection: Selection,
  pinned: ReadonlySet<string>,
  dupFirst: boolean,
): WishlistItem[] {
  const out: WishlistItem[] = [];
  for (const item of base) {
    if (matchesFacets(facets, item, selection) || (pinned.has(item.record.id) && matchesFacets(facets, item, selection, FACET.status))) {
      out.push(item);
    }
  }
  if (!dupFirst) return out;
  return [...out.filter((i) => i.overlaps.length > 0), ...out.filter((i) => i.overlaps.length === 0)];
}
