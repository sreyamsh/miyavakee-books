import { beforeAll, describe, expect, it } from 'vitest';
import seed from '../src/data/catalog.json';
import type { CatalogRecord, CatalogSeed, FairPurchase, SearchIndex } from '../src/types';
import { buildIndex, CONFIDENT_SCORE, checkQuery, searchRecords, warmSearch } from '../src/lib/search';

// ---------- tiny hand-made fixtures ----------

function rec(id: string, over: Partial<CatalogRecord>): CatalogRecord {
  return {
    id,
    source: 'owned',
    title: '',
    author: '',
    illustrator: '',
    publisher: '',
    language: 'English',
    bookFormat: '',
    genre: '',
    ageGroups: [],
    copyCount: 1,
    note: '',
    origin: 'test',
    dupCount: 1,
    srNos: [],
    ownedMatches: [],
    ...over,
  };
}

const SMALL: CatalogRecord[] = [
  rec('o1', { title: 'The Circus Ship', author: 'Chris Van Dusen', publisher: 'Walker Books' }),
  rec('o2', { title: 'Circus Days and Nights', author: 'Anna Rao', publisher: 'Tulika' }),
  rec('o3', { title: 'Tales of Tenali Rama', publisher: 'Alka Publications' }),
  rec('o4', { title: 'Bhale bathu', author: 'V. sutayev', publisher: 'Manchi pusthakam', language: 'Telugu' }),
  rec('o5', { title: 'Manchi Kathalu', author: 'Ghattamaraju', publisher: 'Geetha Press', language: 'Telugu' }),
  rec('w1', { source: 'wishlist', title: 'The Cricus Ship', author: 'Chris Van Dusen', bookFormat: 'picture_book', copyCount: 0, srNos: [4] }),
  rec('w2', { source: 'wishlist', title: 'Circus Mystery', author: 'Enid Blyton', copyCount: 0, srNos: [9] }),
  rec('w3', { source: 'wishlist', title: 'David copperfild', author: 'Charles Dickens', copyCount: 0, srNos: [10] }),
  rec('o6', { title: 'David Copperfield', author: 'Charles Dickens', publisher: 'Orient' }),
  rec('w4', { source: 'wishlist', title: 'Nasreen’s Secret School', author: 'Jeanette Winter', copyCount: 0, srNos: [11] }),
];

describe('searchRecords on a small catalog', () => {
  const index = buildIndex(SMALL);
  const ids = (q: string, o?: Parameters<typeof searchRecords>[2]) => searchRecords(index, q, o).map((h) => h.record.id);

  it('returns nothing for empty / whitespace / symbol-only queries', () => {
    expect(searchRecords(index, '')).toEqual([]);
    expect(searchRecords(index, '   ')).toEqual([]);
    expect(searchRecords(index, '!!! ---')).toEqual([]);
    expect(searchRecords(index, undefined as unknown as string)).toEqual([]);
  });

  it('ranks exact title > title prefix > all words in title > author/publisher > fuzzy', () => {
    const hits = searchRecords(index, 'circus ship');
    expect(hits[0].record.id).toBe('o1'); // exact words, in order, whole title minus "the"
    const exact = searchRecords(index, 'the circus ship');
    expect(exact[0].record.id).toBe('o1');
    expect(exact[0].score).toBe(1);

    const prefix = searchRecords(index, 'circus');
    expect(prefix.slice(0, 2).map((h) => h.record.id).sort()).toEqual(['o2', 'w2']); // titles that START with it
    const byId = new Map(prefix.map((h) => [h.record.id, h]));
    expect(byId.get('o2')!.score).toBeGreaterThan(byId.get('o1')!.score); // prefix beats contained word

    const mixed = searchRecords(index, 'walker');
    expect(mixed[0].record.id).toBe('o1');
    expect(mixed[0].matchedField).toBe('publisher');
    expect(mixed[0].score).toBeLessThan(byId.get('o1')!.score);
  });

  it('scores are within 0..1 and sorted best first', () => {
    for (const q of ['circus', 'the', 'ci', 'copperfield', 'sutayev', 'tenali rama', 'zzzzzz']) {
      const hits = searchRecords(index, q);
      for (let i = 0; i < hits.length; i++) {
        expect(hits[i].score).toBeGreaterThanOrEqual(0);
        expect(hits[i].score).toBeLessThanOrEqual(1);
        if (i > 0) expect(hits[i].score).toBeLessThanOrEqual(hits[i - 1].score);
      }
    }
  });

  it('returns every record at most once', () => {
    for (const q of ['circus', 'c', 'david', 'the', 'manchi']) {
      const list = ids(q);
      expect(new Set(list).size).toBe(list.length);
    }
  });

  it('is typo tolerant and word-order independent', () => {
    expect(ids('cricus')).toContain('w1');
    expect(ids('circus')).toContain('w1'); // wishlist typo found from the correct spelling
    expect(ids('cricus')).toContain('o1'); // and the correct spelling from the typo
    expect(ids('ship circus')).toContain('o1');
    expect(ids('david copperfield')).toContain('w3');
    expect(ids('david copperfild')).toContain('o6');
    expect(ids('copperfeild')).toContain('o6');
  });

  it('matches prefixes of any word and partial author names', () => {
    expect(ids('sutay')[0]).toBe('o4');
    expect(ids('suta')[0]).toBe('o4');
    expect(ids('ghatta')[0]).toBe('o5');
    expect(ids('tenal ram')[0]).toBe('o3');
    expect(ids('nasr')[0]).toBe('w4');
  });

  it('requires every non-filler word to match', () => {
    // nothing has both words: only weak partial matches come back, never a confident one
    const partial = searchRecords(index, 'circus tenali');
    expect(partial.every((h) => h.score < 0.45)).toBe(true);
    expect(partial.map((h) => h.record.id)).not.toContain('o6');
    // 'the' is filler when other words are present
    expect(ids('the tenali rama')).toContain('o3');
  });

  it('handles apostrophes, ampersands and punctuation in the query', () => {
    expect(ids("nasreen's secret school")[0]).toBe('w4');
    expect(ids('nasreens secret school')[0]).toBe('w4');
    expect(ids('tales & tenali')).toContain('o3');
  });

  it('single-letter queries only return words that start with that letter, hard capped', () => {
    const hits = searchRecords(index, 'c');
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) {
      expect(h.record.title.toLowerCase().split(/\W+/).some((w) => w.startsWith('c'))).toBe(true);
    }
    const many = buildIndex(
      Array.from({ length: 300 }, (_, i) => rec(`x${i}`, { title: `Cat story ${i}` })),
    );
    expect(searchRecords(many, 'c').length).toBeLessThanOrEqual(24);
    expect(searchRecords(many, 'c', { limit: 5 }).length).toBe(5);
  });

  it('honours sources and limit', () => {
    const wish = searchRecords(index, 'circus', { sources: ['wishlist'] });
    expect(wish.length).toBeGreaterThan(0);
    expect(wish.every((h) => h.record.source === 'wishlist')).toBe(true);
    expect(searchRecords(index, 'circus', { limit: 1 })).toHaveLength(1);
    expect(searchRecords(index, 'circus', { sources: ['fair_addition'] })).toEqual([]);
  });

  it('puts owned books ahead of wishlist books on a tie', () => {
    const hits = searchRecords(index, 'david copperfield');
    expect(hits[0].record.id).toBe('o6');
  });

  it('works on an index that was not created by buildIndex', () => {
    const plain: SearchIndex = { records: SMALL, byId: new Map(SMALL.map((r) => [r.id, r])) };
    expect(searchRecords(plain, 'circus').length).toBeGreaterThan(0);
  });

  it('survives an empty catalog and absurd input', () => {
    const empty = buildIndex([]);
    expect(searchRecords(empty, 'anything')).toEqual([]);
    expect(searchRecords(index, 'x'.repeat(5000))).toEqual([]);
    expect(() => searchRecords(index, 'a b c d e f g h i j k l m n o p')).not.toThrow();
    expect(() => warmSearch(index)).not.toThrow();
  });
});

// ---------- the real catalog ----------

const catalog = seed as unknown as CatalogSeed;

describe('searchRecords on the real catalog', () => {
  let index: SearchIndex;
  beforeAll(() => {
    index = buildIndex(catalog.records);
    warmSearch(index);
  });

  const top = (q: string, n = 5, o?: Parameters<typeof searchRecords>[2]) =>
    searchRecords(index, q, o)
      .slice(0, n)
      .map((h) => h.record.id);
  const title = (id: string) => index.byId.get(id)!.title;

  it('has the data these tests rely on', () => {
    expect(title('wishlist:4')).toBe('The Cricus Ship');
    expect(title('owned:telugu:5')).toBe('Bhale bathu');
    expect(index.records.length).toBeGreaterThan(3000);
  });

  it("'cricus' finds the wishlist book 'The Cricus Ship' first", () => {
    expect(top('cricus', 1)).toEqual(['wishlist:4']);
  });

  it("'circus' finds 'The Cricus Ship' too (and the correctly spelled one)", () => {
    const hits = searchRecords(index, 'circus').map((h) => h.record.id);
    expect(hits).toContain('wishlist:4');
    expect(hits).toContain('wishlist:2288'); // The Circus Ship
  });

  it("'sutayev' finds the owned 'Bhale Bathu'", () => {
    const hits = searchRecords(index, 'sutayev');
    expect(hits.map((h) => h.record.id)).toContain('owned:telugu:5');
    expect(hits[0].matchedField).toBe('author');
    // the same author spelled 'V Suteyev' on the wishlist is found too (typo tolerance)
    expect(hits.some((h) => h.record.source === 'wishlist' && /suteyev/i.test(h.record.author))).toBe(true);
  });

  it("'manchi' returns owned books by Manchi Pusthakam", () => {
    const hits = searchRecords(index, 'manchi', { limit: 60 });
    expect(hits.length).toBe(60);
    const publisherHits = hits.filter((h) => h.record.publisher.toLowerCase().includes('manchi'));
    expect(publisherHits.length).toBeGreaterThan(40);
    expect(publisherHits.every((h) => h.record.source === 'owned')).toBe(true);
    // books literally named Manchi... outrank publisher-only matches
    expect(hits[0].record.title.toLowerCase().startsWith('manchi')).toBe(true);
  });

  it("'nasreen' finds Nasreen's Secret School", () => {
    const hits = top('nasreen', 5);
    expect(hits).toContain('wishlist:933');
    expect(hits).toContain('wishlist:3');
    expect(top("nasreen's secret", 3)).toContain('wishlist:933');
  });

  it("'babies in my heart' finds the bilingual title, on both lists", () => {
    const hits = top('babies in my heart', 5);
    expect(hits).toContain('wishlist:11');
    expect(hits).toContain('owned:telugu:163');
    expect(title('wishlist:11')).toBe('Babies in My Heart Dil Main Baccha Hai ji');
  });

  it("'david copperfield' finds the misspelled 'David copperfild'", () => {
    const hits = top('david copperfield', 3);
    expect(hits[0]).toBe('owned:english:339');
    expect(hits).toContain('wishlist:379');
  });

  it('copes with spelling variants of the same book across lists', () => {
    expect(top('pinnocchio', 5)).toEqual(expect.arrayContaining(['wishlist:782', 'owned:english:340', 'wishlist:536']));
    expect(top('under the neem tree', 3)).toEqual(expect.arrayContaining(['owned:english:268', 'wishlist:1205']));
    expect(top('tales of tenali rama', 3)).toEqual(expect.arrayContaining(['owned:english:226', 'wishlist:430']));
    expect(top('tales from shakespeare', 4)).toEqual(expect.arrayContaining(['wishlist:547', 'owned:english:94']));
  });

  // [typed variant, expected record id, what changed]
  const VARIANTS: Array<[string, string, string]> = [
    ['peddayaka', 'owned:telugu:9', 'doubled y dropped (Peddayyaka)'],
    ['pedayaka', 'owned:telugu:9', 'both doubled letters dropped'],
    ['tingaribuchi', 'owned:telugu:10', 'th -> t and cc -> c (Thingaribucchi)'],
    ['ksemamga inthiki', 'owned:telugu:8', 'sh -> s and t -> th (Kshemamga intiki)'],
    ['dairyam anthe', 'owned:telugu:4', 'dh -> d and nt -> nth (Dhairyam ante)'],
    ['na puttinaroju epudu', 'owned:telugu:6', 'aa -> a and pp -> p (Naa puttinaroju eppudu)'],
    ['nene budigane unta', 'owned:telugu:2', 'dd -> d (Nene buddigane unta)'],
    ['bale batu', 'owned:telugu:5', 'bh -> b and th -> t (Bhale bathu)'],
    ['weyyi padagalu', 'owned:new:7', 'v -> w (Veyyi padagalu)'],
    ['avwa pottelu', 'owned:telugu:67', 'vv -> w (Avva - Pottelu)'],
    ['pothana bhagavatham', 'owned:new:86', 'extra a, th/t (Pothan Bhagavatam)'],
    ['andra mahabharatam', 'owned:new:85', 'dhr -> dr, extra a (Andhra mahabhartham)'],
    ['pathasala', 'owned:telugu:63', 'tth -> th (Nasreen Rahasya Patthashala)'],
    ['patashala', 'owned:telugu:63', 'tth -> t, sh -> s (Patthashala)'],
    ['pichi pulayya', 'owned:telugu:46', 'cch/ll dropped letters (Pichi Pullayya)'],
    ['kanya sulkam', 'owned:new:5', 'split word + sh -> s (KanyaShulkam)'],
    ['buddi gane', 'owned:telugu:2', 'a word split in two (buddigane)'],
  ];
  for (const [typed, id, why] of VARIANTS) {
    it(`finds ${id} from "${typed}" - ${why}`, () => {
      expect(top(typed, 3)).toContain(id);
    });
  }

  it('finds a book from the first few letters of each word', () => {
    expect(top('nene bud', 3)).toContain('owned:telugu:2');
    expect(top('pichi pul', 3)).toContain('owned:telugu:46');
    expect(top('sutay', 20)).toContain('owned:telugu:5');
  });

  it('one-letter queries stay small', () => {
    const hits = searchRecords(index, 'a');
    expect(hits.length).toBeLessThanOrEqual(24);
    expect(hits.length).toBeGreaterThan(0);
  });

  it('unknown words give weak or no matches, never confident ones', () => {
    for (const q of ['qwertyuiop zxcvbnm', 'xqzvkw', 'asdfgh', 'unknown book title here']) {
      const hits = searchRecords(index, q);
      expect(hits.every((h) => h.score < CONFIDENT_SCORE), q).toBe(true);
    }
  });

  it('real matches clear the confidence line', () => {
    for (const q of ['cricus', 'sutayev', 'nasreen', 'david copperfield', 'nene budigane unta']) {
      expect(searchRecords(index, q)[0].score, q).toBeGreaterThanOrEqual(CONFIDENT_SCORE);
    }
  });

  it('answers 200 realistic queries fast', () => {
    let s = 12345;
    const rnd = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
    const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
    const typo = (w: string) => {
      if (w.length < 4) return w;
      const i = 1 + Math.floor(rnd() * (w.length - 2));
      return rnd() < 0.5 ? w.slice(0, i) + w.slice(i + 1) : w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2);
    };
    const queries: string[] = [];
    while (queries.length < 200) {
      const r = pick(index.records);
      const words = r.title.split(/\s+/).filter(Boolean);
      const kind = Math.floor(rnd() * 6);
      if (kind === 0) queries.push(words.slice(0, 2).join(' '));
      else if (kind === 1) queries.push(words.join(' '));
      else if (kind === 2) queries.push(typo(pick(words)));
      else if (kind === 3 && r.author) queries.push(pick(r.author.split(/\s+/)).slice(0, 5));
      else if (kind === 4) queries.push(words.map((w) => w.slice(0, 4)).slice(0, 3).join(' '));
      else queries.push(words.map(typo).slice(0, 3).join(' '));
    }
    for (const q of queries.slice(0, 20)) searchRecords(index, q); // JIT warm-up
    const times: number[] = [];
    for (const q of queries) {
      const t = performance.now();
      searchRecords(index, q);
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    const p95 = times[Math.floor(times.length * 0.95)];
    // target is well under 30 ms; the bounds here are loose so a busy CI box does not flake
    expect(avg, `avg ${avg.toFixed(2)}ms`).toBeLessThan(15);
    expect(p95, `p95 ${p95.toFixed(2)}ms`).toBeLessThan(40);
  });
});

// ---------- checkQuery ----------

describe('checkQuery', () => {
  const index = buildIndex(SMALL);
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
    unlisted: false,
    ...over,
  });

  it('is empty for blank queries', () => {
    for (const q of ['', '   ', '\n\t', '???']) {
      expect(checkQuery(index, q, [])).toEqual({ query: q.trim(), owned: [], bought: [], wishlist: [] });
    }
  });

  it('splits hits into owned / wishlist / bought', () => {
    const r = checkQuery(index, 'circus', []);
    expect(r.query).toBe('circus');
    expect(r.owned.map((h) => h.record.id)).toEqual(expect.arrayContaining(['o1', 'o2']));
    expect(r.wishlist.map((h) => h.record.id)).toEqual(expect.arrayContaining(['w1', 'w2']));
    expect(r.bought).toEqual([]);
    expect(r.owned.every((h) => h.record.source === 'owned')).toBe(true);
    expect(r.wishlist.every((h) => h.record.source === 'wishlist')).toBe(true);
  });

  it('moves a bought wishlist record from wishlist to bought, even if the query hits the catalog title only', () => {
    const p = purchase({ recordId: 'w1', title: 'Something Else Entirely', author: 'x' });
    const r = checkQuery(index, 'cricus', [p]);
    expect(r.wishlist.map((h) => h.record.id)).not.toContain('w1');
    expect(r.bought).toHaveLength(1);
    expect(r.bought[0].purchase).toBe(p);
    expect(r.bought[0].record?.id).toBe('w1');
    expect(r.bought[0].score).toBeGreaterThan(0.5);
    // other wishlist hits stay
    expect(checkQuery(index, 'circus', [p]).wishlist.map((h) => h.record.id)).toContain('w2');
  });

  it('finds an unlisted purchase by its own title, with typos and transliteration variants', () => {
    const p = purchase({ id: 'u1', title: 'Pathashala Kathalu', author: 'Some Author', unlisted: true });
    for (const q of ['pathashala', 'patasala', 'patthashala', 'kathalu', 'pathshala kathalu', 'some author']) {
      const r = checkQuery(index, q, [p]);
      expect(r.bought.map((b) => b.purchase.id), q).toEqual(['u1']);
      expect(r.bought[0].record).toBeNull();
    }
    expect(checkQuery(index, 'circus', [p]).bought).toEqual([]);
  });

  it('matches purchases word-order independently and by prefix', () => {
    const p = purchase({ id: 'u2', title: 'The Wonderful Wizard of Oz', author: 'L. Frank Baum', unlisted: true });
    expect(checkQuery(index, 'oz wizard', [p]).bought).toHaveLength(1);
    expect(checkQuery(index, 'wond wiz', [p]).bought).toHaveLength(1);
    expect(checkQuery(index, 'baum', [p]).bought).toHaveLength(1);
    expect(checkQuery(index, 'frank tenali', [p]).bought).toHaveLength(0);
  });

  it('orders bought hits by score then newest first, and caps every list', () => {
    const a = purchase({ id: 'a', title: 'Circus Fun', boughtAt: 1000 });
    const b = purchase({ id: 'b', title: 'Circus Fun', boughtAt: 2000 });
    const r = checkQuery(index, 'circus fun', [a, b]);
    expect(r.bought.map((x) => x.purchase.id)).toEqual(['b', 'a']);
    expect(checkQuery(index, 'circus', [a, b], { limit: 1 }).bought).toHaveLength(1);
    expect(checkQuery(index, 'circus', [], { limit: 1 }).owned).toHaveLength(1);
  });

  it('a linked purchase whose record id is unknown still shows with record null', () => {
    const p = purchase({ id: 'g', recordId: 'gone', title: 'Circus Ghost' });
    const r = checkQuery(index, 'circus ghost', [p]);
    expect(r.bought).toHaveLength(1);
    expect(r.bought[0].record).toBeNull();
  });

  it('hides a wishlist spelling variant of a book that was already bought', () => {
    const idx = buildIndex([
      rec('w10', { source: 'wishlist', title: 'Pinocchio', author: 'Carlo Collodi', copyCount: 0, srNos: [1] }),
      rec('w11', { source: 'wishlist', title: 'Pinnocchio', author: 'Carlo Collodi', copyCount: 0, srNos: [2] }),
      rec('w12', { source: 'wishlist', title: 'Pinocchio', author: 'Somebody Else Entirely', copyCount: 0, srNos: [3] }),
    ]);
    const p = purchase({ id: 'pin', recordId: 'w10', title: 'Pinocchio', author: 'Carlo Collodi', unlisted: false });
    const r = checkQuery(idx, 'pinocchio', [p]);
    expect(r.bought.map((b) => b.purchase.id)).toEqual(['pin']);
    // same book, other spelling: gone from the wishlist list. A different author's book of that name stays.
    expect(r.wishlist.map((h) => h.record.id)).toEqual(['w12']);
    // an unlisted purchase of the same title hides the wishlist copy as well
    const u = purchase({ id: 'unl', title: 'pinocchio', author: '', unlisted: true });
    expect(checkQuery(idx, 'pinocchio', [u]).wishlist).toEqual([]);
  });

  it('treats a fair_addition record as owned unless a purchase accounts for it', () => {
    const idx = buildIndex([rec('f1', { source: 'fair_addition', title: 'Fair Find' })]);
    expect(checkQuery(idx, 'fair find', []).owned.map((h) => h.record.id)).toEqual(['f1']);
    const p = purchase({ id: 'pf', recordId: 'f1', title: 'Fair Find' });
    const r = checkQuery(idx, 'fair find', [p]);
    expect(r.owned).toEqual([]);
    expect(r.bought).toHaveLength(1);
  });

  it('on the real catalog: cricus is on the wishlist until bought, then it is Bought', () => {
    const real = buildIndex((seed as unknown as CatalogSeed).records);
    const before = checkQuery(real, 'cricus', []);
    expect(before.wishlist[0].record.id).toBe('wishlist:4');
    const p = purchase({ id: 'real', recordId: 'wishlist:4', title: 'The Cricus Ship', author: 'Chris Van Dusen - translated at Ajabkhana' });
    const after = checkQuery(real, 'circus', [p]);
    expect(after.wishlist.map((h) => h.record.id)).not.toContain('wishlist:4');
    expect(after.bought.map((b) => b.purchase.id)).toEqual(['real']);
    // 'The Circus Ship' (wishlist:2288) is the same book under the right spelling: bought once, hidden once
    expect(after.wishlist.map((h) => h.record.id)).not.toContain('wishlist:2288');
  });
});
