// Pure logic of the Library tab: the owned books (A-Z), the books bought at this fair, their
// filter facets, library totals and the edit patch. Books bought at the fair are listed only
// when the 'Bought at this fair' source is chosen, so the library totals stay the library's own.

import { AGE_SHORT } from '../lib/labels';
import { normalizeText } from '../lib/normalize';
import type { AgeCode, CatalogRecord, FairPurchase, LibraryDraft } from '../types';
import { type Facet, type Selection } from './FilterModel';

export type LibraryItem =
  | { kind: 'owned'; key: string; searchKey: string; sortKey: string; record: CatalogRecord }
  | { kind: 'fair'; key: string; searchKey: string; sortKey: string; purchase: FairPurchase; record: CatalogRecord | null };

export const FACET = { language: 'language', publisher: 'publisher', age: 'age', origin: 'origin' } as const;

/** Facet value for 'nothing recorded' (no publisher, no age group, no language). */
export const NO_VALUE = '~none';
export const FAIR = 'fair';

export const ORIGIN_ORDER = ['Telugu', 'English', 'new', 'Sheet3', 'user', FAIR];
export const ORIGIN_LABELS: Record<string, string> = {
  Telugu: 'Telugu sheet',
  English: 'English sheet',
  new: 'New sheet',
  Sheet3: 'Register sheet',
  user: 'Added in the app',
  [FAIR]: 'Bought at this fair',
};

export function originLabel(value: string): string {
  return ORIGIN_LABELS[value] ?? value;
}

export function languageLabel(value: string): string {
  if (value === NO_VALUE) return 'No language';
  return value === 'Multi' ? 'Multi-language' : value;
}

export function publisherLabel(value: string): string {
  return value === NO_VALUE ? 'No publisher listed' : value;
}

export function ageLabel(value: string): string {
  return value === NO_VALUE ? 'No age group' : (AGE_SHORT as Record<string, string>)[value] ?? value;
}

export function ageText(codes: ReadonlyArray<AgeCode>): string {
  return codes.map((c) => AGE_SHORT[c]).join('/');
}

export interface LibraryModel {
  /** owned books, A-Z */
  owned: LibraryItem[];
  /** books bought at the fair, newest first */
  fair: LibraryItem[];
  /** owned + fair */
  all: LibraryItem[];
  copies: number;
  /** owned books per language, biggest first */
  languages: Array<{ language: string; count: number }>;
  publishers: string[];
}

export function buildLibraryModel(
  records: ReadonlyArray<CatalogRecord>,
  fair: ReadonlyArray<FairPurchase>,
  byId: ReadonlyMap<string, CatalogRecord>,
): LibraryModel {
  const owned: LibraryItem[] = [];
  let copies = 0;
  const langs = new Map<string, number>();
  const publishers = new Map<string, number>();
  for (const record of records) {
    if (record.source !== 'owned') continue;
    owned.push({
      kind: 'owned',
      key: record.id,
      searchKey: record.id,
      sortKey: normalizeText(record.title) || record.title.toLowerCase(),
      record,
    });
    copies += Math.max(1, record.copyCount || 1);
    const lang = String(record.language || '');
    if (lang) langs.set(lang, (langs.get(lang) ?? 0) + 1);
    if (record.publisher) publishers.set(record.publisher, (publishers.get(record.publisher) ?? 0) + 1);
  }
  owned.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : a.key < b.key ? -1 : 1));
  const fairItems: LibraryItem[] = fair.map((purchase) => ({
    kind: 'fair',
    key: `fair-purchase:${purchase.id}`,
    // an unlisted purchase is searchable as the derived 'fair:<id>' record
    searchKey: purchase.recordId ?? `fair:${purchase.id}`,
    sortKey: '',
    purchase,
    record: purchase.recordId ? (byId.get(purchase.recordId) ?? null) : null,
  }));
  return {
    owned,
    fair: fairItems,
    all: [...owned, ...fairItems],
    copies,
    languages: [...langs.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([language, count]) => ({ language, count })),
    publishers: [...publishers.keys()].sort((a, b) => a.localeCompare(b)),
  };
}

// ---------- filters ----------

/** What each item shows on every facet. */
export const libraryFacets: ReadonlyArray<Facet<LibraryItem>> = [
  {
    id: FACET.origin,
    values: (i) => (i.kind === 'fair' ? FAIR : i.record.origin || NO_VALUE),
    // no source chosen = the library itself; fair purchases appear only when asked for
    passes: (i, selected) => (selected.length === 0 ? i.kind === 'owned' : selected.includes(i.kind === 'fair' ? FAIR : i.record.origin || NO_VALUE)),
  },
  {
    id: FACET.language,
    values: (i) => String((i.kind === 'fair' ? i.purchase.language || i.record?.language : i.record.language) || NO_VALUE),
  },
  {
    id: FACET.age,
    values: (i) => {
      const codes = i.kind === 'fair' ? (i.record?.ageGroups ?? []) : i.record.ageGroups;
      return codes.length > 0 ? codes : [NO_VALUE];
    },
  },
  {
    id: FACET.publisher,
    values: (i) => (i.kind === 'fair' ? i.purchase.publisher || i.record?.publisher : i.record.publisher) || NO_VALUE,
  },
];

export function activeLibraryFilters(selection: Selection): string[] {
  const parts: string[] = [];
  for (const v of selection[FACET.origin] ?? []) parts.push(originLabel(v));
  for (const v of selection[FACET.language] ?? []) parts.push(languageLabel(v));
  for (const v of selection[FACET.age] ?? []) parts.push(ageLabel(v));
  for (const v of selection[FACET.publisher] ?? []) parts.push(publisherLabel(v));
  return parts;
}

// ---------- editing ----------

/** The fields that differ from the book, ready for updateLibraryBook (empty when nothing changed). */
export function libraryPatch(book: CatalogRecord, draft: LibraryDraft): Partial<LibraryDraft> {
  const patch: Partial<LibraryDraft> = {};
  const same = (a: string, b: string | undefined) => a.trim() === (b ?? '').trim();
  if (!same(book.title, draft.title)) patch.title = draft.title;
  if (!same(book.author, draft.author)) patch.author = draft.author;
  if (!same(book.illustrator, draft.illustrator)) patch.illustrator = draft.illustrator;
  if (!same(book.publisher, draft.publisher)) patch.publisher = draft.publisher;
  if (!same(String(book.language ?? ''), draft.language)) patch.language = draft.language;
  if (!same(book.note, draft.note)) patch.note = draft.note;
  if (draft.copyCount !== undefined && draft.copyCount !== book.copyCount) patch.copyCount = draft.copyCount;
  const ages = draft.ageGroups ?? [];
  if (ages.length !== book.ageGroups.length || ages.some((a) => !book.ageGroups.includes(a))) patch.ageGroups = ages;
  return patch;
}

/** A draft that re-creates a removed book (for the Undo toast). */
export function draftOf(book: CatalogRecord): LibraryDraft {
  return {
    title: book.title,
    author: book.author,
    illustrator: book.illustrator,
    publisher: book.publisher,
    language: String(book.language ?? ''),
    ageGroups: [...book.ageGroups],
    copyCount: Math.max(1, book.copyCount || 1),
    note: book.note,
  };
}
