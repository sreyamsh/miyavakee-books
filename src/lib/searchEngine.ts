// Internal search engine: vocabulary + postings token layer, compact (spacing-insensitive)
// layer, and the Fuse.js typo net as a last resort. Public API lives in search.ts.

import type { CatalogRecord, MatchedField, Source } from '../types';
import { compose, composeOneTypo, type TokMatch } from './searchScore';
import { fuseSearch } from './searchFuse';
import {
  buildDoc,
  DEEP,
  F_AUTHOR,
  F_PUBLISHER,
  F_TITLE,
  FIELD_WEIGHT,
  LITERAL_SCORE,
  scoreToken,
  STOP,
  titleWordStarts,
  TYPOS,
  type Doc,
  type QueryPlan,
  type QTok,
} from './searchTokens';
import { MAX_SLOTS, type Engine, type RawHit } from './searchTypes';

export type { Engine, RawHit } from './searchTypes';
export { compose, matchDoc } from './searchScore';
export { warmFuse } from './searchFuse';

const DOC_CACHE = new WeakMap<CatalogRecord, Doc>();

function docFor(r: CatalogRecord): Doc {
  const sig = `${r.title}\u0001${r.author}\u0001${r.publisher}\u0001${r.language}`;
  const hit = DOC_CACHE.get(r);
  if (hit && hit.sig === sig) return hit;
  const d = buildDoc(r.title ?? '', r.author ?? '', r.publisher ?? '', String(r.language ?? ''));
  DOC_CACHE.set(r, d);
  return d;
}

export function createEngine(records: CatalogRecord[]): Engine {
  const n = records.length;
  const docs = records.map(docFor);
  const vocabMap = new Map<string, number>();
  const vocab: string[] = [];
  const vocabPh: string[] = [];
  const tmp: number[][] = [];
  for (let r = 0; r < n; r++) {
    const d = docs[r];
    for (let f = 0; f < 4; f++) {
      const toks = d.tok[f];
      const phs = d.ph[f];
      for (let k = 0; k < toks.length; k++) {
        const t = toks[k];
        let vid = vocabMap.get(t);
        if (vid === undefined) {
          vid = vocab.length;
          vocabMap.set(t, vid);
          vocab.push(t);
          vocabPh.push(phs[k]);
          tmp.push([]);
        }
        const list = tmp[vid];
        const entry = r * 4 + f;
        if (list[list.length - 1] !== entry) list.push(entry);
      }
    }
  }
  return {
    recs: records,
    docs,
    vocab,
    vocabSet: new Set(vocab),
    vocabPh,
    postings: tmp.map((l) => Int32Array.from(l)),
    any: Array.from({ length: MAX_SLOTS }, () => new Float32Array(n)),
    tit: Array.from({ length: MAX_SLOTS }, () => new Float32Array(n)),
    fld: Array.from({ length: MAX_SLOTS }, () => new Uint8Array(n)),
  };
}


// ---------- the search ----------

interface RunOpts {
  sources?: ReadonlySet<Source>;
  limit: number;
}

/** One pass over the vocabulary at one level; true when it found an exact / prefix / phonetic-equal word. */
function scan(engine: Engine, q: QTok, level: number, ids: number[], scores: number[]): boolean {
  ids.length = 0;
  scores.length = 0;
  const { vocab, vocabPh } = engine;
  let literal = false;
  for (let v = 0; v < vocab.length; v++) {
    const s = scoreToken(q, vocab[v], vocabPh[v], level);
    if (s > 0) {
      ids.push(v);
      scores.push(s);
      if (s >= LITERAL_SCORE) literal = true;
    }
  }
  return literal;
}

/**
 * Score every vocabulary word against one query token: literal words and small typos first, and
 * the deeper typo-in-prefix / phonetic-typo rules only when no exact / prefix / phonetic-equal word
 * exists ('nasren' reaches 'nasreens' that way).
 */
function scanVocab(engine: Engine, plan: QueryPlan, ti: number, ids: number[], scores: number[]): void {
  const q = plan.toks[ti];
  if (scan(engine, q, TYPOS, ids, scores) || q.len < 4) return;
  scan(engine, q, DEEP, ids, scores);
}

function fillBuffers(engine: Engine, plan: QueryPlan): void {
  const slots = plan.toks.length;
  for (let i = 0; i < slots; i++) {
    engine.any[i].fill(0);
    engine.tit[i].fill(0);
    engine.fld[i].fill(0);
    const ids: number[] = [];
    const scores: number[] = [];
    scanVocab(engine, plan, i, ids, scores);
    const any = engine.any[i];
    const tit = engine.tit[i];
    const fld = engine.fld[i];
    for (let a = 0; a < ids.length; a++) {
      const s = scores[a];
      const post = engine.postings[ids[a]];
      for (let p = 0; p < post.length; p++) {
        const e = post[p];
        const rec = e >> 2;
        const f = e & 3;
        if (f === F_TITLE && s > tit[rec]) tit[rec] = s;
        const w = s * FIELD_WEIGHT[f];
        if (w > any[rec]) {
          any[rec] = w;
          fld[rec] = f;
        }
      }
    }
  }
}

function sourceOk(engine: Engine, rec: number, sources?: ReadonlySet<Source>): boolean {
  return !sources || sources.has(engine.recs[rec].source);
}

const SOURCE_RANK: Record<string, number> = { owned: 0, wishlist: 1, fair_addition: 2 };

export function sortHits(engine: Engine, hits: RawHit[]): RawHit[] {
  const recs = engine.recs;
  return hits.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const ra = recs[a.rec];
    const rb = recs[b.rec];
    const sa = SOURCE_RANK[ra.source] ?? 3;
    const sb = SOURCE_RANK[rb.source] ?? 3;
    if (sa !== sb) return sa - sb;
    if (ra.title.length !== rb.title.length) return ra.title.length - rb.title.length;
    return ra.id < rb.id ? -1 : ra.id > rb.id ? 1 : 0;
  });
}

/** One-letter query: only words that START with that letter, hard-capped. */
function singleLetter(engine: Engine, ch: string, opts: RunOpts): RawHit[] {
  const out: RawHit[] = [];
  const cap = Math.min(opts.limit, 24);
  for (let r = 0; r < engine.recs.length; r++) {
    if (!sourceOk(engine, r, opts.sources)) continue;
    const toks = engine.docs[r].tok[F_TITLE];
    let at = -1;
    for (let k = 0; k < toks.length; k++) {
      if (toks[k].charCodeAt(0) === ch.charCodeAt(0)) {
        at = k;
        break;
      }
    }
    if (at < 0) continue;
    out.push({ rec: r, score: at === 0 ? 0.6 : 0.5, field: 'title' });
  }
  return sortHits(engine, out).slice(0, cap);
}


/**
 * A compact (spacing-insensitive) hit must be a real thing: inside one word ('buddigane' in
 * 'nenebuddigane'), or glued whole words that start on a word start ('circusship'). A match that
 * starts mid-word and runs across a word boundary is coincidence ('chalam' in 'pustaka|la mahila').
 */
function compactFits(d: Doc, qc: string, at: number): boolean {
  if (d.ph[F_TITLE].some((t) => t.includes(qc))) return true;
  return titleWordStarts(d).some((st) => at <= st && at >= st - 1); // folding across a boundary can pull a start back by one
}

/**
 * Titles whose every content word appears in a long query (a pasted listing like
 * 'Matilda by Roald Dahl Puffin 2016 paperback'). The author in the query makes it a solid match;
 * without one the query must be long and the title two or more different words (or one long
 * word like 'pinocchio'), so a generic owned title ('For Kids by Kids') is not 'found' inside
 * every long wishlist title.
 */
function containedTitles(
  engine: Engine,
  plan: QueryPlan,
  opts: RunOpts,
  consider: (rec: number, score: number, field: MatchedField) => void,
): void {
  const words = new Set(plan.words);
  const phWords = new Set(plan.wordsPh);
  const nWords = plan.words.filter((w) => !STOP.has(w)).length || 1;
  for (let r = 0; r < engine.recs.length; r++) {
    if (!sourceOk(engine, r, opts.sources)) continue;
    const d = engine.docs[r];
    const toks = d.tok[F_TITLE];
    const content = new Set<string>();
    let ok = true;
    for (let k = 0; k < toks.length && ok; k++) {
      const t = toks[k];
      if (STOP.has(t) || t.length < 2) continue;
      content.add(t);
      ok = words.has(t) || phWords.has(d.ph[F_TITLE][k]);
    }
    if (!ok || content.size === 0) continue;
    const has = (f: number) => d.ph[f].some((t) => t.length >= 3 && phWords.has(t));
    const byAuthor = has(F_AUTHOR);
    const [only] = content;
    if (byAuthor ? d.titleN.length < 5 : plan.words.length < 5 || (content.size < 2 && only.length < 8)) continue;
    const cover = Math.min(1, content.size / nWords);
    const score = byAuthor ? 0.76 + 0.1 * cover + (has(F_PUBLISHER) ? 0.02 : 0) : 0.62 + 0.08 * cover;
    consider(r, Math.min(0.89, score), 'title');
  }
}

/** scores below this are 'weak / fuzzy' matches; at or above are real matches */
export const CONFIDENT = 0.45;
const COMPACT_MIN = 4;
/** the typo net is for short queries; a long paste costs 150-350 ms and never finds anything */
const FUSE_MAX_CHARS = 32;
const FUSE_MAX_TOKENS = 6;
const REFINE_TOP = 120;

export function runSearch(engine: Engine, plan: QueryPlan, opts: RunOpts): RawHit[] {
  if (plan.norm.length === 1) return singleLetter(engine, plan.norm, opts);
  const n = engine.recs.length;
  const nTok = plan.toks.length;
  if (plan.req.length === 1) {
    const only = plan.toks[plan.req[0]];
    only.strict = engine.vocabSet.has(only.raw);
  }
  fillBuffers(engine, plan);

  const found = new Map<number, RawHit>();
  const consider = (rec: number, score: number, field: MatchedField) => {
    const old = found.get(rec);
    if (!old || old.score < score) found.set(rec, { rec, score, field });
  };

  const m: TokMatch[] = plan.toks.map(() => ({ tit: 0, any: 0, fld: 0 }));
  const fill = (rec: number) => {
    for (let i = 0; i < nTok; i++) {
      const t = m[i];
      t.tit = engine.tit[i][rec];
      t.any = engine.any[i][rec];
      t.fld = engine.fld[i][rec];
    }
  };

  // pass 1: every required token matches somewhere
  const complete: number[] = [];
  const partial: number[] = [];
  const req = plan.req;
  const minPartial = req.length >= 3 ? req.length - 1 : req.length >= 2 ? 1 : 0;
  for (let r = 0; r < n; r++) {
    let hit = 0;
    for (let k = 0; k < req.length; k++) {
      const i = req[k];
      if (engine.any[i][r] > 0 || engine.tit[i][r] > 0) hit++;
    }
    if (hit === req.length) {
      if (sourceOk(engine, r, opts.sources)) complete.push(r);
    } else if (hit >= minPartial && hit > 0) {
      if (sourceOk(engine, r, opts.sources)) partial.push(r);
    }
  }

  // cheap first score for everyone, then the word-order refinement for the top slice
  const prelim: RawHit[] = [];
  for (const r of complete) {
    fill(r);
    const c = compose(plan, engine.docs[r], m, false);
    if (c) prelim.push({ rec: r, score: c.score, field: c.field });
  }
  sortHits(engine, prelim);
  for (let k = 0; k < prelim.length; k++) {
    const h = prelim[k];
    if (k < REFINE_TOP) {
      fill(h.rec);
      const c = compose(plan, engine.docs[h.rec], m, true);
      if (c) consider(h.rec, c.score, c.field);
    } else {
      consider(h.rec, h.score, h.field);
    }
  }
  const strongCount = found.size;

  // partial matches only when nothing satisfied every token
  if (strongCount === 0) {
    const unknown = plan.toks.map((t) => !engine.vocabSet.has(t.raw));
    for (const r of partial) {
      fill(r);
      const doc = engine.docs[r];
      const c = compose(plan, doc, m, false);
      const typo = composeOneTypo(plan, doc, m, unknown);
      const best = typo && (!c || typo.score > c.score) ? typo : c;
      if (best) consider(r, best.score, best.field);
    }
  }

  // a pasted listing ('Title by Author, Publisher, 2016'): every word of a title is in the query
  if (plan.words.length > 0) containedTitles(engine, plan, opts, consider);

  // compact layer: 'buddi gane' <-> 'buddigane', infix of a long word
  const compactOk =
    plan.compact.length >= (nTok >= 2 ? COMPACT_MIN : COMPACT_MIN + 1) && (nTok >= 2 || strongCount < 5);
  if (compactOk) {
    const qc = plan.compact;
    for (let r = 0; r < n; r++) {
      if (!sourceOk(engine, r, opts.sources)) continue;
      const d = engine.docs[r];
      const at = d.phTitleC.indexOf(qc);
      if (at >= 0 && compactFits(d, qc, at)) {
        const ratio = qc.length / d.phTitleC.length;
        consider(r, 0.52 + 0.1 * ratio + (at === 0 ? 0.02 : 0), 'title');
      } else if (d.phAuthorC.indexOf(qc) >= 0) {
        consider(r, 0.4 + 0.1 * (qc.length / d.phAuthorC.length), 'author');
      }
    }
  }

  // Fuse typo net, only when the token layers found nothing worth showing
  let good = 0;
  for (const h of found.values()) if (h.score >= CONFIDENT) good++;
  if (good === 0 && plan.norm.length >= 4 && plan.norm.length <= FUSE_MAX_CHARS && nTok <= FUSE_MAX_TOKENS) {
    for (const h of fuseSearch(engine, plan)) {
      if (sourceOk(engine, h.rec, opts.sources)) consider(h.rec, h.score, h.field);
    }
  }

  return sortHits(engine, [...found.values()]).slice(0, opts.limit);
}

// ---------- Fuse.js fallback ----------
