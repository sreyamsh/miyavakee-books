// Input cleaning at the state boundary: user drafts, imported rows. (Backup files are validated
// strictly in backup.ts.) Everything here is total: it returns defaults instead of throwing,
// except the explicit "title is required" checks done by the callers.

import { cleanAuthor, smartTitleCase } from '../lib/normalize';
import type {
  AgeCode,
  BookFormat,
  CatalogRecord,
  FairPurchase,
  LibraryDraft,
  Source,
} from '../types';

export const AGE_CODES: readonly AgeCode[] = ['B', 'K', 'M', 'T', 'A', 'C'];
export const BOOK_FORMATS: readonly BookFormat[] = [
  'picture_book',
  'chapter_book',
  'activity_book',
  'wordless_book',
  'board_book',
  'poetry',
  'graphic_novel',
  'tactile_book',
  'comics',
];

export const MAX_TITLE = 300;
export const MAX_FIELD = 200;
export const MAX_NOTE = 500;
export const MAX_COPIES = 999;

/** Anything -> single-line trimmed string of at most `max` characters. */
export function cleanText(v: unknown, max = MAX_FIELD): string {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  return String(v).replace(/\s+/g, ' ').trim().slice(0, max);
}

export function cleanCopies(v: unknown, fallback: number): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return Math.min(MAX_COPIES, Math.max(0, Math.floor(n)));
}

export function cleanAges(v: unknown): AgeCode[] {
  if (!Array.isArray(v)) return [];
  const out: AgeCode[] = [];
  for (const x of v) {
    if (typeof x === 'string' && (AGE_CODES as readonly string[]).includes(x) && !out.includes(x as AgeCode)) {
      out.push(x as AgeCode);
    }
  }
  return out;
}

export function cleanFormat(v: unknown): BookFormat | '' {
  return typeof v === 'string' && (BOOK_FORMATS as readonly string[]).includes(v) ? (v as BookFormat) : '';
}

/** Cleans the fields present in a library draft/patch. Absent fields stay absent. */
export function cleanLibraryFields(draft: Partial<LibraryDraft>): Partial<CatalogRecord> {
  const out: Partial<CatalogRecord> = {};
  if (draft.title !== undefined) out.title = smartTitleCase(cleanText(draft.title, MAX_TITLE));
  if (draft.author !== undefined) out.author = cleanAuthor(cleanText(draft.author, MAX_NOTE));
  if (draft.illustrator !== undefined) out.illustrator = cleanText(draft.illustrator);
  if (draft.publisher !== undefined) out.publisher = cleanText(draft.publisher);
  if (draft.language !== undefined) out.language = cleanText(draft.language, 40);
  if (draft.ageGroups !== undefined) out.ageGroups = cleanAges(draft.ageGroups);
  if (draft.copyCount !== undefined) out.copyCount = cleanCopies(draft.copyCount, 1);
  if (draft.note !== undefined) out.note = cleanText(draft.note, MAX_NOTE);
  return out;
}

// ---------- lenient coercion of imported rows ----------

function str(v: unknown, max = MAX_FIELD): string {
  return cleanText(v, max);
}

/** Builds a complete record from a possibly partial imported one, or null when it has no title. */
export function coerceImportedRecord(raw: unknown, source: Source, id: string, defaultOrigin: string): CatalogRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<CatalogRecord>;
  const title = str(r.title, MAX_TITLE);
  if (!title) return null;
  return {
    id,
    source,
    title,
    author: str(r.author, MAX_NOTE),
    illustrator: str(r.illustrator),
    publisher: str(r.publisher),
    language: str(r.language, 40),
    bookFormat: cleanFormat(r.bookFormat),
    genre: str(r.genre),
    ageGroups: cleanAges(r.ageGroups),
    copyCount: source === 'owned' ? cleanCopies(r.copyCount, 1) : 0,
    note: str(r.note, MAX_NOTE),
    origin: str(r.origin, 40) || defaultOrigin,
    dupCount: Math.max(1, cleanCopies(r.dupCount, 1)),
    srNos: Array.isArray(r.srNos) ? r.srNos.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)) : [],
    ownedMatches: Array.isArray(r.ownedMatches)
      ? r.ownedMatches
          .filter((m) => m && typeof m.id === 'string' && (m.kind === 'exact' || m.kind === 'close'))
          .slice(0, 3)
          .map((m) => ({ id: m.id, kind: m.kind, score: typeof m.score === 'number' ? m.score : 1 }))
      : [],
  };
}

/** Lenient purchase coercion for fair imports. recordId null <=> unlisted. Null when untitled. */
export function coerceImportedPurchase(raw: unknown, newId: () => string, fallbackTime: number): FairPurchase | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Partial<FairPurchase>;
  const title = str(p.title, MAX_TITLE);
  if (!title) return null;
  const linked = typeof p.recordId === 'string' && p.recordId.trim() !== '' && p.unlisted !== true;
  const boughtAt = typeof p.boughtAt === 'number' && Number.isFinite(p.boughtAt) && p.boughtAt > 0 ? p.boughtAt : fallbackTime;
  return {
    id: str(p.id, 80) || newId(),
    recordId: linked ? (p.recordId as string).trim() : null,
    title,
    author: str(p.author, MAX_NOTE),
    publisher: str(p.publisher),
    language: str(p.language, 40),
    stall: str(p.stall, 100),
    price: str(p.price, 40),
    boughtAt,
    unlisted: !linked,
  };
}

/** True when two normalized author strings could be the same person (either may be blank). */
export function authorsCompatible(a: string, b: string): boolean {
  return !a || !b || a === b || a.includes(b) || b.includes(a);
}
