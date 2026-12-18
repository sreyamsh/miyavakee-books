// @vitest-environment node
// Invariants for the generated seed (scripts/build_data.py -> src/data/catalog.json) and the phonetic fixture.
import { describe, expect, it } from 'vitest';
import seedJson from '../src/data/catalog.json';
import phoneticCases from './fixtures/phonetic_cases.json';
import type { AgeCode, CatalogRecord, CatalogSeed } from '../src/types';

const seed = seedJson as unknown as CatalogSeed;
const records = seed.records;
const owned = records.filter((r) => r.source === 'owned');
const wishlist = records.filter((r) => r.source === 'wishlist');
const byId = new Map(records.map((r) => [r.id, r]));

const AGE_ORDER: AgeCode[] = ['B', 'K', 'M', 'T', 'A', 'C'];
const FORMATS = ['picture_book', 'chapter_book', 'activity_book', 'wordless_book', 'board_book', 'poetry', 'graphic_novel', 'tactile_book', 'comics'];
const TEXT_FIELDS = ['title', 'author', 'illustrator', 'publisher', 'language', 'bookFormat', 'genre', 'note', 'origin'] as const;

// Reference implementation of the shared normalisation spec (same steps the Python build uses).
const normalizeText = (s: string): string =>
  s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('&', ' and ')
    .replace(/['‘’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const STEPS: Array<[string, string]> = [['sh', 's'], ['ch', 'c'], ['th', 't'], ['dh', 'd'], ['bh', 'b'], ['kh', 'k'], ['gh', 'g'], ['jh', 'j'],
  ['ph', 'f'], ['w', 'v'], ['q', 'k'], ['x', 'ks'], ['z', 's'], ['c', 'k'], ['aa', 'a'], ['ee', 'i'], ['ii', 'i'], ['oo', 'u'], ['uu', 'u']];
const phoneticKey = (s: string): string =>
  STEPS.reduce((t, [a, b]) => t.split(a).join(b), normalizeText(s)).replace(/(\p{L})\1+/gu, '$1');
const stripArticle = (nt: string): string => nt.replace(/^(the|a) (?=.)/, '');
/** Same rule as authors_conflict in the build: blank on either side, or one shared name word (a one-letter slip counts as shared). */
const authorWords = (a: string): string[] => phoneticKey(a).split(' ').filter((t) => t.length > 1 && !/^(and|by|translated|translator|illustrated|illustrator|illustrations|written|edited|retold|adapted|dr|mr|mrs|ms|prof|the|of|with|tr|ill|ed|at|from|pictures|text)$/.test(t));
const withinOne = (a: string, b: string): boolean => {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    const d = [...a].map((c, i) => (c === b[i] ? -1 : i)).filter((i) => i >= 0);
    return d.length === 1 || (d.length === 2 && d[1] === d[0] + 1 && a[d[0]] === b[d[1]] && a[d[1]] === b[d[0]]);
  }
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  const i = [...s].findIndex((c, k) => c !== l[k]);
  return (i < 0 ? s.length : i) <= s.length && s.slice(i < 0 ? s.length : i) === l.slice((i < 0 ? s.length : i) + 1);
};
const authorsCompatible = (a: string, b: string): boolean => {
  const x = authorWords(a);
  const y = authorWords(b);
  return x.length === 0 || y.length === 0 || x.some((p) => y.some((q) => withinOne(p, q)));
};
const caseStats = (s: string) => {
  const cased = [...s].filter((c) => c !== c.toLowerCase() || c !== c.toUpperCase());
  return { n: cased.length, upper: cased.filter((c) => c !== c.toLowerCase()).length };
};

describe('catalog.json structure', () => {
  it('has the CatalogSeed envelope and consistent source counts', () => {
    expect(Number.isNaN(Date.parse(seed.generatedAt))).toBe(false);
    expect(seed.sources.owned).toBe(owned.length);
    expect(seed.sources.wishlist).toBe(wishlist.length);
    expect(seed.sources.Telugu + seed.sources.English + seed.sources.new).toBe(owned.length);
    expect(seed.sources['Books to buy']).toBe(wishlist.length);
    expect(seed.sources.wishlistRows).toBe(wishlist.reduce((n, r) => n + r.dupCount, 0));
  });

  it('has sane record counts', () => {
    expect(owned.length).toBeGreaterThanOrEqual(650); // Telugu / English / new (the owner chose to leave Sheet3 out)
    expect(owned.length).toBeLessThanOrEqual(800);
    expect(wishlist.length).toBeGreaterThanOrEqual(2600);
    expect(wishlist.length).toBeLessThanOrEqual(2800);
    expect(records.length).toBe(owned.length + wishlist.length);
  });

  it('has unique ids with the documented formats, owned before wishlist', () => {
    expect(new Set(records.map((r) => r.id)).size).toBe(records.length);
    for (const r of owned) expect(r.id).toMatch(/^owned:(telugu|english|new):\d+$/);
    for (const r of wishlist) expect(r.id).toMatch(/^wishlist:\d+$/);
    expect(records.slice(0, owned.length).every((r) => r.source === 'owned')).toBe(true);
  });

  it('gives every record all CatalogRecord fields with the right types', () => {
    for (const r of records) {
      for (const f of TEXT_FIELDS) expect(typeof r[f], `${r.id}.${f}`).toBe('string');
      expect(['owned', 'wishlist']).toContain(r.source);
      expect(Array.isArray(r.ageGroups)).toBe(true);
      expect(Array.isArray(r.srNos)).toBe(true);
      expect(Array.isArray(r.ownedMatches)).toBe(true);
      expect(Number.isInteger(r.copyCount) && r.copyCount >= 0).toBe(true);
      expect(Number.isInteger(r.dupCount) && r.dupCount >= 1).toBe(true);
      expect(r.language.length, `${r.id} language`).toBeGreaterThan(0);
    }
  });

  it('has clean text: non-empty titles, no stray whitespace or newlines', () => {
    for (const r of records) {
      expect(r.title.trim().length, r.id).toBeGreaterThan(0);
      for (const f of ['title', 'author', 'illustrator', 'publisher', 'genre', 'note'] as const) {
        expect(r[f], `${r.id}.${f}`).toBe(r[f].replace(/\s+/g, ' ').trim());
      }
    }
    expect(records.some((r) => r.author.includes(';') && /translated/i.test(r.author))).toBe(true);
  });

  it('never turns legend cells into books or notes', () => {
    const legend = /^(legend|age group|adults?|comics?|babies|kids|middle|teen)$|\((babies|kids|middle|teen)\)|^\d+\s*-\s*\d+\s*yrs?$/i;
    for (const r of records) {
      expect(legend.test(r.title.trim()), `${r.id} title ${r.title}`).toBe(false);
      expect(legend.test(r.note.trim()), `${r.id} note ${r.note}`).toBe(false);
    }
    expect(byId.get('owned:telugu:2')?.title).toBe('Nene buddigane unta'); // row 2 is a real book that shares a row with the legend
    expect(byId.get('owned:english:9')?.note).toBe('');
  });
});

describe('owned records', () => {
  it('uses valid age codes: unique, canonical order', () => {
    for (const r of owned) {
      expect(new Set(r.ageGroups).size).toBe(r.ageGroups.length);
      const idx = r.ageGroups.map((c) => AGE_ORDER.indexOf(c));
      expect(idx.every((i) => i >= 0), r.id).toBe(true);
      expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    }
    expect(byId.get('owned:english:109')?.ageGroups).toEqual([]); // '10+' is not a code
    expect(owned.some((r) => r.ageGroups.length > 1)).toBe(true); // K,M / T/M / B,K combos
  });

  it('normalises language and origin, with copies and notes parsed', () => {
    for (const r of owned) {
      expect(['Telugu', 'English', 'Bilingual', 'Multi', 'Other']).toContain(r.language);
      expect(['Telugu', 'English', 'new']).toContain(r.origin);
      expect(r.id.split(':')[1]).toBe(r.origin.toLowerCase());
      expect(r.copyCount).toBeGreaterThanOrEqual(1);
      expect(r.bookFormat).toBe('');
      expect(r.srNos).toEqual([]);
      expect(r.dupCount).toBe(1);
      expect(r.ownedMatches).toEqual([]);
    }
    expect(owned.filter((r) => r.copyCount === 2).length).toBeGreaterThanOrEqual(20);
    expect(owned.some((r) => r.note === 'hard bound')).toBe(true);
    expect(byId.get('owned:telugu:164')?.note).toBe('magazine');
    expect(byId.get('owned:english:191')?.note).toBe('hard bound (damaged)');
    expect(owned.every((r) => !/cop(y|ies)/i.test(r.note))).toBe(true);
  });

  it("imports the 'new' tab as Telugu books with genre and no publisher", () => {
    const fromNew = owned.filter((r) => r.origin === 'new');
    expect(fromNew.length).toBeGreaterThanOrEqual(80);
    for (const r of fromNew) {
      expect(r.language).toBe('Telugu');
      expect(r.publisher).toBe('');
      expect(r.ageGroups).toEqual(['A']); // adult Telugu literature
    }
    expect(fromNew.some((r) => r.genre === 'Novel')).toBe(true);
    expect(fromNew.some((r) => /kodavaganti/i.test(r.author))).toBe(false); // the one row without a title is skipped
  });

  it('leaves the Sheet3 register out of the seed (owner decision)', () => {
    expect(owned.some((r) => r.origin === 'Sheet3' || r.id.startsWith('owned:sheet3:'))).toBe(false);
    expect(seed.sources.Sheet3).toBeUndefined();
  });

  it('merges the same book listed twice with and without a translator tail', () => {
    const naa = owned.filter((r) => /^naa football$/i.test(r.title));
    expect(naa).toHaveLength(1);
    expect(naa[0].copyCount).toBe(2);
  });

  it("has the 'Bhale Bathu' record with its author", () => {
    const hit = owned.find((r) => r.title.toLowerCase() === 'bhale bathu');
    expect(hit).toBeDefined();
    expect(hit?.author.toLowerCase()).toContain('sutayev');
    expect(hit?.publisher).toBe('Manchi pusthakam');
  });

  it('collapses publisher spelling variants to one display name', () => {
    const pubs = [...new Set(owned.map((r) => r.publisher).filter(Boolean))];
    expect(new Set(pubs.map((p) => p.toLowerCase())).size).toBe(pubs.length);
    expect(pubs).toContain('Tulika publishers');
    expect(pubs.filter((p) => /^manchi pusthakam$/i.test(p))).toHaveLength(1);
  });

  it('does not leave all-lowercase or SHOUTING display strings', () => {
    for (const r of owned) {
      for (const f of ['title', 'author', 'illustrator', 'publisher'] as const) {
        const { n, upper } = caseStats(r[f]);
        if (n >= 4) expect(upper, `${r.id}.${f} "${r[f]}" is all lowercase`).toBeGreaterThan(0);
        if (n >= 4) expect(upper / n, `${r.id}.${f} "${r[f]}" is mostly uppercase`).toBeLessThanOrEqual(0.7);
      }
    }
  });
});

describe('wishlist records', () => {
  it('has valid formats and languages', () => {
    for (const r of wishlist) {
      expect(r.bookFormat === '' || FORMATS.includes(r.bookFormat), r.id).toBe(true);
      expect(['English', 'Bilingual']).toContain(r.language);
      expect(r.origin).toBe('Books to buy');
      expect(r.copyCount).toBe(0);
      expect(r.publisher).toBe('');
      expect(r.ageGroups).toEqual([]);
    }
    expect(wishlist.filter((r) => r.bookFormat === '').length).toBeLessThanOrEqual(2);
    expect(new Set(wishlist.map((r) => r.bookFormat)).size).toBeGreaterThanOrEqual(9);
  });

  it('merges identical title+author rows and keeps every Sr No exactly once', () => {
    const all = wishlist.flatMap((r) => r.srNos);
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBe(2900);
    for (const r of wishlist) {
      expect(r.srNos.length).toBe(r.dupCount);
      expect([...r.srNos].sort((a, b) => a - b)).toEqual(r.srNos);
      expect(r.id).toBe(`wishlist:${r.srNos[0]}`);
    }
    expect(wishlist.filter((r) => r.dupCount > 1).length).toBeGreaterThanOrEqual(150);
    const keys = wishlist.map((r) => `${normalizeText(r.title)}|${normalizeText(r.author)}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('has the misspelt Cricus Ship record and title-cases SHOUTING titles', () => {
    expect(wishlist.some((r) => /^the cricus ship$/i.test(r.title))).toBe(true);
    expect(wishlist.some((r) => r.title === 'The Circle of Fate')).toBe(true); // was THE CIRCLE OF FATE
    for (const r of wishlist) {
      const { n, upper } = caseStats(r.title);  // short acronyms (DNA) and catalogue codes (2068B46E) are kept as typed
      if (n >= 4 && !/\d/.test(r.title)) expect(upper / n, `${r.id} "${r.title}"`).toBeLessThanOrEqual(0.7);
    }
  });
});

describe('review fixes', () => {
  it('has no placeholder authors (Unknown, NA, 10 & Above, ...)', () => {
    const junk = new Set(['unknown', 'unknown author', 'na', 'n a', 'nill', 'nil', 'anonymous', 'different authors', '10 and above', 'not given', 'no', 'none']);
    for (const r of records) {
      expect(junk.has(normalizeText(r.author)), `${r.id} author "${r.author}"`).toBe(false);
      expect(junk.has(normalizeText(r.illustrator)), `${r.id} illustrator "${r.illustrator}"`).toBe(false);
    }
  });

  it('merges a wishlist title listed with its author written another way', () => {
    const once = (title: string, author: RegExp) => {
      const hits = wishlist.filter((w) => w.title.toLowerCase() === title.toLowerCase() && (author.test(w.author) || w.author === ''));
      expect(hits, title).toHaveLength(1);
      return hits[0];
    };
    expect(once('The Carrot Seed', /krauss/i).dupCount).toBeGreaterThanOrEqual(2);
    expect(once("Charlotte's Web", /white/i).srNos.length).toBeGreaterThanOrEqual(2);
    expect(once('The Adventures Of Huckleberry Finn', /twain/i).dupCount).toBeGreaterThanOrEqual(2);
    // different books with one title stay apart
    expect(wishlist.filter((w) => w.title === 'Lost and Found').length).toBeGreaterThanOrEqual(1);
  });

  it('does not leave a title or author with two or more SHOUTED words', () => {
    const keep = new Set('TV DIY DNA USA UK UN UAE ABC ADP NBT CD DVD HB II III IV VI VII VIII IX XI XII'.split(' '));
    const shouted = (s: string) => (s.match(/[\p{L}']+/gu) ?? []).filter((w) => w.replace(/[^\p{L}]/gu, '').length >= 3 && w === w.toUpperCase() && w !== w.toLowerCase() && !keep.has(w));
    for (const r of records) {
      for (const f of ['title', 'author'] as const) expect(shouted(r[f]).length, `${r.id}.${f} "${r[f]}"`).toBeLessThan(2);
    }
  });

  it('gives the plan example a sentence-case title', () => {
    const w = wishlist.find((r) => /^nasreen's secret school nasreenka/i.test(r.title));
    expect(w?.title).toBe("Nasreen's Secret School Nasreenka Gopniya School");
  });

  it('keeps look-alike titles with other authors as close matches, not exact ones', () => {
    for (const [wid, oid] of [['wishlist:1348', 'owned:english:89'], ['wishlist:2414', 'owned:english:57']] as const) {
      const m = byId.get(wid)?.ownedMatches.find((x) => x.id === oid);
      expect(m?.kind, wid).toBe('close');
    }
  });

  it('does not let a different volume or reading level count as the owned book', () => {
    const w261 = wishlist.find((r) => /^The Adventures of Tom Sawyer - Easy English Story/.test(r.title));
    expect(w261?.ownedMatches ?? []).toEqual([]);
    const w283 = wishlist.find((r) => /^Stories From Panchatantra Book IV$/.test(r.title));
    expect(w283?.ownedMatches ?? []).toEqual([]);
  });
});

describe('ownedMatches (cross-list overlap)', () => {
  it('resolves to owned records, max 3, exact first then score descending', () => {
    for (const r of wishlist) {
      expect(r.ownedMatches.length).toBeLessThanOrEqual(3);
      r.ownedMatches.forEach((m, i) => {
        expect(byId.get(m.id)?.source, `${r.id} -> ${m.id}`).toBe('owned');
        expect(['exact', 'close']).toContain(m.kind);
        expect(m.score).toBeGreaterThan(0);
        expect(m.score).toBeLessThanOrEqual(1);
        if (m.kind === 'close') expect(m.score).toBeLessThan(1);
        if (i > 0) {
          const prev = r.ownedMatches[i - 1];
          expect(prev.kind === 'exact' || m.kind === 'close').toBe(true);
          if (prev.kind === m.kind) expect(prev.score).toBeGreaterThanOrEqual(m.score);
        }
      });
      expect(new Set(r.ownedMatches.map((m) => m.id)).size).toBe(r.ownedMatches.length);
    }
    expect(owned.every((r) => r.ownedMatches.length === 0)).toBe(true);
  });

  it("marks 'exact' only for equal titles (ignoring a leading the/a) and never misses one", () => {
    const ownedByTitle = new Map<string, CatalogRecord[]>();
    for (const o of owned) {
      const k = stripArticle(normalizeText(o.title));
      ownedByTitle.set(k, [...(ownedByTitle.get(k) ?? []), o]);
    }
    let exact = 0;
    for (const w of wishlist) {
      const same = ownedByTitle.get(stripArticle(normalizeText(w.title))) ?? [];
      const exactIds = w.ownedMatches.filter((m) => m.kind === 'exact').map((m) => m.id);
      for (const id of exactIds) expect(same.map((o) => o.id), `${w.id}`).toContain(id);
      // an equal title by a different named author is only a look-alike: close, not exact
      const sameBook = same.filter((o) => authorsCompatible(w.author, o.author));
      expect(exactIds.length, `${w.id} "${w.title}"`).toBe(Math.min(sameBook.length, 3));
      for (const o of same.filter((x) => !sameBook.includes(x))) {
        const m = w.ownedMatches.find((x) => x.id === o.id);
        if (m) expect(m.kind, `${w.id} ~ ${o.id}`).toBe('close');
      }
      exact += exactIds.length > 0 ? 1 : 0;
    }
    expect(exact).toBeGreaterThanOrEqual(45);
    expect(exact).toBeLessThanOrEqual(70);
  });

  it("has the 'Black Beauty' exact match", () => {
    const w = wishlist.find((r) => r.title === 'Black Beauty');
    expect(w).toBeDefined();
    const m = w?.ownedMatches[0];
    expect(m?.kind).toBe('exact');
    expect(byId.get(m?.id ?? '')?.title.toLowerCase()).toBe('black beauty');
  });

  it('finds the known typo / transliteration / bilingual near-matches', () => {
    const closeTo = (wTitle: RegExp, oTitle: RegExp) =>
      wishlist.some((w) => wTitle.test(w.title) && w.ownedMatches.some((m) => m.kind === 'close' && oTitle.test(byId.get(m.id)?.title ?? '')));
    expect(closeTo(/^David copperfild$/i, /^david copperfield$/i)).toBe(true);
    expect(closeTo(/^Pinnocchio$/i, /^pinocchio$/i)).toBe(true);
    expect(closeTo(/^Tales of Tenali Raman$/i, /^tales of tenali rama$/i)).toBe(true);
    expect(closeTo(/^Under the neem tree$/i, /^under the need tree$/i)).toBe(true);
    expect(closeTo(/^Tales From Shakespeare$/i, /^tales from shakespeare 2$/i)).toBe(true);
    expect(closeTo(/^Babies in My Heart Dil Main/i, /^babies in my heart/i)).toBe(true); // concatenated bilingual title
    expect(closeTo(/^Nasreen's Secret School A True Story/i, /^nasreen rahasya/i)).toBe(true); // translated edition, same author
  });

  it('keeps the number of close matches in a reviewed range', () => {
    const close = wishlist.flatMap((w) => w.ownedMatches.filter((m) => m.kind === 'close'));
    expect(close.length).toBeGreaterThanOrEqual(25);
    expect(close.length).toBeLessThanOrEqual(90);
    expect(wishlist.filter((w) => w.ownedMatches.length > 0).length).toBeLessThanOrEqual(140);
  });

  it('does not match unrelated titles that merely share words', () => {
    const noClose = ['The Circus Ship', 'The Carrot Seed', 'The Tiny Seed', 'Stories of Africa', 'Hello Moon'];
    for (const t of noClose) {
      const w = wishlist.find((r) => r.title.toLowerCase().replace(/"/g, '') === t.toLowerCase());
      expect(w, t).toBeDefined();
      expect(w?.ownedMatches.filter((m) => m.kind === 'close') ?? [], t).toEqual([]);
    }
  });
});

describe('phonetic_cases.json fixture', () => {
  const cases = phoneticCases as unknown as Array<[string, string, string]>;

  it('has at least 60 well-formed cases covering Latin and non-Latin input', () => {
    expect(cases.length).toBeGreaterThanOrEqual(60);
    for (const c of cases) {
      expect(c).toHaveLength(3);
      expect(c.every((x) => typeof x === 'string')).toBe(true);
    }
    expect(cases.filter(([s]) => /[^\u0000-ɏ]/.test(s)).length).toBeGreaterThanOrEqual(6);
    expect(cases.some(([s]) => /&/.test(s))).toBe(true);
    expect(cases.some(([s]) => /['’]/.test(s))).toBe(true);
    expect(cases.some(([s]) => /[À-ſ]/.test(s))).toBe(true);
  });

  it('is reproduced exactly by the reference TypeScript implementation of the spec', () => {
    for (const [input, norm, phon] of cases) {
      expect(normalizeText(input), JSON.stringify(input)).toBe(norm);
      expect(phoneticKey(input), JSON.stringify(input)).toBe(phon);
    }
  });

  it('satisfies the spec invariants', () => {
    for (const [, norm, phon] of cases) {
      expect(norm).toBe(norm.trim());
      expect(norm).not.toMatch(/\s{2,}|[^\p{L}\p{N} ]|\p{Lu}/u);
      expect(phon).not.toMatch(/[wqxzc]|(\p{L})\1/u);
    }
    const key = (s: string) => cases.find(([x]) => x === s)?.[2];
    expect(key('patthashala')).toBe(key('pathasala'));
    expect(key('Pothan Bhagavatam')).toBeDefined();
    expect(key("Nasreen's Secret School")).toBe(key('Nasreen’s Secret School'));
    expect(key('Tom & Jerry')).toBe(key('Tom and Jerry'));
    expect(cases.find(([x]) => x === '100 Books')?.[2]).toBe('100 buks'); // digits are never collapsed
  });
});
