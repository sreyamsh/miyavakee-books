// Text normalization shared by search, import and export.
// normalizeText / phoneticKey follow the project spec LITERALLY: the Python build script
// (scripts/build_data.py) implements the same steps and a parity test compares them.

import type { AgeCode } from '../types';

const COMBINING_MARKS = /\p{M}+/gu;
const APOSTROPHES = /['‘’]/g;
const NON_ALNUM = /[^\p{L}\p{N}]+/gu;
const MULTI_SPACE = /\s+/g;

/**
 * NFKD -> drop combining marks -> lowercase -> '&' becomes ' and ' -> apostrophes vanish ->
 * every non letter/digit becomes a space -> collapse whitespace -> trim.
 */
export function normalizeText(s: string): string {
  if (!s) return '';
  return String(s)
    .normalize('NFKD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(APOSTROPHES, '')
    .replace(NON_ALNUM, ' ')
    .replace(MULTI_SPACE, ' ')
    .trim();
}

// Phonetic folding rules, applied strictly in this order (each is a global replace).
const PHONETIC_STEPS: ReadonlyArray<readonly [RegExp, string]> = [
  // digraphs
  [/sh/g, 's'],
  [/ch/g, 'c'],
  [/th/g, 't'],
  [/dh/g, 'd'],
  [/bh/g, 'b'],
  [/kh/g, 'k'],
  [/gh/g, 'g'],
  [/jh/g, 'j'],
  [/ph/g, 'f'],
  // single letters
  [/w/g, 'v'],
  [/q/g, 'k'],
  [/x/g, 'ks'],
  [/z/g, 's'],
  [/c/g, 'k'],
  // vowel folding
  [/aa/g, 'a'],
  [/ee/g, 'i'],
  [/ii/g, 'i'],
  [/oo/g, 'u'],
  [/uu/g, 'u'],
];
const SAME_LETTER_RUN = /(\p{L})\1+/gu;

/**
 * Transliteration-tolerant key: 'Patthashala', 'pathasala' and 'paathshaala' all fold to the
 * same string. Spaces are kept so word boundaries survive.
 */
export function phoneticKey(s: string): string {
  return phoneticOfNormalized(normalizeText(s));
}

/** phoneticKey for a string that already went through normalizeText (skips the re-normalize). */
export function phoneticOfNormalized(normalized: string): string {
  let out = normalized;
  if (!out) return '';
  for (const [re, rep] of PHONETIC_STEPS) out = out.replace(re, rep);
  return out.replace(SAME_LETTER_RUN, '$1');
}

/** Normalized words of a string (no empty tokens). */
export function tokenize(s: string): string[] {
  const n = normalizeText(s);
  return n ? n.split(' ') : [];
}

// ---------- display cleanup (mirrors scripts/build_data.py so imports match the seed) ----------

const SMALL_WORDS = new Set('a an the and but or nor for of in on at to by as vs'.split(' '));
const UPPER_KEEP = new Set(
  'TV DIY DNA USA UK UN UAE ABC ADP NBT CD DVD HB II III IV VI VII VIII IX XI XII'.split(' '),
);
const WORD_CH = /[\p{L}\p{N}\p{M}]/u;
const IS_ALPHA = /^\p{L}$/u;
const HAS_DIGIT = /\p{Nd}/u;
const HAS_ALPHA = /\p{L}/u;

const isUp = (c: string) => c !== c.toLowerCase();
const isLow = (c: string) => c !== c.toUpperCase();
const titleChar = (c: string) => c.toUpperCase();

const SHOUT_WORD = /[\p{L}\p{N}\p{M}]+(?:['\u2019][\p{L}\p{N}\p{M}]+)*/gu;

/** An all-caps word of 3+ letters that is not a kept acronym and has no digit. */
function isShouting(word: string): boolean {
  const letters = Array.from(word).filter((c) => isUp(c) || isLow(c));
  return letters.length >= 3 && word === word.toUpperCase() && word !== word.toLowerCase() && !UPPER_KEEP.has(word) && !HAS_DIGIT.test(word);
}

/**
 * Mixed-case string with two or more SHOUTED words ('NASREEN'S SECRET SCHOOL Nasreenka ...'):
 * title-case just those words, leave the rest alone.
 */
function recaseShoutingWords(s: string): string {
  const shouted = Array.from(s.matchAll(SHOUT_WORD)).filter((m) => isShouting(m[0]));
  if (shouted.length < 2) return s;
  let out = '';
  let last = 0;
  for (const m of shouted) {
    const idx = m.index ?? 0;
    const chars = Array.from(m[0]);
    out += s.slice(last, idx) + chars[0] + chars.slice(1).join('').toLowerCase();
    last = idx + m[0].length;
  }
  return out + s.slice(last);
}

/**
 * Title-case an all-lowercase or mostly (>70%) uppercase string. A mixed-case string is left
 * alone ('NASA Book', 'iPad Tales') except for two or more SHOUTED words, which are re-cased. Small words stay lowercase except at the start of a
 * clause (string start, or after : ; / ? ! ( [ or a spaced dash). Initials ('V.') stay uppercase.
 */
export function smartTitleCase(s: string): string {
  if (!s) return '';
  const chars = Array.from(String(s));
  let n = 0;
  let up = 0;
  for (const c of chars) {
    const u = isUp(c);
    if (u || isLow(c)) {
      n++;
      if (u) up++;
    }
  }
  if (n === 0) return String(s);
  if (up !== 0 && up / n <= 0.7) return recaseShoutingWords(String(s));
  const upperMode = up > 0;
  const L = chars.length;
  const out: string[] = [];
  let i = 0;
  let atStart = true;
  while (i < L) {
    const c = chars[i];
    if (!WORD_CH.test(c)) {
      out.push(c);
      if (
        ':;/?!(['.includes(c) ||
        ('-\u2013\u2014'.includes(c) && i > 0 && i < L - 1 && chars[i - 1] === ' ' && chars[i + 1] === ' ')
      ) {
        atStart = true;
      }
      i++;
      continue;
    }
    let j = i + 1;
    while (
      j < L &&
      (WORD_CH.test(chars[j]) || ((chars[j] === "'" || chars[j] === '\u2019') && j + 1 < L && IS_ALPHA.test(chars[j + 1])))
    ) {
      j++;
    }
    const word = chars.slice(i, j).join('');
    const low = word.toLowerCase();
    const hasDigit = HAS_DIGIT.test(word);
    if (upperMode && (UPPER_KEEP.has(word) || (hasDigit && HAS_ALPHA.test(word)))) {
      out.push(word);
    } else if (j - i === 1 && IS_ALPHA.test(word) && j < L && chars[j] === '.') {
      out.push(word.toUpperCase());
    } else if (!atStart && SMALL_WORDS.has(low)) {
      out.push(low);
    } else if (IS_ALPHA.test(word[0] ?? '')) {
      const first = Array.from(word)[0];
      out.push(titleChar(first) + Array.from(low).slice(1).join(''));
    } else {
      out.push(low);
    }
    atStart = false;
    i = j;
  }
  return out.join('');
}

/** Placeholders typed instead of an author (mirrors JUNK_AUTHORS in scripts/build_data.py); matched on normalizeText(). */
export const JUNK_AUTHORS: ReadonlySet<string> = new Set([
  'unknown', 'unknown author', 'na', 'n a', 'nill', 'nil', 'anonymous', 'different authors', '10 and above', 'not given', 'no', 'none',
]);

/** One spelling for a publisher that appears under two names (mirrors PUBLISHER_CANON in scripts/build_data.py); keys are lower-case. */
export const PUBLISHER_CANON: Readonly<Record<string, string>> = {
  tulika: 'Tulika publishers',
  'national book trust': 'National Book Trust, India',
};

/** Newlines -> '; ', collapse whitespace, trim stray separators. */
export function cleanAuthor(s: string): string {
  if (!s) return '';
  const joined = String(s).trim().replace(/\s*[\r\n]+\s*/g, '; ');
  return joined.replace(/\s+/g, ' ').replace(/^[; ]+|[; ]+$/g, '');
}

/**
 * The cleaning every imported title / author / publisher goes through: collapse whitespace
 * (authors: newlines become '; ') and smart-title-case.
 */
export function cleanDisplay(s: string, opts: { author?: boolean } = {}): string {
  if (!s) return '';
  const text = opts.author ? cleanAuthor(s) : String(s).replace(/\s+/g, ' ').trim();
  if (opts.author && JUNK_AUTHORS.has(normalizeText(text))) return '';
  return smartTitleCase(text);
}

// ---------- age groups & language ----------

const AGE_ORDER: AgeCode[] = ['B', 'K', 'M', 'T', 'A', 'C'];
const AGE_WORDS = new Map<string, AgeCode>(
  Object.entries({
    BABY: 'B', BABIES: 'B', KID: 'K', KIDS: 'K', MIDDLE: 'M', MID: 'M',
    TEEN: 'T', TEENS: 'T', TEENAGER: 'T', ADULT: 'A', ADULTS: 'A', COMIC: 'C', COMICS: 'C',
  } as Record<string, AgeCode>),
);

/**
 * 'K,M' -> ['K','M'], 'T/M' -> ['M','T'], 'k' -> ['K'], 'Adult' -> ['A'], 'Comic' -> ['C'],
 * 'B (babies)' -> ['B']. Result is in canonical order B,K,M,T,A,C. Anything else (e.g. '10+')
 * is ignored; use unknownAgeTokens() to report it.
 */
export function parseAgeCodes(s: string): AgeCode[] {
  const found = new Set<AgeCode>();
  for (const tok of ageTokens(s)) {
    const code = ageCodeOf(tok);
    if (code) found.add(code);
  }
  return AGE_ORDER.filter((c) => found.has(c));
}

/** Age-group tokens that parseAgeCodes could not understand (for import warnings). */
export function unknownAgeTokens(s: string): string[] {
  return ageTokens(s).filter((tok) => !ageCodeOf(tok));
}

function ageCodeOf(tok: string): AgeCode | undefined {
  if (tok.length === 1) return AGE_ORDER.find((c) => c === tok);
  return AGE_WORDS.get(tok);
}

function ageTokens(s: string): string[] {
  if (!s) return [];
  return String(s)
    .toUpperCase()
    .replace(/\([^)]*\)/g, ' ')
    .split(/[\s,/;&+]+/)
    .filter(Boolean);
}

const LANGUAGE_ALIASES = new Map<string, string>(Object.entries({
  telugu: 'Telugu',
  english: 'English',
  'american english': 'English',
  'british english': 'English',
  'indian english': 'English',
  bilingual: 'Bilingual',
  biling: 'Bilingual',
  multi: 'Multi',
  multilingual: 'Multi',
  multiple: 'Multi',
  other: 'Other',
  'picture book': 'Other', // the register's wordless picture books carry no language
}));

/** 'telugu ' -> 'Telugu', 'American English' -> 'English', '3. Biling - T/E' -> 'Bilingual'. */
export function normalizeLanguage(s: string): string {
  if (!s) return '';
  const raw = String(s).replace(/^\s*\d+\s*[.)]\s*/, '').replace(MULTI_SPACE, ' ').trim().toLowerCase();
  if (!raw) return '';
  const hit = LANGUAGE_ALIASES.get(raw);
  if (hit) return hit;
  if (raw.startsWith('bil')) return 'Bilingual';
  if (raw.startsWith('multi')) return 'Multi';
  // unknown language: keep it readable ('hindi' -> 'Hindi')
  return raw.replace(/(^|[\s-])(\p{L})/gu, (_m, sep: string, c: string) => sep + c.toUpperCase());
}
