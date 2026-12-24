// The canonical form of a book and the pure operations on lists of books. canonField is mirrored by
// the sheet script (kept outside this repository): change both together, or every sync disagrees.

import type { AgeCode, CatalogRecord } from '../../types';
import { BOOK_FIELDS, type BookField, type BookFields, type SheetBook, type SyncOp } from './types';

const AGES: readonly AgeCode[] = ['B', 'K', 'M', 'T', 'A', 'C'];

type TextField = Exclude<BookField, 'ageGroups' | 'copyCount'>;

const CAPS: Record<TextField, number> = {
  title: 300,
  author: 500,
  illustrator: 200,
  publisher: 200,
  language: 40,
  genre: 200,
  note: 500,
  origin: 200,
};

/** Anything -> the one accepted spelling of a field's value. Idempotent; values are clamped, never refused. */
export function canonField<F extends BookField>(field: F, value: unknown): BookFields[F] {
  return canon(field, value) as BookFields[F];
}

function canon(field: BookField, v: unknown): BookFields[BookField] {
  if (field === 'ageGroups') return Array.isArray(v) ? AGES.filter((a) => v.includes(a)) : [];
  if (field === 'copyCount') {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) ? Math.min(999, Math.max(1, n)) : 1;
  }
  const cap = CAPS[field];
  let s = (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim().slice(0, cap).trimEnd();
  // Cut again: a few letters grow when upper-cased, and the result must not change a second time.
  if (field === 'language') s = (s.charAt(0).toUpperCase() + s.slice(1)).slice(0, cap).trimEnd();
  if (field === 'title') return s || '(no title)';
  if (field === 'origin') return s || 'sheet';
  return s;
}

export function toSheetBook(r: CatalogRecord): SheetBook {
  const out: Record<string, unknown> = { id: r.id };
  for (const f of BOOK_FIELDS) out[f] = canonField(f, r[f]);
  return out as SheetBook;
}

export function toRecord(b: SheetBook): CatalogRecord {
  return { ...b, source: 'owned', bookFormat: '', dupCount: 1, srNos: [], ownedMatches: [] };
}

/** The ten fields of a book, without its id. */
export function fieldsOf(b: SheetBook): BookFields {
  const { id: _id, ...fields } = b;
  return fields;
}

export function pickFields(from: Partial<BookFields>, keys: readonly BookField[]): Partial<BookFields> {
  return Object.fromEntries(keys.map((k) => [k, from[k]])) as Partial<BookFields>;
}

/** Compares two canonical field values (age groups are lists). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b)) return a === b;
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export function addOp(b: SheetBook): SyncOp {
  return { op: 'add', id: b.id, book: fieldsOf(b) };
}

/** add = upsert, set = merge when present, del = remove. A changed book keeps its place. */
export function applyOps(books: readonly SheetBook[], ops: readonly SyncOp[]): SheetBook[] {
  const out = new Map(books.map((b) => [b.id, b]));
  for (const o of ops) {
    if (o.op === 'add') out.set(o.id, { id: o.id, ...o.book });
    else if (o.op === 'del') out.delete(o.id);
    else {
      const old = out.get(o.id);
      if (old) out.set(o.id, { ...old, ...o.to });
    }
  }
  return [...out.values()];
}

/** What a row whose id cell was cleared is recognised by, when other cells were edited too. */
export const NAMING_FIELDS = ['title', 'author', 'illustrator', 'publisher', 'language'] as const;

/** The ops that turn `before` into `after`. */
export function diffBooks(before: readonly SheetBook[], after: readonly SheetBook[]): SyncOp[] {
  const left = new Map(before.map((b) => [b.id, b]));
  const ops: SyncOp[] = [];
  for (const b of after) {
    const old = left.get(b.id);
    left.delete(b.id);
    if (!old) {
      ops.push(addOp(b));
      continue;
    }
    const keys = BOOK_FIELDS.filter((f) => !sameValue(old[f], b[f]));
    if (keys.length) ops.push({ op: 'set', id: b.id, was: pickFields(old, keys), to: pickFields(b, keys) });
  }
  for (const b of left.values()) ops.push({ op: 'del', id: b.id, was: fieldsOf(b) });
  return ops;
}

/** Same books, same values, same order. */
export function sameBooks(a: readonly SheetBook[], b: readonly SheetBook[]): boolean {
  if (a === b) return true;
  return a.length === b.length && a.every((x, i) => x.id === b[i].id && BOOK_FIELDS.every((f) => sameValue(x[f], b[i][f])));
}
