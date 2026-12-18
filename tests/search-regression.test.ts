// @vitest-environment node
// Regression tests for the search review (short words, pasted listings, typos in short words,
// twins of a bought book, glued words, number tokens). Everything runs on the real catalog.
import { describe, expect, it } from 'vitest';
import seed from '../src/data/catalog.json';
import { normalizeText } from '../src/lib/normalize';
import { buildIndex, checkQuery, CONFIDENT_SCORE, searchRecords } from '../src/lib/search';
import type { CatalogRecord, CatalogSeed, FairPurchase } from '../src/types';

const records = (seed as unknown as CatalogSeed).records;
const index = buildIndex(records);
const run = (q: string, purchases: FairPurchase[] = []) => checkQuery(index, q, purchases);
const confident = <T extends { score: number }>(hits: T[]) => hits.filter((h) => h.score >= CONFIDENT_SCORE);

const purchase = (over: Partial<FairPurchase>): FairPurchase => ({
  id: 'p1',
  recordId: null,
  title: '',
  author: '',
  publisher: '',
  language: 'English',
  stall: '',
  price: '',
  boughtAt: 1_700_000_000_000,
  unlisted: true,
  ...over,
});

/** every query word is a word of the book's text, or starts one (nothing 'matched' by sound or typo alone) */
function literal(q: string, r: CatalogRecord): boolean {
  const words = normalizeText(`${r.title} ${r.author} ${r.publisher}`).split(' ');
  return normalizeText(q)
    .split(' ')
    .filter((t) => t.length >= 2)
    .every((t) => words.some((w) => w === t || w.startsWith(t)));
}

describe('short words no longer produce absurd Already Owned cards', () => {
  it.each(['zoo', 'emma', 'sri sri', 'roo roo', 'kari', 'sss', 'zzzzzzzzz', 'ish', 'hike'])('%j: every confident owned hit has literal word support', (q) => {
    for (const h of confident(run(q).owned)) expect(literal(q, h.record), `${q} -> ${h.record.title}`).toBe(true);
  });

  it("'zoo' ranks the real Zoo book first, not a title it merely sounds like", () => {
    const top = run('zoo').owned[0];
    expect(top.record.title).toMatch(/zoo/i);
    expect(run('zoo').owned.some((h) => /suryakanthi/i.test(h.record.title) && h.score >= CONFIDENT_SCORE)).toBe(false);
  });

  it('a one-word query that is a real word does not match other words by a loose typo', () => {
    for (const q of ['cave', 'raft', 'goal']) {
      for (const h of confident(run(q).owned)) expect(literal(q, h.record), `${q} -> ${h.record.title}`).toBe(true);
    }
  });

  it('a number token is a whole number: issue 2 is not issue 22 or 23', () => {
    const r = run('thumbi 2');
    for (const h of confident(r.owned)) expect(/\b2\b/.test(normalizeText(h.record.title)), h.record.title).toBe(true);
    expect(confident(run('thumbi 22').owned).length).toBeGreaterThan(0);
  });

  it('a repeated word counts once', () => {
    expect(run('sri sri').owned.map((h) => h.record.id)).toEqual(run('sri').owned.map((h) => h.record.id).slice(0, run('sri sri').owned.length));
  });

  it('typos that matter still work: vowel slips, swaps and typos in longer words', () => {
    const titleOf = (q: string, group: 'owned' | 'wishlist') => run(q)[group].filter((h) => h.score >= CONFIDENT_SCORE).slice(0, 3).map((h) => h.record.title.toLowerCase());
    expect(titleOf('nenu buddigane unta', 'owned').some((t) => t.startsWith('nene buddigane'))).toBe(true);
    expect(titleOf('david copperfild', 'wishlist').some((t) => t.includes('copperfi'))).toBe(true);
    expect(titleOf('cricus', 'wishlist').some((t) => t.includes('circus'))).toBe(true);
  });
});

describe('a typo in a short word of a longer query', () => {
  it("'the cat in teh hat' still finds The Cat in the Hat, confidently", () => {
    const hit = run('the cat in teh hat').owned.find((h) => /^the cat in the hat$/i.test(h.record.title));
    expect(hit && hit.score >= CONFIDENT_SCORE).toBe(true);
  });

  it("'mri nuvvu em isthaavu' finds Mari Nuvvu Em Isthaavu", () => {
    const hit = run('mri nuvvu em isthaavu').owned.find((h) => /mari nuvvu em isthaavu/i.test(h.record.title));
    expect(hit && hit.score >= CONFIDENT_SCORE).toBe(true);
  });

  it("'nasren secret school' reaches Nasreen's Secret School (typo plus a possessive)", () => {
    const hit = run('nasren secret school').wishlist[0];
    expect(hit.record.title).toMatch(/^Nasreen's Secret School/);
    expect(hit.score).toBeGreaterThanOrEqual(CONFIDENT_SCORE);
  });

  it('a real word that is not in the title is not rescued as a typo', () => {
    // 'bat' is a word of the catalog; 'cat bat' must not become 'The Cat in the Hat'
    expect(run('cat bat').owned.some((h) => /^the cat in the hat$/i.test(h.record.title) && h.score >= 0.6)).toBe(false);
  });
});

describe('pasted listings and long queries', () => {
  const cases: Array<[string, RegExp, 'owned' | 'wishlist']> = [
    ['Pinocchio Carlo Collodi Penguin Classics', /^Pinocchio$/, 'wishlist'],
    ['Pinocchio Carlo Collodi Penguin Classics', /^Pinocchio$/, 'owned'],
    ["Harold's Circus (Hardcover) by Crockett Johnson, 2005", /^Harold's Circus$/, 'wishlist'],
    ['Matilda by Roald Dahl Puffin 2016 paperback illustrated by Quentin Blake', /^Matilda$/, 'wishlist'],
    ['The Circus Ship Chris Van Dusen Candlewick Press 2009 picture book ages 4-8', /Circus Ship/, 'wishlist'],
    ['David Copperfield Charles Dickens Orient Longman paperback', /^David Copperfield$/, 'owned'],
  ];
  it.each(cases)('%j finds %s in %s', (q, re, group) => {
    const hit = run(q)[group].find((h) => re.test(h.record.title));
    expect(hit, q).toBeDefined();
    expect(hit!.score).toBeGreaterThanOrEqual(CONFIDENT_SCORE);
  });

  it('does not find a generic owned title inside every long wishlist title', () => {
    const q = 'National Geographic Kids Space Encyclopedia, 2nd Edition A Tour of Our Solar System and Beyond';
    expect(confident(run(q).owned).map((h) => h.record.title)).not.toContain('For Kids by Kids');
  });

  it('long queries are fast (no typo-net scan)', () => {
    const q = 'The Whale Who Wanted to Be Small and the Elephant Who Wished to Fly Over the Moon and Back Again';
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) run(`${q} ${i}`);
    expect((performance.now() - t0) / 5).toBeLessThan(80);
  });
});

describe('words typed together and word boundaries', () => {
  it("glued words: 'circusship' and 'bullimattiillu'", () => {
    expect(run('circusship').wishlist.some((h) => /^The Circus Ship$/.test(h.record.title) && h.score >= CONFIDENT_SCORE)).toBe(true);
    expect(run('bullimattiillu').owned.some((h) => /bulli matti illu/i.test(h.record.title) && h.score >= CONFIDENT_SCORE)).toBe(true);
  });

  it('a compact match does not start in the middle of a word and run across the next one', () => {
    for (const q of ['chalam', 'rinchin', 'ashwin', 'regan']) {
      for (const h of searchRecords(index, q, { limit: 20 })) {
        if (h.matchedField !== 'title') continue;
        const compact = normalizeText(h.record.title).replace(/ /g, '');
        const inOneWord = normalizeText(h.record.title).split(' ').some((w) => w.includes(q));
        // a title hit is a word match (score band >= .6) or the glued words; never a mid-word run across a boundary
        if (compact.includes(q) && !inOneWord) expect(h.score, `${q} -> ${h.record.title}`).toBeGreaterThanOrEqual(0.7);
      }
    }
  });
});

describe('a bought book hides its spelling twins on the wishlist', () => {
  it("buying 'The Cricus Ship' hides 'The Circus Ship' (and the reverse)", () => {
    const bought = purchase({ id: 'a', recordId: 'wishlist:4', title: 'The Cricus Ship', author: 'Chris Van Dusen', unlisted: false });
    const after = run('cricus ship', [bought]);
    expect(after.wishlist.map((h) => h.record.id)).not.toContain('wishlist:2288');
    expect(after.bought.map((b) => b.purchase.id)).toEqual(['a']);
    const reverse = run('circus ship', [purchase({ id: 'b', recordId: 'wishlist:2288', title: 'The Circus Ship', author: 'Chris Van Dusen', unlisted: false })]);
    expect(reverse.wishlist.map((h) => h.record.id)).not.toContain('wishlist:4');
  });

  it('colour / color twins by the same author are one book', () => {
    const idx = buildIndex([
      { ...records[0], id: 'wishlist:a', source: 'wishlist', title: 'The Colour Dance Festival', author: 'Jane Roe', ownedMatches: [], srNos: [1] },
      { ...records[0], id: 'wishlist:b', source: 'wishlist', title: 'The Color Dance Festival', author: 'Jane Roe', ownedMatches: [], srNos: [2] },
    ]);
    const r = checkQuery(idx, 'dance festival', [purchase({ recordId: 'wishlist:a', title: 'The Colour Dance Festival', author: 'Jane Roe', unlisted: false })]);
    expect(r.wishlist.map((h) => h.record.id)).toEqual([]);
  });

  it('different volumes, different authors and short titles stay on the wishlist', () => {
    const base = { ...records[0], source: 'wishlist' as const, ownedMatches: [], srNos: [1] };
    const idx = buildIndex([
      { ...base, id: 'wishlist:v2', title: 'Sapiens Volume 2', author: 'Yuval Harari' },
      { ...base, id: 'wishlist:v3', title: 'Sapiens Volume 3', author: 'Yuval Harari' },
      { ...base, id: 'wishlist:o1', title: 'Queen of Fire', author: 'A Writer' },
      { ...base, id: 'wishlist:o2', title: 'Queen of Ice', author: 'A Writer' },
      { ...base, id: 'wishlist:o3', title: 'Lightning Strikes Twice', author: 'Some Author' },
      { ...base, id: 'wishlist:o4', title: 'Lightning Strikes Twice', author: 'Other Person' },
    ]);
    const buy = (id: string, title: string, author: string) => purchase({ recordId: id, title, author, unlisted: false });
    expect(checkQuery(idx, 'sapiens volume', [buy('wishlist:v2', 'Sapiens Volume 2', 'Yuval Harari')]).wishlist.map((h) => h.record.id)).toEqual(['wishlist:v3']);
    expect(checkQuery(idx, 'queen of', [buy('wishlist:o1', 'Queen of Fire', 'A Writer')]).wishlist.map((h) => h.record.id)).toEqual(['wishlist:o2']);
    expect(checkQuery(idx, 'lightning strikes', [buy('wishlist:o3', 'Lightning Strikes Twice', 'Some Author')]).wishlist.map((h) => h.record.id)).toEqual(['wishlist:o4']);
  });
});

describe('author initials', () => {
  it("'jk rowling', 'cs lewis' and 'rk narayan' find authors written 'J. K. Rowling', 'C. S. Lewis', 'R. K. Narayan'", () => {
    const top = (q: string) => run(q).wishlist.filter((h) => h.score >= CONFIDENT_SCORE).slice(0, 8).map((h) => h.record.author);
    expect(top('jk rowling').some((a) => /rowling/i.test(a))).toBe(true);
    expect(top('cs lewis').some((a) => /c\. s\. lewis/i.test(a))).toBe(true);
    expect(top('rk narayan').some((a) => /narayan/i.test(a))).toBe(true);
    // the spaced forms keep working, and the initials are not 'any word that starts with e / b'
    expect(top('j k rowling').some((a) => /rowling/i.test(a))).toBe(true);
    const white = run('e b white').wishlist.filter((h) => h.score >= CONFIDENT_SCORE);
    expect(white.length).toBeGreaterThan(0);
    expect(white.every((h) => /white/i.test(h.record.author))).toBe(true);
  });
});

describe('options', () => {
  it('searchRecords treats a NaN or missing limit as the default', () => {
    expect(searchRecords(index, 'circus', { limit: Number.NaN }).length).toBeGreaterThan(1);
    expect(searchRecords(index, 'circus', { limit: 0 }).length).toBe(1);
    expect(checkQuery(index, 'circus', [], { limit: Number.NaN }).wishlist.length).toBeGreaterThan(1);
  });
});
