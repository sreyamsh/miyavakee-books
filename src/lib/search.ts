// Public search API: instant, forgiving lookup over owned / wishlist records.
//
//   buildIndex(records)                      once per catalog change
//   searchRecords(index, query, opts?)       ranked hits, one per record
//   checkQuery(index, query, purchases)      the verdict feed: owned / bought / wishlist
//
// Ranking: exact title > title prefix > all words in title > author/publisher > fuzzy.
// Matching is word-order independent and tolerant of typos and transliteration variants
// ('cricus'/'circus', 'patthashala'/'pathasala', 'copperfild').

import type {
  BoughtHit,
  CatalogRecord,
  CheckResult,
  FairPurchase,
  MatchedField,
  SearchHit,
  SearchIndex,
  Source,
} from '../types';
import { CONFIDENT, createEngine, compose, matchDoc, runSearch, warmFuse, type Engine } from './searchEngine';
import { buildDoc, F_AUTHOR, osa, planQuery, type Doc, type QueryPlan } from './searchTokens';

/**
 * Hits scoring below this are weak / fuzzy guesses ('nothing really matched'); at or above it a
 * hit really matches the query. Use it to decide what to show as a verdict.
 */
export const CONFIDENT_SCORE = CONFIDENT;

const ENGINES = new WeakMap<SearchIndex, Engine>();

/** Build the search index. The heavy engine is cached against the returned object. */
export function buildIndex(records: CatalogRecord[]): SearchIndex {
  const index: SearchIndex = { records, byId: new Map(records.map((r) => [r.id, r])) };
  ENGINES.set(index, createEngine(records));
  return index;
}

function engineOf(index: SearchIndex): Engine {
  let e = ENGINES.get(index);
  if (!e) {
    e = createEngine(index.records);
    ENGINES.set(index, e);
  }
  return e;
}

/**
 * Optional: build the typo-net (Fuse.js) indexes ahead of time, e.g. from requestIdleCallback
 * after first paint, so the first mistyped query does not pay for it.
 */
export function warmSearch(index: SearchIndex): void {
  warmFuse(engineOf(index));
}

export interface SearchOptions {
  sources?: Source[];
  /** default 60 */
  limit?: number;
}

const DEFAULT_LIMIT = 60;

function toHits(engine: Engine, raw: { rec: number; score: number; field: MatchedField }[]): SearchHit[] {
  return raw.map((h) => ({
    record: engine.recs[h.rec],
    score: Math.max(0, Math.min(1, Math.round(h.score * 1000) / 1000)),
    matchedField: h.field,
  }));
}

/** Ranked, de-duplicated hits for a query (empty query -> []). */
export function searchRecords(index: SearchIndex, query: string, opts: SearchOptions = {}): SearchHit[] {
  const plan = planQuery(query);
  if (!plan) return [];
  const engine = engineOf(index);
  const limit = Math.max(1, Math.floor(Number.isFinite(opts.limit) ? (opts.limit as number) : DEFAULT_LIMIT));
  const sources = opts.sources ? new Set<Source>(opts.sources) : undefined;
  return toHits(engine, runSearch(engine, plan, { limit, sources }));
}

// ---------- purchases ----------

const PURCHASE_DOCS = new Map<string, Doc>();
const PURCHASE_DOC_CAP = 600;

/** Tokenized view of anything with title / author / publisher / language (cached, bounded). */
function docOfFields(f: { title: string; author: string; publisher: string; language: string }): Doc {
  const key = `${f.title}\u0001${f.author}\u0001${f.publisher}\u0001${f.language}`;
  let d = PURCHASE_DOCS.get(key);
  if (!d) {
    if (PURCHASE_DOCS.size >= PURCHASE_DOC_CAP) PURCHASE_DOCS.clear();
    d = buildDoc(f.title ?? '', f.author ?? '', f.publisher ?? '', String(f.language ?? ''));
    PURCHASE_DOCS.set(key, d);
  }
  return d;
}

const purchaseDoc = (p: FairPurchase): Doc => docOfFields(p);

const authorTokens = (d: Doc): string[] => d.ph[F_AUTHOR].filter((t) => t.length >= 3);

interface Identity {
  /** phonetic title of something already bought */
  ph: string;
  /** author tokens seen for it */
  authors: string[];
}

/**
 * Phonetic titles of everything already bought, with the author tokens seen for each.
 * A wishlist record spelled differently ('Pinnocchio' vs 'Pinocchio', 'Cricus' vs 'Circus') is the same book.
 */
function boughtIdentities(index: SearchIndex, purchases: FairPurchase[]): Identity[] {
  const ids: Identity[] = [];
  const add = (d: Doc) => {
    if (d.phTitle) ids.push({ ph: d.phTitle, authors: authorTokens(d) });
  };
  for (const p of purchases) {
    add(purchaseDoc(p));
    const linked = p.recordId ? index.byId.get(p.recordId) : undefined;
    if (linked) add(docOfFields(linked));
  }
  return ids;
}

const digitsOf = (s: string): string => s.replace(/\D+/g, ' ').trim();

/**
 * Same title up to a spelling slip: equal, or one edit apart (two for long titles), with the same
 * numbers ('Vol 2' is never 'Vol 3'). Short titles must match exactly.
 */
function sameTitle(a: string, b: string): boolean {
  if (a === b) return true;
  const shorter = Math.min(a.length, b.length);
  if (shorter < 8) return false;
  const max = shorter >= 14 ? 2 : 1;
  if (Math.abs(a.length - b.length) > max || digitsOf(a) !== digitsOf(b)) return false;
  return osa(a, b, max) <= max;
}

function sameBook(authorsA: string[], authorsB: string[]): boolean {
  if (authorsA.length === 0 || authorsB.length === 0) return true;
  return authorsA.some((t) => authorsB.includes(t));
}

/** Score a fair purchase against the query with the same word/phonetic/typo rules as the index. */
function scorePurchase(plan: QueryPlan, p: FairPurchase): number {
  const doc = purchaseDoc(p);
  if (plan.norm.length === 1) {
    return doc.tok[0].some((t) => t.startsWith(plan.norm)) ? 0.5 : 0;
  }
  const c = compose(plan, doc, matchDoc(plan, doc), true);
  let score = c && c.complete ? c.score : 0;
  if (plan.compact.length >= 4 && doc.phTitleC.includes(plan.compact)) score = Math.max(score, 0.6);
  return score;
}

export interface CheckOptions {
  /** max items in each of owned / bought / wishlist (default 30) */
  limit?: number;
}

const CHECK_POOL = 300;

/**
 * The stall check. Searches every source, then splits the hits into the three verdict lists:
 *  - owned    library books (source 'owned' or 'fair_addition' that no purchase explains)
 *  - bought   purchases that match the query themselves, or are linked to a matching record
 *  - wishlist matching wishlist records that have NOT been bought (a record that is the same
 *             book as a purchase, e.g. 'Pinnocchio' after buying 'Pinocchio', is left out too)
 * Blank / whitespace-only query -> three empty lists.
 */
export function checkQuery(
  index: SearchIndex,
  query: string,
  purchases: FairPurchase[],
  opts: CheckOptions = {},
): CheckResult {
  const q = String(query ?? '').trim();
  const empty: CheckResult = { query: q, owned: [], bought: [], wishlist: [] };
  const plan = planQuery(q);
  if (!plan) return empty;
  const engine = engineOf(index);
  const cap = Math.max(1, Math.floor(Number.isFinite(opts.limit) ? (opts.limit as number) : 30));
  const raw = runSearch(engine, plan, { limit: CHECK_POOL });
  const hits = toHits(engine, raw);

  const boughtRecordIds = new Set<string>();
  for (const p of purchases) if (p.recordId) boughtRecordIds.add(p.recordId);
  const identities = purchases.length > 0 ? boughtIdentities(index, purchases) : null;

  const hitScore = new Map<string, number>();
  const owned: SearchHit[] = [];
  const wishlist: SearchHit[] = [];
  hits.forEach((h, i) => {
    hitScore.set(h.record.id, h.score);
    if (h.record.source === 'owned') {
      owned.push(h);
      return;
    }
    if (boughtRecordIds.has(h.record.id)) return;
    if (h.record.source !== 'wishlist') {
      owned.push(h); // fair_addition record that no purchase accounts for
      return;
    }
    const doc = engine.docs[raw[i].rec];
    const mine = identities ? authorTokens(doc) : [];
    if (identities?.some((id) => sameTitle(id.ph, doc.phTitle) && sameBook(id.authors, mine))) return; // bought under another spelling
    wishlist.push(h);
  });

  const bought: BoughtHit[] = [];
  for (const p of purchases) {
    const linkedScore = p.recordId ? hitScore.get(p.recordId) : undefined;
    const own = scorePurchase(plan, p);
    const score = Math.max(linkedScore ?? 0, own);
    if (score <= 0) continue;
    bought.push({
      purchase: p,
      record: p.recordId ? (index.byId.get(p.recordId) ?? null) : null,
      score: Math.round(score * 1000) / 1000,
    });
  }
  bought.sort((a, b) => b.score - a.score || b.purchase.boughtAt - a.purchase.boughtAt);

  return {
    query: q,
    owned: owned.slice(0, cap),
    bought: bought.slice(0, cap),
    wishlist: wishlist.slice(0, cap),
  };
}
