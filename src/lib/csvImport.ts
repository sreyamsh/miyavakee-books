// Turn spreadsheet rows (from CSV or an .xlsx sheet) into ImportResult. The cleaning rules
// mirror scripts/build_data.py so importing the original workbooks reproduces the bundled seed.

import type { BookFormat, CatalogRecord, FairPurchase, ImportKind, ImportResult } from '../types';
import { parseCsv, parseLocalIso, restoreCell } from './csvCore';
import {
  cleanDisplay,
  normalizeLanguage,
  normalizeText,
  parseAgeCodes,
  phoneticKey,
  PUBLISHER_CANON,
  unknownAgeTokens,
} from './normalize';

const BOOK_FORMATS = new Set<string>([
  'picture_book', 'chapter_book', 'activity_book', 'wordless_book', 'board_book',
  'poetry', 'graphic_novel', 'tactile_book', 'comics',
]);
const LEGEND_RE = /^(legend|age\s*group|\d+\s*-\s*\d+\s*yrs?|\d+\+|adults?|comics?)$/i;
const COPIES_RE = /(\d+)\s*cop\w*/i;
const HEADER_SEARCH_ROWS = 10;
const TRANSLATOR_TAIL = /[;,]?\s*translated by\b.*$/i;
const MAX_WARNINGS = 25;

/** Header cell -> comparison key: 'Sr. No' / 'sr_no' / ' SR NO ' all become 'sr no'. */
const hkey = (s: string) => String(s ?? '').toLowerCase().replace(/[\s_.]+/g, ' ').trim();

const cellOf = (row: string[], idx: number): string => (idx >= 0 && idx < row.length ? restoreCell(String(row[idx] ?? '')) : '');
const isBlankRow = (row: string[]) => row.every((c) => String(c ?? '').trim() === '');

class Warnings {
  list: string[] = [];
  private extra = 0;
  add(msg: string) {
    if (this.list.length < MAX_WARNINGS) this.list.push(msg);
    else this.extra++;
  }
  done(): string[] {
    if (this.extra > 0) this.list.push(`... and ${this.extra} more similar warnings`);
    return this.list;
  }
}

/** Which kind of sheet is this header row? null = not one of ours. */
export function detectImportKind(header: string[]): ImportKind | null {
  const keys = header.map(hkey);
  const has = (...names: string[]) => names.some((n) => keys.includes(n));
  if (has('title') && has('bought at')) return 'fair';
  if (has('title') && has('book format', 'sr no', 'srno')) return 'wishlist';
  if (has('name', 'book name') && (has('language') || (has('author name') && has('book type')))) return 'library';
  return null;
}

function findCol(keys: string[], ...aliases: string[]): number {
  for (const a of aliases) {
    const i = keys.indexOf(a);
    if (i >= 0) return i;
  }
  return -1;
}

function empty(kind: ImportKind, sheetName?: string): ImportResult {
  const r: ImportResult = { kind, records: [], purchases: [], skipped: 0, warnings: [] };
  if (sheetName !== undefined) r.sheetName = sheetName;
  return r;
}

/** Parse a CSV text; null when the header is not a recognizable library / wishlist / fair sheet. */
export function parseImportCsv(text: string): ImportResult | null {
  return importFromRows(parseCsv(text));
}

/**
 * Build an ImportResult from rows (first recognizable header row within the first 10 rows).
 * Row numbers used in ids are 1-based sheet rows, so a re-import of the original workbook
 * produces the same ids as the bundled seed ('owned:telugu:2', 'wishlist:17').
 */
export function importFromRows(rows: string[][], sheetName?: string): ImportResult | null {
  const limit = Math.min(rows.length, HEADER_SEARCH_ROWS);
  for (let h = 0; h < limit; h++) {
    const kind = detectImportKind(rows[h]);
    if (!kind) continue;
    if (kind === 'library') return importLibrary(rows, h, sheetName);
    if (kind === 'wishlist') return importWishlist(rows, h, sheetName);
    return importFair(rows, h, sheetName);
  }
  return null;
}

// ---------- library ----------

function parseNote(raw: string): { copies: number; note: string; legend: boolean } {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return { copies: 1, note: '', legend: false };
  if (LEGEND_RE.test(text)) return { copies: 1, note: '', legend: true };
  const m = COPIES_RE.exec(text);
  if (!m) return { copies: 1, note: text, legend: false };
  const rest = text.replace(COPIES_RE, '').replace(/^[\s,;:()+-]+|[\s,;:()+-]+$/g, '');
  return { copies: Math.max(1, Number(m[1])), note: rest, legend: false };
}

function sheetKey(sheetName: string | undefined): string {
  return (sheetName ?? 'import').toLowerCase().trim().replace(/:/g, '-') || 'import';
}

function importLibrary(rows: string[][], h: number, sheetName?: string): ImportResult {
  const keys = rows[h].map(hkey);
  // The accession register tab ('Sheet3'): Sno, Book Name, No (= copies), ISBN no, ..., REMARKS (workflow
  // status such as 'completed', not a note).
  const register = keys.includes('isbn no');
  const col = {
    name: findCol(keys, 'name', 'book name'),
    author: findCol(keys, 'author', 'author name', 'authors'),
    illustrator: findCol(keys, 'illustrator', 'illustrators'),
    publisher: findCol(keys, 'publisher'),
    language: findCol(keys, 'language'),
    age: findCol(keys, 'age group', 'age', 'age code'),
    notes: register ? -1 : findCol(keys, 'notes', 'note', 'remarks', 'comments'),
    genre: findCol(keys, 'book type', 'genre', 'type', 'category'),
    copies: register ? findCol(keys, 'no') : -1,
  };
  // the 'new' tab (BOOK name, Author Name, Book Type) lists adult Telugu literature and has no age column
  const adultSheet = col.age < 0 && keys.includes('author name') && keys.includes('book type');
  // The original Telugu / English tabs keep their notes in the UNNAMED column after Age Group
  // (the legend block lives in that column and the next one).
  if (col.notes < 0 && col.age >= 0 && keys[col.age + 1] === '') col.notes = col.age + 1;

  const result = empty('library', sheetName);
  const warn = new Warnings();
  const key = sheetKey(sheetName);
  const fallbackLang = key === 'english' ? 'English' : 'Telugu';
  const origin = sheetName ?? 'import';
  const pubVariants = new Map<string, Map<string, number>>();
  const recs: Array<CatalogRecord & { _pub: string }> = [];

  for (let i = h + 1; i < rows.length; i++) {
    const row = rows[i];
    if (isBlankRow(row)) continue;
    const rowNo = i + 1;
    const title = cleanDisplay(cellOf(row, col.name));
    const authorRaw = cellOf(row, col.author);
    const illuRaw = cellOf(row, col.illustrator);
    const pubRaw = cellOf(row, col.publisher).replace(/\s+/g, ' ').trim();
    const ageRaw = cellOf(row, col.age);
    const genreRaw = cellOf(row, col.genre);
    if (!title) {
      if ([authorRaw, illuRaw, pubRaw, ageRaw, genreRaw].some((v) => v.trim() !== '')) {
        result.skipped++;
        warn.add(`Row ${rowNo}: no title, skipped`);
      }
      continue;
    }
    const noteInfo = parseNote(cellOf(row, col.notes));
    const copiesRaw = cellOf(row, col.copies).trim();
    if (/^\d+(\.0+)?$/.test(copiesRaw)) noteInfo.copies = Math.max(1, parseInt(copiesRaw, 10));
    const ages = adultSheet ? parseAgeCodes('A') : parseAgeCodes(ageRaw);
    const unknown = unknownAgeTokens(ageRaw);
    if (unknown.length > 0) warn.add(`Row ${rowNo}: ignored unknown age value "${ageRaw.trim()}"`);
    if (pubRaw) {
      const variants = pubVariants.get(pubRaw.toLowerCase()) ?? new Map<string, number>();
      variants.set(pubRaw, (variants.get(pubRaw) ?? 0) + 1);
      pubVariants.set(pubRaw.toLowerCase(), variants);
    }
    recs.push({
      id: `owned:${key}:${rowNo}`,
      source: 'owned',
      title,
      author: cleanDisplay(authorRaw, { author: true }),
      illustrator: cleanDisplay(illuRaw, { author: true }),
      publisher: '',
      language: normalizeLanguage(cellOf(row, col.language)) || fallbackLang,
      bookFormat: '',
      genre: cleanDisplay(genreRaw),
      ageGroups: ages,
      copyCount: noteInfo.copies,
      note: noteInfo.note,
      origin,
      dupCount: 1,
      srNos: [],
      ownedMatches: [],
      _pub: pubRaw.toLowerCase(),
    });
  }

  // publisher display: most frequent spelling that contains a capital, else the first spelling
  const display = new Map<string, string>();
  for (const [k, variants] of pubVariants) {
    const all = [...variants.entries()];
    const cased = all.filter(([v]) => /\p{Lu}/u.test(v)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const pick = cased.length > 0 ? cased[0][0] : all.map(([v]) => v).sort()[0];
    display.set(k, PUBLISHER_CANON[k] ?? cleanDisplay(pick));
  }

  // same title + author inside one sheet -> one record, copies added ('translated by ...' is not part of the author)
  const byKey = new Map<string, CatalogRecord>();
  for (const r of recs) {
    r.publisher = display.get(r._pub) ?? '';
    const { _pub: _drop, ...rec } = r;
    void _drop;
    const k = `${normalizeText(rec.title) || rec.title.toLowerCase()}\u0001${normalizeText(rec.author.replace(TRANSLATOR_TAIL, ''))}`;
    const first = byKey.get(k);
    if (!first) {
      byKey.set(k, rec);
      result.records.push(rec);
      continue;
    }
    first.copyCount += rec.copyCount;
    first.illustrator ||= rec.illustrator;
    first.publisher ||= rec.publisher;
    first.genre ||= rec.genre;
    first.note ||= rec.note;
    first.ageGroups = parseAgeCodes([...first.ageGroups, ...rec.ageGroups].join(','));
    warn.add(`Rows ${first.id.split(':').pop()} and ${rec.id.split(':').pop()}: same title and author, merged (copies added)`);
  }
  result.warnings = warn.done();
  return result;
}

// ---------- wishlist ----------

function importWishlist(rows: string[][], h: number, sheetName?: string): ImportResult {
  const keys = rows[h].map(hkey);
  const col = {
    sr: findCol(keys, 'sr no', 'srno', 'sr', 's no', 'sno'),
    title: findCol(keys, 'title', 'book title', 'name'),
    author: findCol(keys, 'author', 'authors'),
    format: findCol(keys, 'book format', 'format'),
    language: findCol(keys, 'language'),
  };
  const result = empty('wishlist', sheetName);
  const warn = new Warnings();
  const groups = new Map<string, CatalogRecord>();
  let seq = 0;

  for (let i = h + 1; i < rows.length; i++) {
    const row = rows[i];
    if (isBlankRow(row)) continue;
    const rowNo = i + 1;
    const title = cleanDisplay(cellOf(row, col.title));
    seq++;
    let sr = seq;
    if (col.sr >= 0) {
      const n = Number(cellOf(row, col.sr).trim());
      if (!Number.isFinite(n) || n <= 0 || cellOf(row, col.sr).trim() === '') {
        result.skipped++;
        warn.add(`Row ${rowNo}: unusable Sr No "${cellOf(row, col.sr)}", skipped`);
        continue;
      }
      sr = Math.trunc(n);
    }
    if (!title) {
      result.skipped++;
      warn.add(`Row ${rowNo}: no title, skipped`);
      continue;
    }
    const author = cleanDisplay(cellOf(row, col.author), { author: true });
    let fmt = cellOf(row, col.format).trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (fmt && !BOOK_FORMATS.has(fmt)) {
      warn.add(`Row ${rowNo}: unknown book format "${fmt}" ignored`);
      fmt = '';
    }
    const language = normalizeLanguage(cellOf(row, col.language)) || 'English';
    const key = `${normalizeText(title) || title.toLowerCase()}\u0001${normalizeText(author)}`;
    const g = groups.get(key);
    if (!g) {
      const rec: CatalogRecord = {
        id: `wishlist:${sr}`,
        source: 'wishlist',
        title,
        author,
        illustrator: '',
        publisher: '',
        language,
        bookFormat: fmt as BookFormat | '',
        genre: '',
        ageGroups: [],
        copyCount: 0,
        note: '',
        origin: 'Books to buy',
        dupCount: 1,
        srNos: [sr],
        ownedMatches: [],
      };
      groups.set(key, rec);
      result.records.push(rec);
    } else {
      g.srNos.push(sr);
      g.dupCount++;
      if (!g.bookFormat && fmt) g.bookFormat = fmt as BookFormat;
    }
  }
  result.records = mergeAuthorVariants(result.records);
  result.records.sort((a, b) => a.srNos[0] - b.srNos[0]);
  result.warnings = warn.done();
  return result;
}

const AUTHOR_STOP = new Set(
  ('and by translated translator illustrated illustrator illustrations written edited retold adapted dr mr mrs ms prof ' +
    'the of with tr ill ed at from pictures text').split(' '),
);

/** Author words that identify the person: phonetic, no initials, no 'translated by' style words. */
function authorTokens(author: string): Set<string> {
  return new Set(phoneticKey(author).split(' ').filter((t) => t.length > 1 && !AUTHOR_STOP.has(t)));
}

const isSubset = (a: ReadonlySet<string>, b: ReadonlySet<string>) => [...a].every((t) => b.has(t));

/**
 * Second pass over the wishlist: the same title with the author written another way ('Ruth Krauss' /
 * 'Krauss, Ruth', 'Elwyn Brooks White' / 'E. B. White') is one book. A record with no author joins only
 * when the title has exactly one authored record. Mirrors merge_author_variants in scripts/build_data.py.
 */
function mergeAuthorVariants(records: CatalogRecord[]): CatalogRecord[] {
  const groups = new Map<string, CatalogRecord[]>();
  for (const rec of records) {
    const k = normalizeText(rec.title) || rec.title.toLowerCase();
    const list = groups.get(k);
    if (list) list.push(rec);
    else groups.set(k, [rec]);
  }
  const absorb = (first: CatalogRecord, other: CatalogRecord) => {
    first.srNos = [...first.srNos, ...other.srNos].sort((a, b) => a - b);
    first.dupCount += other.dupCount;
    if (!first.bookFormat && other.bookFormat) first.bookFormat = other.bookFormat;
    if (!first.author && other.author) first.author = other.author;
  };
  const out: CatalogRecord[] = [];
  for (const recs of groups.values()) {
    if (recs.length === 1) {
      out.push(recs[0]);
      continue;
    }
    const kept: Array<{ rec: CatalogRecord; toks: Set<string> }> = [];
    for (const rec of recs) {
      const toks = authorTokens(rec.author);
      const home = toks.size > 0 ? kept.find((k) => k.toks.size > 0 && (isSubset(toks, k.toks) || isSubset(k.toks, toks))) : undefined;
      if (!home) {
        kept.push({ rec, toks });
      } else {
        absorb(home.rec, rec);
        for (const t of toks) home.toks.add(t);
      }
    }
    const authored = kept.filter((k) => k.toks.size > 0);
    for (const k of kept) {
      if (k.toks.size === 0 && authored.length === 1) absorb(authored[0].rec, k.rec);
      else out.push(k.rec);
    }
  }
  return out;
}

// ---------- fair haul ----------

function hash36(s: string): string {
  let a = 0x811c9dc5;
  let b = 5381;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = (Math.imul(b, 33) + c) | 0;
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

function importFair(rows: string[][], h: number, sheetName?: string): ImportResult {
  const keys = rows[h].map(hkey);
  const col = {
    title: findCol(keys, 'title'),
    author: findCol(keys, 'author'),
    publisher: findCol(keys, 'publisher'),
    language: findCol(keys, 'language'),
    stall: findCol(keys, 'stall'),
    price: findCol(keys, 'price'),
    at: findCol(keys, 'bought at'),
    listed: findCol(keys, 'listed'),
    rec: findCol(keys, 'record id'),
  };
  const result = empty('fair', sheetName);
  const warn = new Warnings();
  const seen = new Map<string, number>();

  for (let i = h + 1; i < rows.length; i++) {
    const row = rows[i];
    if (isBlankRow(row)) continue;
    const rowNo = i + 1;
    const title = cellOf(row, col.title).replace(/\s+/g, ' ').trim();
    if (!title) {
      result.skipped++;
      warn.add(`Row ${rowNo}: no title, skipped`);
      continue;
    }
    let boughtAt = parseLocalIso(cellOf(row, col.at));
    if (!Number.isFinite(boughtAt)) {
      warn.add(`Row ${rowNo}: unreadable Bought At "${cellOf(row, col.at)}", used the import time`);
      boughtAt = Date.now();
    }
    const recordId = cellOf(row, col.rec).trim() || null;
    const listed = cellOf(row, col.listed).trim().toLowerCase();
    const unlisted = listed ? listed === 'unlisted' : recordId === null;
    const base = `${recordId ?? ''}|${title}|${boughtAt}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const purchase: FairPurchase = {
      id: `imp-${hash36(base)}${n > 1 ? `-${n}` : ''}`,
      recordId,
      title,
      author: cellOf(row, col.author).replace(/\s+/g, ' ').trim(),
      publisher: cellOf(row, col.publisher).replace(/\s+/g, ' ').trim(),
      language: normalizeLanguage(cellOf(row, col.language)),
      stall: cellOf(row, col.stall).trim(),
      price: cellOf(row, col.price).trim(),
      boughtAt,
      unlisted,
    };
    result.purchases.push(purchase);
  }
  result.warnings = warn.done();
  return result;
}
