// Pure logic behind the Check screen: which hits are real verdicts, which wishlist books
// resemble something already owned, and what the one-line summary says.

import { normalizeText } from '../../lib/normalize';
import { CONFIDENT_SCORE } from '../../lib/search';
import type { BoughtHit, CatalogRecord, CheckResult, SearchHit } from '../../types';

export interface Overlap {
  record: CatalogRecord;
  kind: 'exact' | 'close';
  score: number;
}

/** Owned books a wishlist record resembles; matches whose owned book is gone are dropped. */
export function overlapsOf(rec: CatalogRecord, byId: ReadonlyMap<string, CatalogRecord>): Overlap[] {
  const out: Overlap[] = [];
  for (const m of rec.ownedMatches ?? []) {
    const owned = byId.get(m.id);
    if (owned && owned.source === 'owned') out.push({ record: owned, kind: m.kind, score: m.score });
  }
  return out;
}

export type Entry =
  | { kind: 'owned'; hit: SearchHit }
  | { kind: 'bought'; hit: BoughtHit }
  | { kind: 'wishlist'; hit: SearchHit; overlaps: Overlap[] };

export interface CheckModel {
  /** real matches, in urgency order: owned, bought, wishlist */
  entries: Entry[];
  /** low-confidence guesses (only used when `entries` is empty) */
  guesses: Entry[];
  counts: { owned: number; bought: number; wishlist: number; caution: number };
}

function toEntries(
  owned: SearchHit[],
  bought: BoughtHit[],
  wishlist: SearchHit[],
  byId: ReadonlyMap<string, CatalogRecord>,
): Entry[] {
  return [
    ...owned.map((hit): Entry => ({ kind: 'owned', hit })),
    ...bought.map((hit): Entry => ({ kind: 'bought', hit })),
    ...wishlist.map((hit): Entry => ({ kind: 'wishlist', hit, overlaps: overlapsOf(hit.record, byId) })),
  ];
}

export function buildCheckModel(result: CheckResult, byId: ReadonlyMap<string, CatalogRecord>): CheckModel {
  // an unlisted purchase is also a 'fair_addition' record; its purchase card says it better
  const owned = result.owned.filter((h) => h.record.source !== 'fair_addition');
  const strong = (s: number) => s >= CONFIDENT_SCORE;
  const entries = toEntries(
    owned.filter((h) => strong(h.score)),
    result.bought.filter((h) => strong(h.score)),
    result.wishlist.filter((h) => strong(h.score)),
    byId,
  );
  const guesses =
    entries.length > 0
      ? []
      : toEntries(
          owned.filter((h) => !strong(h.score)).slice(0, 3),
          result.bought.filter((h) => !strong(h.score)).slice(0, 3),
          result.wishlist.filter((h) => !strong(h.score)).slice(0, 3),
          byId,
        ).slice(0, 3);
  const counts = { owned: 0, bought: 0, wishlist: 0, caution: 0 };
  for (const e of entries) {
    if (e.kind === 'owned') counts.owned++;
    else if (e.kind === 'bought') counts.bought++;
    else if (e.overlaps.length > 0) counts.caution++;
    else counts.wishlist++;
  }
  return { entries, guesses, counts };
}

// ---------- keep the list still while you tap ----------

/** The place of an entry in the list: the same book keeps its place when Mark Bought turns its wishlist card into a bought card (and back on Undo). */
export function entrySlot(e: Entry): string {
  if (e.kind === 'bought') return e.hit.purchase.recordId ? `rec:${e.hit.purchase.recordId}` : `buy:${e.hit.purchase.id}`;
  return `rec:${e.hit.record.id}`;
}

/** slot -> position, taken when a query's results first appear */
export function slotOrder(entries: Entry[]): Map<string, number> {
  return new Map(entries.map((e, i) => [entrySlot(e), i] as const));
}

/**
 * Entries that were already listed keep their position; new ones (a purchase you just logged)
 * go on top. Without this, Mark Bought moved the tapped card to the top of the list and the next
 * card slid under the thumb, so a double tap could mark the wrong book.
 */
export function keepOrder(entries: Entry[], order: ReadonlyMap<string, number>): Entry[] {
  const known: Entry[] = [];
  const fresh: Entry[] = [];
  for (const e of entries) (order.has(entrySlot(e)) ? known : fresh).push(e);
  known.sort((a, b) => order.get(entrySlot(a))! - order.get(entrySlot(b))!);
  return [...fresh, ...known];
}

// ---------- queries that cannot be judged ----------

/** Letters and digits the search can read (spaces and punctuation do not count). */
function readableLength(query: string): number {
  return normalizeText(query).replace(/ /g, '').length;
}

/**
 * 'script': there is text but none of it is Latin ('నేనే బుడ్డిగానే ఉంటా'): the lists are spelled in
 *           English letters, so 'not found' would be a false answer.
 * 'short':  fewer than three letters match half the library ('a' lists every title with an A).
 */
export function queryHint(query: string): 'script' | 'short' | null {
  const n = normalizeText(query);
  if (!n) return null;
  if (!/[a-z0-9]/.test(n)) return 'script';
  return readableLength(query) < 3 ? 'short' : null;
}

/** Hits that are the very title typed (a two-letter book still gets its answer). */
export const EXACT_SCORE = 0.97;

export function hasExactEntry(entries: Entry[]): boolean {
  return entries.some((e) => e.hit.score >= EXACT_SCORE);
}

export interface SummarySegment {
  variant: 'owned' | 'bought' | 'caution' | 'wishlist';
  text: string;
}

/**
 * The one-line verdict: the most urgent segment in full ('3 owned - do not buy'), the rest in
 * short form. With three kinds on a 320-360px phone the line may wrap; the words 'do not buy' win
 * over a shorter line.
 */
export function summarySegments(c: CheckModel['counts']): SummarySegment[] {
  const defs: Array<[SummarySegment['variant'], number, string, string]> = [
    ['owned', c.owned, 'owned - do not buy', 'owned'],
    ['bought', c.bought, 'in your bag', 'in bag'],
    ['caution', c.caution, c.caution === 1 ? 'possible duplicate' : 'possible duplicates', c.caution === 1 ? 'duplicate' : 'duplicates'],
    ['wishlist', c.wishlist, 'on wishlist - safe to buy', 'wishlist'],
  ];
  const present = defs.filter(([, n]) => n > 0);
  return present.map(([variant, n, long, short], i) => ({ variant, text: `${n} ${i === 0 ? long : short}` }));
}

/** Banner wording for a wishlist card that resembles something owned. */
export function duplicateHeading(overlaps: Overlap[]): string {
  return overlaps.some((o) => o.kind === 'exact') ? 'Same title is in your library' : 'Looks like a book you own';
}
