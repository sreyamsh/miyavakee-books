// Low-level token helpers for the search engine: documents, query planning, token scoring.

import { normalizeText, phoneticOfNormalized } from './normalize';

/** Field ids used in postings and match buffers. */
export const F_TITLE = 0;
export const F_AUTHOR = 1;
export const F_PUBLISHER = 2;
export const F_LANGUAGE = 3;
/** How much a match in each field is worth (title is the product, language is a tie-breaker). */
export const FIELD_WEIGHT = [1, 0.85, 0.6, 0.45] as const;

const MAX_TOKEN_LEN = 40;
const MAX_QUERY_TOKENS = 8;
const MAX_QUERY_CHARS = 120;

/** Phonetic form of a normalized string with its spaces removed (folding runs AFTER gluing, so 'circus ship' = 'circusship'). */
export const glued = (normalized: string): string => phoneticOfNormalized(normalized.replace(/ /g, ''));

/**
 * Where each title word starts inside phTitleC (approximate: a fold across a word boundary can pull
 * the real start back by one, never forward). Used to keep compact matches from starting in the middle of a word.
 */
export function titleWordStarts(doc: Doc): number[] {
  const starts: number[] = [];
  let acc = '';
  for (const t of doc.tok[F_TITLE]) {
    starts.push(glued(acc).length);
    acc += t;
  }
  return starts;
}

/** Pre-tokenized view of one searchable thing (a catalog record or a fair purchase). */
export interface Doc {
  /** change signature so a cached doc is dropped when the record is edited in place */
  sig: string;
  titleN: string;
  authorN: string;
  pubLangN: string;
  phTitle: string;
  phAuthor: string;
  /** per field (see F_*): normalized tokens / phonetic tokens, aligned 1:1 */
  tok: [string[], string[], string[], string[]];
  ph: [string[], string[], string[], string[]];
  /** phonetic title / author of the GLUED string ('buddi gane' and 'buddigane' compare equal) */
  phTitleC: string;
  phAuthorC: string;
}

function fieldTokens(s: string): { n: string; tok: string[]; ph: string[]; phStr: string } {
  const n = normalizeText(s);
  if (!n) return { n: '', tok: [], ph: [], phStr: '' };
  const phStr = phoneticOfNormalized(n);
  const tok = n.split(' ').map((t) => (t.length > MAX_TOKEN_LEN ? t.slice(0, MAX_TOKEN_LEN) : t));
  let ph = phStr.split(' ');
  if (ph.length !== tok.length) ph = tok.map((t) => phoneticOfNormalized(t));
  return { n, tok, ph, phStr };
}

/** 'J. K. Rowling' also reads as 'jk rowling': a run of single-letter words gets one extra, fused word. */
function addFusedInitials(f: { tok: string[]; ph: string[] }): void {
  let run = '';
  for (let i = 0; i <= f.tok.length; i++) {
    const t = f.tok[i];
    if (t !== undefined && t.length === 1 && /\p{L}/u.test(t)) {
      run += t;
      continue;
    }
    if (run.length >= 2) {
      f.tok.push(run);
      f.ph.push(phoneticOfNormalized(run));
    }
    run = '';
  }
}

export function buildDoc(title: string, author: string, publisher: string, language: string): Doc {
  const t = fieldTokens(title);
  const a = fieldTokens(author);
  addFusedInitials(a);
  const p = fieldTokens(publisher);
  const l = fieldTokens(language);
  return {
    sig: `${title}\u0001${author}\u0001${publisher}\u0001${language}`,
    titleN: t.n,
    authorN: a.n,
    pubLangN: `${p.n} ${l.n}`.trim(),
    phTitle: t.phStr,
    phAuthor: a.phStr,
    tok: [t.tok, a.tok, p.tok, l.tok],
    ph: [t.ph, a.ph, p.ph, l.ph],
    phTitleC: glued(t.n),
    phAuthorC: glued(a.n),
  };
}

// ---------- bounded edit distance ----------

const DP = 64;
const row0 = new Int32Array(DP + 1);
const row1 = new Int32Array(DP + 1);
const row2 = new Int32Array(DP + 1);

/** Optimal-string-alignment distance (insert/delete/substitute/transpose), stops once > max. */
export function osa(a: string, b: string, max: number): number {
  const la = a.length;
  const lb = b.length;
  if (la > DP || lb > DP) return max + 1;
  if (la - lb > max || lb - la > max) return max + 1;
  let prev2 = row0;
  let prev = row1;
  let cur = row2;
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let rowMin = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cb = b.charCodeAt(j - 1);
      let v = prev[j - 1] + (ca === cb ? 0 : 1);
      const del = prev[j] + 1;
      if (del < v) v = del;
      const ins = cur[j - 1] + 1;
      if (ins < v) v = ins;
      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb) {
        const tr = prev2[j - 2] + 1;
        if (tr < v) v = tr;
      }
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    const tmp = prev2;
    prev2 = prev;
    prev = cur;
    cur = tmp;
  }
  return prev[lb];
}

// ---------- query planning ----------

export interface QTok {
  raw: string;
  ph: string;
  len: number;
  /** only digits: numbers match whole numbers, not prefixes of other numbers */
  digits: boolean;
  /**
   * the only word the query needs AND a real word of the catalog ('cave', 'goal'): a short one like
   * that matches other words only by a vowel slip or a swap, never by a loose typo ('came', 'gopal').
   * Set by the engine; with company (other required words) loose typos stay allowed.
   */
  strict?: boolean;
  /** a single letter that is not the last word ('e' and 'b' in 'e b white'): an initial, so it matches whole words only, not every word that starts with it */
  initial?: boolean;
  /** a filler word that may be missing from the title ('the', 'of', ...) */
  optional: boolean;
}

export interface QueryPlan {
  /** normalized query / its phonetic form / the phonetic form of the glued query */
  norm: string;
  ph: string;
  compact: string;
  toks: QTok[];
  /** indices into toks that every result must match */
  req: number[];
  /** every distinct word of a long (pasted) query, beyond the 8 matched tokens; [] for short queries */
  words: string[];
  wordsPh: string[];
}

export const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'on', 'to', 'my', 'for', 'is', 'at', 'by', 'with']);
const MAX_PASTE_WORDS = 24;
/** a query with this many words may be a pasted listing ('Title by Author, Publisher, 2016') */
export const LONG_QUERY_WORDS = 4;

/** Returns null when the query has no letters or digits. */
export function planQuery(query: string): QueryPlan | null {
  const norm = normalizeText(String(query ?? '').slice(0, MAX_QUERY_CHARS));
  if (!norm) return null;
  const all = norm.split(' ');
  // a repeated word ('sri sri') is one requirement; one title word must not satisfy it twice
  const raws = [...new Set(all)].slice(0, MAX_QUERY_TOKENS);
  const hasContent = raws.some((r) => !STOP.has(r) && r.length >= 2);
  const toks: QTok[] = raws.map((r0) => {
    const raw = r0.length > MAX_TOKEN_LEN ? r0.slice(0, MAX_TOKEN_LEN) : r0;
    return {
      raw,
      ph: phoneticOfNormalized(raw),
      len: raw.length,
      digits: /^\d+$/.test(raw),
      optional: hasContent && STOP.has(raw),
    };
  });
  toks.forEach((t, i) => {
    if (i < toks.length - 1 && t.len === 1 && !t.digits) t.initial = true;
  });
  const req: number[] = [];
  toks.forEach((t, i) => {
    if (!t.optional) req.push(i);
  });
  const words = all.length >= LONG_QUERY_WORDS ? [...new Set(all)].slice(0, MAX_PASTE_WORDS) : [];
  return {
    norm,
    ph: phoneticOfNormalized(norm),
    compact: glued(norm),
    toks,
    req,
    words,
    wordsPh: words.map((w) => phoneticOfNormalized(w)),
  };
}

// ---------- token vs token ----------

/** How far scoreToken may go: literal words only, + small typos, + the costlier typo-in-prefix rules. */
export const LITERAL = 0;
export const TYPOS = 1;
export const DEEP = 2;
/** a score at or above this is an exact / prefix / phonetic-equal word, not a guess */
export const LITERAL_SCORE = 0.84;

/**
 * How well a typed token q matches a stored token r (0 = not at all, 1 = identical).
 * exact 1 > prefix .84-.98 > phonetic .9 / phonetic prefix .70-.80 > typo .62-.74.
 * `level` LITERAL stops after the phonetic rules, TYPOS adds one/two-edit typos, DEEP also tries
 * typo-inside-a-prefix and phonetic-typo.
 * Short words are strict (see QTok.strict): phonetic matches need 3+ phonetic letters and a phonetic prefix 5+ typed
 * letters ('zoo' is not 'suryakanthi'), a one-letter stored word only matches literally, and typos
 * keep the first letter (or swap one vowel-like letter for another).
 */
export function scoreToken(q: QTok, r: string, rph: string, level: number = TYPOS): number {
  if (r === q.raw) return 1;
  const rl = r.length;
  if (q.initial) return 0;
  if (q.digits) return q.len >= 3 && rl > q.len && r.startsWith(q.raw) ? 0.84 + 0.14 * (q.len / rl) : 0;
  if (rl > q.len && r.startsWith(q.raw)) return 0.84 + 0.14 * (q.len / rl);
  if (q.len < 3 || rl < 2) return 0;
  const pl = q.ph.length;
  if (pl < 3) return 0; // 'sss' / 'zoo' / 'ish' fold to one or two letters: not enough to call it the same word
  if (rph === q.ph) return 0.9;
  if (pl >= 4 && q.len >= 5 && rph.length > pl && rph.startsWith(q.ph)) return 0.7 + 0.1 * (pl / rph.length);
  if (level < TYPOS || q.len < 4) return 0;
  if (q.strict && q.len <= 5) return slip(q.raw, r) ? 0.74 : 0;
  if (!sameStart(q.raw, r)) return 0; // people rarely slip on the first letter ('pratham' is not 'ratham', 'mother' is not 'other')
  const maxEdit = q.len >= 8 ? 2 : 1;
  const diff = rl - q.len;
  if (diff <= maxEdit && diff >= -maxEdit) {
    const d = osa(q.raw, r, maxEdit);
    if (d <= maxEdit) return d === 1 ? 0.74 : 0.62;
  }
  return level >= DEEP ? deepScore(q, r, rph) : 0;
}

const VOWELISH = 'aeiouy';

/** Same first letter, or two vowel-like letters ('yatra' / 'iatra', 'ekam' / 'okam'): people rarely slip on a consonant at the start. */
function sameStart(a: string, b: string): boolean {
  return a[0] === b[0] || (VOWELISH.includes(a[0]) && VOWELISH.includes(b[0]));
}

/** Two words of one length that differ by one vowel swapped for another ('nenu' ~ 'nene'), or by two neighbouring letters swapped. */
function slip(a: string, b: string): boolean {
  if (a.length !== b.length || a[0] !== b[0]) return false;
  const d: number[] = [];
  for (let i = 1; i < a.length; i++) if (a[i] !== b[i]) d.push(i);
  if (d.length === 1) return VOWELISH.includes(a[d[0]]) && VOWELISH.includes(b[d[0]]);
  return d.length === 2 && d[1] === d[0] + 1 && a[d[0]] === b[d[1]] && a[d[1]] === b[d[0]];
}

function deepScore(q: QTok, r: string, rph: string): number {
  const pl = q.ph.length;
  if (pl >= 4 && rph.length - pl <= 1 && pl - rph.length <= 1 && osa(q.ph, rph, 1) <= 1) return 0.66;
  if (q.len >= 5 && r.length > q.len && osa(q.raw, r.slice(0, q.len), 1) <= 1) return 0.6;
  return 0;
}
