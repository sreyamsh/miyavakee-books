// Turning per-token matches into one 0..1 score (the ranking bands live here).
//   exact title 1.0 > phonetic-exact .97 > title prefix .90-.96 > all words in title .70-.89
//   > author/publisher/mixed .45-.69 > compact/spacing .40-.64 > relaxed/fuzzy .15-.44

import type { MatchedField } from '../types';
import { DEEP, F_TITLE, FIELD_WEIGHT, osa, scoreToken, TYPOS, type Doc, type QueryPlan } from './searchTokens';

const FIELD_NAME: MatchedField[] = ['title', 'author', 'publisher', 'language'];

/** Per-token result for one document: best title score, best weighted score, field of the best. */
export interface TokMatch {
  tit: number;
  any: number;
  fld: number;
}

/** Match every query token directly against one document (used for purchases and refinement). */
export function matchDoc(plan: QueryPlan, doc: Doc): TokMatch[] {
  return plan.toks.map((q) => {
    let tit = 0;
    let any = 0;
    let fld = 0;
    for (let f = 0; f < 4; f++) {
      const toks = doc.tok[f];
      const phs = doc.ph[f];
      let best = 0;
      for (let k = 0; k < toks.length; k++) {
        const s = scoreToken(q, toks[k], phs[k], DEEP);
        if (s > best) best = s;
      }
      if (best <= 0) continue;
      if (f === F_TITLE) tit = best;
      const w = best * FIELD_WEIGHT[f];
      if (w > any) {
        any = w;
        fld = f;
      }
    }
    return { tit, any, fld };
  });
}

/** Index of the first title token matching query token q (or -1). */
function titlePos(plan: QueryPlan, ti: number, doc: Doc): number {
  const q = plan.toks[ti];
  const toks = doc.tok[F_TITLE];
  const phs = doc.ph[F_TITLE];
  for (let k = 0; k < toks.length; k++) if (scoreToken(q, toks[k], phs[k], TYPOS) >= 0.7) return k;
  return -1;
}

export interface Composed {
  score: number;
  field: MatchedField;
  /** every required token matched */
  complete: boolean;
}

/**
 * Turn per-token matches into one 0..1 score. `refine` adds the (more expensive) word-order and
 * word-position bonuses.
 */
export function compose(plan: QueryPlan, doc: Doc, m: TokMatch[], refine: boolean): Composed | null {
  const req = plan.req;
  const nReq = req.length;
  if (nReq === 0) return null;
  let matched = 0;
  let titleHits = 0;
  let sumTit = 0;
  let sumAny = 0;
  let fieldSet = 0;
  for (let k = 0; k < nReq; k++) {
    const t = m[req[k]];
    if (t.tit > 0 || t.any > 0) {
      matched++;
      sumAny += t.any > t.tit ? t.any : t.tit;
      if (t.tit > 0) {
        titleHits++;
        sumTit += t.tit;
        fieldSet |= 1 << F_TITLE;
      } else {
        fieldSet |= 1 << t.fld;
      }
    }
  }
  if (matched === 0) return null;
  const complete = matched === nReq;
  const allTitle = titleHits === nReq;
  const titleTokens = doc.tok[F_TITLE].length || 1;
  const coverage = Math.min(1, nReq / titleTokens);

  let field: MatchedField = 'multi';
  if (allTitle) field = 'title';
  else if ((fieldSet & (fieldSet - 1)) === 0) field = FIELD_NAME[31 - Math.clz32(fieldSet)] ?? 'multi';

  if (complete && allTitle) {
    if (doc.titleN === plan.norm) return { score: 1, field, complete };
    if (plan.ph.length > 0 && doc.phTitle === plan.ph) return { score: 0.97, field, complete };
    if (doc.titleN.startsWith(plan.norm) || (plan.ph.length >= 4 && doc.phTitle.startsWith(plan.ph))) {
      const cover = Math.min(1, plan.norm.length / Math.max(1, doc.titleN.length));
      return { score: 0.9 + 0.06 * cover, field, complete };
    }
    let order = 0;
    let first = 0;
    if (refine) {
      let prev = -1;
      let adj = true;
      let incr = true;
      for (let k = 0; k < nReq; k++) {
        const pos = titlePos(plan, req[k], doc);
        if (k === 0 && pos === 0) first = 1;
        if (k > 0) {
          if (pos !== prev + 1) adj = false;
          if (pos <= prev) incr = false;
        }
        prev = pos;
      }
      order = nReq === 1 ? 0 : adj ? 1 : incr ? 0.5 : 0;
    }
    const q = 0.55 * (sumTit / nReq) + 0.25 * coverage + 0.12 * order + 0.08 * first;
    return { score: 0.7 + 0.19 * Math.min(1, q), field, complete };
  }

  if (complete) {
    const q = 0.7 * (sumAny / nReq) + 0.3 * (titleHits / nReq);
    return { score: 0.45 + 0.24 * Math.min(1, q), field, complete };
  }
  // relaxed: some (not all) required tokens matched
  const q = 0.6 * (sumAny / nReq) + 0.4 * (matched / nReq);
  return { score: 0.15 + 0.29 * Math.min(1, q) * (matched / nReq), field, complete };
}

/**
 * One required word that matches nothing, in an otherwise exact title match: a typo inside a short
 * word ('cat in teh hat', 'mri nuvvu em isthaavu'). `unknown[i]` says query token i is not a word
 * anywhere in the catalog (a real word that is merely absent from this title is not a typo).
 * Returns null unless the missing word is one edit away from a title word.
 */
export function composeOneTypo(plan: QueryPlan, doc: Doc, m: TokMatch[], unknown: boolean[]): Composed | null {
  const req = plan.req;
  if (req.length < 2) return null;
  let missing = -1;
  for (const i of req) {
    const t = m[i];
    if (t.tit <= 0 && t.any <= 0) {
      if (missing >= 0) return null;
      missing = i;
    } else if (t.tit < 0.9) {
      return null;
    }
  }
  if (missing < 0 || !unknown[missing]) return null;
  const q = plan.toks[missing];
  if (q.len < 3 || q.digits) return null;
  if (!doc.tok[F_TITLE].some((t) => t !== q.raw && osa(q.raw, t, 1) <= 1)) return null;
  const coverage = Math.min(1, req.length / (doc.tok[F_TITLE].length || 1));
  return { score: 0.6 + 0.1 * coverage, field: 'title', complete: false };
}
