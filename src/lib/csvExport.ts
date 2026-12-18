// CSV exporters. Headers match the source spreadsheets so an export can be pasted straight back.

import type { CatalogRecord, FairPurchase } from '../types';
import { formatLocalDate, formatLocalIso, toCsv } from './csvCore';

export const LIBRARY_HEADER = ['Code', 'Language', 'Name', 'Author', 'Illustrator', 'Publisher', 'Age Group', 'Notes'];
export const WISHLIST_HEADER = ['Sr No', 'title', 'author', 'barcode', 'book_format', 'language'];
export const FAIR_HEADER = ['Title', 'Author', 'Publisher', 'Language', 'Stall', 'Price', 'Bought At', 'Listed', 'Record Id'];

/** '2 copies, hard bound' - the copy count first, then the free-text note. */
function notesOf(r: CatalogRecord): string {
  const parts: string[] = [];
  if (r.copyCount > 1 && !/cop\w*/i.test(r.note)) parts.push(`${r.copyCount} copies`);
  if (r.note) parts.push(r.note);
  return parts.join(', ');
}

/** Purchases oldest first, so a printed haul reads like the day went. */
function chronological(purchases: FairPurchase[]): FairPurchase[] {
  return [...purchases].sort((a, b) => a.boughtAt - b.boughtAt);
}

/**
 * Library as the Telugu/English tabs look (Code, Language, Name, Author, Illustrator,
 * Publisher, Age Group, Notes): every owned record, then one extra row per fair purchase with
 * Notes 'bought at fair <date>'.
 */
export function updatedLibraryCsv(records: CatalogRecord[], purchases: FairPurchase[]): string {
  const byId = new Map(records.map((r) => [r.id, r]));
  const rows: string[][] = [LIBRARY_HEADER];
  for (const r of records) {
    if (r.source !== 'owned') continue;
    rows.push(['', String(r.language ?? ''), r.title, r.author, r.illustrator, r.publisher, r.ageGroups.join(','), notesOf(r)]);
  }
  for (const p of chronological(purchases)) {
    const linked = p.recordId ? byId.get(p.recordId) : undefined;
    rows.push([
      '',
      p.language || String(linked?.language ?? ''),
      p.title,
      p.author || linked?.author || '',
      '',
      p.publisher || linked?.publisher || '',
      '',
      `bought at fair ${formatLocalDate(p.boughtAt)}`,
    ]);
  }
  return toCsv(rows);
}

/** Wishlist records that have NOT been bought, in Sr No order, as the 'Books to buy' sheet. */
export function remainingWishlistCsv(records: CatalogRecord[], purchases: FairPurchase[]): string {
  const bought = new Set<string>();
  for (const p of purchases) if (p.recordId) bought.add(p.recordId);
  const rows: string[][] = [WISHLIST_HEADER];
  const left = records.filter((r) => r.source === 'wishlist' && !bought.has(r.id));
  left.sort((a, b) => (a.srNos[0] ?? Infinity) - (b.srNos[0] ?? Infinity));
  for (const r of left) {
    const sr = r.srNos[0] ?? Number(r.id.split(':').pop());
    rows.push([Number.isFinite(sr) ? String(sr) : '', r.title, r.author, '', r.bookFormat, String(r.language ?? '')]);
  }
  return toCsv(rows);
}

/** Everything bought at the fair, oldest first. Listed = 'wishlist' | 'unlisted'. */
export function fairHaulCsv(purchases: FairPurchase[]): string {
  const rows: string[][] = [FAIR_HEADER];
  for (const p of chronological(purchases)) {
    rows.push([
      p.title,
      p.author,
      p.publisher,
      p.language,
      p.stall,
      p.price,
      formatLocalIso(p.boughtAt),
      p.unlisted ? 'unlisted' : 'wishlist',
      p.recordId ?? '',
    ]);
  }
  return toCsv(rows);
}
