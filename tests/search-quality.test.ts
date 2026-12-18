// Durable regression suite for search quality + speed against the REAL catalog (src/data/catalog.json).
// Every assertion here passes today and describes behaviour the stall check must keep. Known gaps found
// while writing it (confident false 'Already Owned' hits on short words, pasted listings with extra words,
// typos in 3-letter words, spelling-twin wishlist records after a purchase, ...) are deliberately NOT asserted.

import { beforeAll, describe, expect, it } from 'vitest';
import seed from '../src/data/catalog.json';
import { normalizeText } from '../src/lib/normalize';
import { buildIndex, CONFIDENT_SCORE, checkQuery, searchRecords, warmSearch } from '../src/lib/search';
import type { CatalogRecord, FairPurchase, SearchHit, SearchIndex } from '../src/types';

const RECORDS = (seed as unknown as { records: CatalogRecord[] }).records;
let index: SearchIndex;
beforeAll(() => {
  index = buildIndex(RECORDS);
});

type Group = 'owned' | 'wishlist';
const run = (q: string, purchases: FairPurchase[] = []) => checkQuery(index, q, purchases);
const strong = (hits: SearchHit[]) => hits.filter((h) => h.score >= CONFIDENT_SCORE);
const brief = (hits: SearchHit[]) => hits.slice(0, 5).map((h) => `${h.score}:${h.record.id}:${h.record.title}`).join(' | ');

/** The expected record is among the first `top` hits of the group AND confident enough to be shown as a verdict. */
function expectTitle(q: string, group: Group, re: RegExp, top = 3) {
  const hits = run(q)[group].slice(0, top);
  const ok = hits.some((h) => re.test(h.record.title) && h.score >= CONFIDENT_SCORE);
  expect(ok, `"${q}" ${group} top${top} should contain ${re}; got ${brief(run(q)[group])}`).toBe(true);
}

/** The first `n` hits of the group are all by the author / publisher in question. */
function expectField(q: string, group: Group, field: 'author' | 'publisher' | 'title', re: RegExp, n = 3) {
  const hits = run(q)[group].slice(0, n);
  expect(hits.length, `"${q}" ${group} should have hits`).toBeGreaterThan(0);
  for (const h of hits) {
    expect(re.test(h.record[field]), `"${q}" ${group}: ${h.record.id} ${field}="${h.record[field]}" vs ${re}`).toBe(true);
    expect(h.score).toBeGreaterThanOrEqual(CONFIDENT_SCORE);
  }
}

// ---------------------------------------------------------------------------------------------
// 1. stall queries: [query, group, title regex, top N]
// ---------------------------------------------------------------------------------------------

const TITLE_CASES: Array<[string, Group, RegExp, number?]> = [
  ['cric', 'wishlist', /^Crictor$/], ['circ', 'wishlist', /Circus/], ['copper', 'owned', /^David Copperfield$/], ['copper', 'wishlist', /David copperfild/], ['tenal', 'owned', /Tenali/],
  ['nasr', 'owned', /^Nasreen Rahasya Patthashala$/], ['nasr', 'wishlist', /Nasreen's Secret School/], ['pinoc', 'owned', /^Pinocchio$/], ['harol', 'wishlist', /^Harold's Circus$/],
  ['buddig', 'owned', /buddigane unta/i], ['ajan', 'owned', /^Ajantha Apartments/], ['thum', 'owned', /^Thumbi/], ['anaganaga', 'owned', /^Anaganaga Kathalu$/],
  ['cricus', 'wishlist', /^The Cricus Ship$/, 1], ['cricus', 'wishlist', /^The Circus Ship$/, 5], ['circas', 'wishlist', /^The Circus Ship$/, 5],
  ['david copperfeld', 'owned', /^David Copperfield$/, 1], ['david copperfeld', 'wishlist', /^David copperfild$/, 1], ['davd copperfield', 'owned', /^David Copperfield$/, 1],
  ['pinocio', 'owned', /^Pinocchio$/, 1], ['pinnochio', 'owned', /^Pinocchio$/, 1], ['pinnochio', 'wishlist', /^Pinnocchio$/, 3], ['tenaly raman', 'wishlist', /Tales of Tenali Raman/],
  ["harrold's circus", 'wishlist', /^Harold's Circus$/, 1], ['harry poter', 'wishlist', /^Harry Potter/], ['the lorex', 'owned', /^The Lorax$/, 1],
  ['horton hears a who', 'owned', /^Horton Hears Who!$/, 1], ['shakespear tales', 'owned', /^Tales From Shakespeare/], ['olivr twist', 'owned', /^Oliver Twist$/, 1],
  ['olivr twist', 'wishlist', /^Oliver Twist$/, 1], ['panchtantra', 'owned', /Panchat?hantra|Panchatantra/], ['nasreen sekret school', 'wishlist', /^Nasreen's Secret School/],
  ['fox in sox', 'owned', /^Fox in Socks$/, 1], ['sneeches', 'owned', /^The Sneetches/, 1], ['tom sawer', 'owned', /Tom Sawyer/], ['huck finn', 'wishlist', /Huckleberry Finn/],
  ['mathilda', 'wishlist', /^Matilda$/], ['gruffello', 'wishlist', /^The Gruffalo$/, 1], ['alise in wonderland', 'wishlist', /^Alice in Wonderland$/],
  ['nene budigane unta', 'owned', /^Nene buddigane unta$/, 1], ['nenu buddigane unta', 'owned', /^Nene buddigane unta$/], ['nene bujjigane unta', 'owned', /^Nenu Bujjigane Unta$/],
  ['nene buddhigane untaa', 'owned', /^Nene buddigane unta$/], ['tingaribuchi', 'owned', /^Thingaribucchi$/, 1], ['bale batu', 'owned', /^Bhale bathu$/, 1],
  ['bhaley bathu', 'owned', /^Bhale bathu$/, 1], ['pustakala mahila', 'owned', /^Pusthakala Mahila$/, 1], ['mudu pilli pillalu', 'owned', /^Moodu Pilli Pillalu/, 1],
  ['kopadhari pilli', 'owned', /^kopadari pilli/, 1], ['dairyam ante', 'owned', /^Dhairyam ante$/, 1], ['chinnu pichuka', 'owned', /^Chinnu-pichhuka$/, 1],
  ['akasamlo atani vantu', 'owned', /^Aakashamlo Athani Vanthu$/, 1], ['nasreen rahasya pathasala', 'owned', /^Nasreen Rahasya Patthashala$/, 1],
  ['ee ladulu ekadivi', 'owned', /^Ee Laddulu Ekkadivi$/, 1], ['kanyasulkam', 'owned', /^KanyaShulkam$/, 1], ['kanya shulkam', 'owned', /^KanyaShulkam$/, 1],
  ['mahaprastanam', 'owned', /^Mahaprasthanam$/, 1], ['maha prasthanam', 'owned', /^Mahaprasthanam$/, 1], ['veyi padagalu', 'owned', /^Veyyi padagalu$/, 1], ['maidanam', 'owned', /^Maidhanam$/, 1],
  ['potana bhagavatam', 'owned', /^Pothan Bhagavatam$/, 1], ['thingari buchi', 'owned', /^Thingaribucchi$/, 1], ['chalam', 'owned', /^Maidhanam$/, 2], ['ananaga', 'owned', /^Anagananaga$/, 1],
  ['tumbi 7', 'owned', /^Thumbi 7 /, 1], ['ship circus', 'wishlist', /Circus Ship/, 2], ['kathalu manchi', 'owned', /^Manchi Kathalu$/, 1],
  ['unta buddigane nene', 'owned', /^Nene buddigane unta$/, 1], ['copperfield david', 'owned', /^David Copperfield$/, 1], ["school secret nasreen's", 'wishlist', /Nasreen's Secret School/, 2],
  ['tom sawyer adventures', 'owned', /^The Adventures of Tom Sawyer$/, 1], ['rama tenali', 'owned', /^Tales of Tenali Rama$/], ['hat cat', 'owned', /^The Cat in the Hat$/, 1],
  ['twist oliver', 'owned', /^Oliver Twist$/, 1], ['rikki tavi tikki', 'owned', /^Rikki Tikki Tavi$/, 1], ['babies in my heart', 'owned', /^Babies in my heart/, 1],
  ['babies in my heart', 'wishlist', /^Babies in My Heart/, 1], ['manasu doche pillalu', 'owned', /^Babies in my heart/, 1], ['dil main baccha hai ji', 'wishlist', /^Babies in My Heart/, 1],
  ['mitha aur uski jadui juthe', 'owned', /^Mitha and her Magic Shoes/, 1], ['main tumse acha hun', 'owned', /^I am better than you/, 1], ['kya hua', 'owned', /^What Happened\?/, 1],
  ['three kittens', 'owned', /^Moodu Pilli Pillalu/, 1], ['who said meow', 'owned', /Who Said Miaow$/, 1], ['under the mushroom', 'owned', /Under the Mushroom$/, 1],
  ['cross cat', 'owned', /The cross cat$/, 1], ['tricky stick', 'owned', /The Tricky Stick$/, 1], ['putta godugu', 'owned', /^Putta Godugu Kinda/, 1],
  ['nasreens', 'wishlist', /^Nasreen's Secret School/, 2], ["nasreen's", 'wishlist', /^Nasreen's Secret School/, 2], ['nasreen’s', 'wishlist', /^Nasreen's Secret School/, 2],
  ['nasreens', 'owned', /^Nasreen Rahasya Patthashala$/, 1], ['harolds circus', 'wishlist', /^Harold's Circus$/, 1], ['mcelligots pool', 'owned', /^McElligot's pool$/, 1],
  ["oh the place youll go", 'owned', /^Oh, the Place You'll Go/, 2], ['daddy,s mo', 'owned', /^Daddy,s Mo$/, 1], ['hakeems hiccups', 'owned', /^Hakeem,s Hiccups$/, 1],
  ['goal!', 'owned', /^Goal!$/, 1], ['hiss dont bite', 'owned', /^Hiss, Don't Bite!$/, 1], ['dum dum a dum', 'owned', /^Dum Dum-a-Dum Biryani!$/, 1],
  ['ps whats up', 'owned', /^PS what's up with the climate\?$/, 1], ['p.s. whats up with the climate', 'owned', /^PS what's up with the climate\?$/, 1],
  ['what is in space?', 'owned', /^What Is in Space\?$/, 1], ['mama what is the night', 'owned', /^Mama, What Is the Night\?$/, 1],
  ['mama what is the night', 'wishlist', /^Mama, What Is the Night\?$/, 1], ["you'd never believe it", 'owned', /^You'd Never Believe It/, 1],
  ['The Room on the Roof An Award-Winning Novel by Ruskin Bond, First Book in the Famous Rusty Series, a Must-Read Illustrated Classic', 'wishlist', /^The Room on the Roof/, 1],
  ["Jumbo Aesop's: Who Will Bell the Cat?|Who Will Bell the Cat?", 'wishlist', /^Jumbo Aesop's/, 1], ['Will Goondi Come Home? (Engelska)', 'wishlist', /^Will Goondi Come Home\? \(Engelska\)$/, 1],
  ["Harold's Circus by Crockett Johnson", 'wishlist', /^Harold's Circus$/, 1], ['The Cat in the Hat Dr Seuss', 'owned', /^The Cat in the Hat$/, 1],
  ['Nenu Bujjigane Unta Sirimallika Manchi Pusthakam', 'owned', /^Nenu Bujjigane Unta$/, 1], ["Oh, the Places You'll Go! by Dr. Seuss hardcover", 'wishlist', /^Oh, the Places You'll Go!$/, 1],
  ['circus ship circus ship circus ship circus ship circus ship circus ship circus ship', 'wishlist', /Circus Ship/, 2], ['aesop kathalu 3', 'owned', /^Aesop Kathalu 3$/, 1],
  ['ajantha apartments 5', 'owned', /^Ajantha Apartments: 5 /, 1], ['thumbi 10', 'owned', /^Thumbi 10 /, 1], ['great women of india vol 3', 'owned', /\(Vol 3\)$/, 1],
  ['tales from shakespeare 1', 'owned', /Shakespeare 1$/, 1], ['sir cumference dragon pi', 'owned', /Dragon of Pi$/, 1], ['catinthehat', 'owned', /^The Cat in the Hat$/, 1],
  ['davidcopperfield', 'owned', /^David Copperfield$/, 1], ['cat inthe hat', 'owned', /^The Cat in the Hat$/, 1],
];

// [query, group, field, regex]: top 3 hits all match
const FIELD_CASES: Array<[string, Group, 'author' | 'publisher' | 'title', RegExp]> = [
  ['ruskin bond', 'wishlist', 'author', /Ruskin Bond/i], ['sutayev', 'owned', 'author', /sutayev/i], ['suteyev', 'wishlist', 'author', /Suteyev/i], ['isaac asimov', 'owned', 'author', /Asimov/i],
  ['asimov', 'owned', 'author', /Asimov/i], ['dr seuss', 'owned', 'author', /seuss|suess/i], ['dr suess', 'owned', 'author', /seuss|suess/i], ['suess', 'owned', 'author', /seuss|suess/i],
  ['dickens', 'owned', 'author', /Dickens/i], ['charles dickens', 'owned', 'author', /Dickens/i], ['enid blyton', 'wishlist', 'title', /Blyton/i], ['roald dahl', 'wishlist', 'author', /Dahl/i],
  ['jeanette winter', 'wishlist', 'author', /Winter/i], ['eric carle', 'wishlist', 'author', /Carle/i], ['endamuri', 'owned', 'author', /Endamuri/i], ['mullapudi', 'owned', 'author', /Mullapudi/i],
  ['kaloji', 'owned', 'author', /Kaloji/i], ['gurajada', 'owned', 'author', /Gurajada/i], ['nanduri', 'owned', 'author', /Nanduri/i], ['tulika', 'owned', 'publisher', /Tulika/i],
  ['pratham', 'owned', 'publisher', /Pratham/i], ['pratham books', 'owned', 'publisher', /Pratham/i], ['national book trust', 'owned', 'publisher', /National Book Trust/i],
  ['amar chitra katha', 'owned', 'publisher', /Amar Chitra/i], ['eklavya', 'owned', 'publisher', /Eklavya/i], ['karadi tales', 'owned', 'publisher', /Karadi/i],
  ['scholastic', 'owned', 'publisher', /Scholastic/i], ['cuckoo forest', 'owned', 'publisher', /Cuckoo/i], ['room to read', 'owned', 'publisher', /Room To Read/i],
  ['muskan', 'owned', 'publisher', /Muskan/i],
];
describe('stall queries: the right book shows up, confidently, in the right group', () => {
  it('has at least 60 realistic stall queries in the tables', () => {
    expect(TITLE_CASES.length + FIELD_CASES.length).toBeGreaterThanOrEqual(60);
  });
  it.each(TITLE_CASES)('%j -> %s %s', (q, group, re, top) => expectTitle(q, group, re, top ?? 3));
  it.each(FIELD_CASES)('author / publisher only: %j -> %s %s', (q, group, field, re) => expectField(q, group, field, re));
  it('"manchi" lists the title hits first, then the publisher hits', () => {
    const owned = run('manchi').owned;
    expect(owned.slice(0, 2).every((h) => /manchi/i.test(h.record.title))).toBe(true);
    expect(owned.some((h) => h.matchedField === 'publisher' && /Manchi/i.test(h.record.publisher))).toBe(true);
  });
  it('"manchi pusthakam" (any spelling or case) surfaces the books published by Manchi Pusthakam', () => {
    for (const q of ['manchi pusthakam', 'manchi pustakam', 'MANCHI PUSTHAKAM']) {
      expect(strong(run(q).owned).filter((h) => /Manchi/i.test(h.record.publisher)).length, q).toBeGreaterThanOrEqual(20);
    }
  });
  it('an author query also reaches the translated library books, tagged as author matches', () => {
    expect(run('ruskin bond').owned.map((h) => h.record.id)).toContain('owned:telugu:202');
    expect(run('ruskin bond').owned[0].matchedField).toBe('author');
  });
});

describe('case, spaces and punctuation do not change the answer', () => {
  const sig = (q: string) => JSON.stringify([run(q).owned.map((h) => [h.record.id, h.score]), run(q).wishlist.map((h) => [h.record.id, h.score])]);
  it.each([
    ['CIRCUS SHIP', 'circus ship'], ['  circus   ship  ', 'circus ship'], ['THE LORAX', 'the lorax'], ['LoRaX', 'lorax'], ['\tlorax\n', 'lorax'],
    ['MANCHI PUSTHAKAM', 'manchi pusthakam'], ['david   copperfield', 'david copperfield'], ['"circus ship"', 'circus ship'], ['circus-ship', 'circus ship'],
    ['​circus​ ship', 'circus ship'], ['cir cus ship', 'cir cus ship'], ['ＣＩＲＣＵＳ', 'circus'],
  ])('%j behaves like %j', (messy, clean) => expect(sig(messy)).toBe(sig(clean)));
  it('accents fold: "herve tullet" finds the Tullet books', () => {
    expect(run('herve tullet').wishlist.slice(0, 3).every((h) => /Tullet/i.test(h.record.author))).toBe(true);
  });
});

describe('garbage input never produces a confident verdict and never throws', () => {
  const NONSENSE = ['x', 'ё', '\u{1F4DA}', '\u{1F600}\u{1F600}', '???', '!!!', "'''", '%%%', '\u0000', '- - -', '...', '/', 'asdfghjkl', 'qwertyuiop', 'xqzjv',
    '<script>alert(1)</script>', "';DROP TABLE books;--", 'undefined', 'sulaiman', 'winnie the pooh', 'blorptastic', 'foobar baz', 'hrrmph'];
  it.each(NONSENSE)('%j -> nothing confident', (q) => {
    const r = run(q);
    expect(strong(r.owned), brief(r.owned)).toEqual([]);
    expect(strong(r.wishlist), brief(r.wishlist)).toEqual([]);
    expect(r.bought).toEqual([]);
  });
  it('blank / whitespace / symbol-only / nullish queries give three empty lists', () => {
    for (const q of ['', ' ', '\n\t', '!!! ---', null, undefined] as unknown as string[]) {
      const r = checkQuery(index, q, []);
      expect([r.owned.length, r.bought.length, r.wishlist.length]).toEqual([0, 0, 0]);
      expect(searchRecords(index, q)).toEqual([]);
    }
  });
  it('non-Latin scripts do not throw, stay within 0..1 and never invent a confident owned hit', () => {
    const SCRIPTS = ['నేనే బుడ్డిగానే ఉంటా', 'మంచి పుస్తకం',
      'রবীন্দ্রনাথ ঠাকুর', 'सर्कस', 'سيرك', 'サーカス', '马戏团', 'న'];
    for (const q of SCRIPTS) {
      const r = checkQuery(index, q, []);
      for (const h of [...r.owned, ...r.wishlist]) expect(h.score >= 0 && h.score <= 1).toBe(true);
      expect(strong(r.owned), q).toEqual([]);
    }
  });
  it('a Bengali title in the wishlist is found by its own Bengali text', () => {
    expect(run('বারীন রায়ের বাঁশি').wishlist[0].record.title.startsWith('বারীন')).toBe(true);
  });
  it('very long and odd inputs are bounded and safe', () => {
    for (const q of ['a '.repeat(500), 'circus'.repeat(2000), ' '.repeat(5000), 'Pneumonoultramicroscopicsilicovolcanoconiosis'.repeat(3), 'ﬁsh', 'İstanbul', 'straße', 42, {}, []] as unknown as string[]) {
      const r = checkQuery(index, q, []);
      expect(r.owned.length).toBeLessThanOrEqual(30);
      expect(r.wishlist.length).toBeLessThanOrEqual(30);
    }
  });
  it('single characters answer with title-initial hits only (capped)', () => {
    for (const ch of ['a', 't', 'm', 'z']) {
      const hits = [...run(ch).owned, ...run(ch).wishlist];
      expect(hits.length).toBeLessThanOrEqual(48);
      for (const h of hits) expect(normalizeText(h.record.title).split(' ').some((w) => w.startsWith(ch)), `${ch}: ${h.record.title}`).toBe(true);
    }
  });
  it('digits-only queries find numbered titles', () => {
    expect(run('22').owned.some((h) => h.record.title === '22 Short Stories')).toBe(true);
    expect(run('10').wishlist[0].record.title).toBe('10');
  });
});

describe('grouping: owned / bought / wishlist', () => {
  const byId = new Map(RECORDS.map((r) => [r.id, r]));
  const purchase = (over: Partial<FairPurchase>): FairPurchase => ({
    id: `p-${Math.random().toString(36).slice(2)}`, recordId: null, title: '', author: '', publisher: '', language: 'English', stall: '', price: '', boughtAt: 1_700_000_000_000, unlisted: false, ...over,
  });
  const buy = (id: string, over: Partial<FairPurchase> = {}) => {
    const r = byId.get(id)!;
    return purchase({ recordId: id, title: r.title, author: r.author, publisher: r.publisher, language: String(r.language), ...over });
  };
  const ids = (hits: SearchHit[]) => hits.map((h) => h.record.id);

  it('owned list only holds library books, wishlist list only wishlist books, never overlapping, sorted, capped', () => {
    for (const q of ['circus', 'tales', 'the', 'manchi', 'nasreen', 'home', 'cat in the hat', 'dickens', 'pinocchio', 'zoo', 'tenali']) {
      const r = run(q);
      expect(r.owned.every((h) => h.record.source === 'owned' || h.record.source === 'fair_addition'), q).toBe(true);
      expect(r.wishlist.every((h) => h.record.source === 'wishlist'), q).toBe(true);
      expect(new Set([...ids(r.owned), ...ids(r.wishlist)]).size, q).toBe(r.owned.length + r.wishlist.length);
      for (const list of [r.owned, r.wishlist]) {
        expect(list.length).toBeLessThanOrEqual(30);
        list.forEach((h, i) => {
          expect(h.score >= 0 && h.score <= 1).toBe(true);
          if (i > 0) expect(h.score).toBeLessThanOrEqual(list[i - 1].score);
        });
      }
    }
  });
  it('buying a wishlist book moves it from wishlist to bought; a different book of the same name stays', () => {
    expect(ids(run('circus ship').wishlist)).toContain('wishlist:2288');
    const after = run('circus ship', [buy('wishlist:2288')]);
    expect(ids(after.wishlist)).not.toContain('wishlist:2288');
    expect([after.bought[0].purchase.recordId, after.bought[0].record?.id]).toEqual(['wishlist:2288', 'wishlist:2288']);
    for (const q of ['circ', 'cirkus ship', 'chris van dusen', 'the circus sh']) {
      expect(run(q, [buy('wishlist:2288')]).bought.map((b) => b.purchase.recordId), q).toContain('wishlist:2288');
    }
    const home = run('home', [buy('wishlist:1488')]); // two different books called 'Home'
    expect(home.bought[0].purchase.recordId).toBe('wishlist:1488');
    expect(ids(home.wishlist)).toContain('wishlist:2768');
    expect(ids(home.wishlist)).not.toContain('wishlist:1488');
  });
  it('a wishlist book bought under another spelling of the same title leaves the wishlist, the owned copy stays', () => {
    const r = run('pinocchio', [buy('wishlist:536')]);
    expect(ids(r.wishlist)).not.toContain('wishlist:536');
    expect(ids(r.wishlist)).not.toContain('wishlist:782'); // 'Pinnocchio': same book, same author
    expect(r.owned[0].record.id).toBe('owned:english:340');
    expect(r.bought).toHaveLength(1);
  });
  it('unlisted purchases (no recordId) are found by title, partial word, typo, author and publisher', () => {
    const un = purchase({ title: 'Mystery Unlisted Tale', author: 'Zed Zebra', publisher: 'Zippy Press', unlisted: true });
    for (const q of ['mystery unlisted tale', 'myst', 'mistery unlisted', 'zebra', 'zippy', 'tale unlisted mystery']) {
      const b = run(q, [un]).bought;
      expect(b.length, q).toBe(1);
      expect(b[0].record).toBeNull();
      expect(b[0].score, q).toBeGreaterThanOrEqual(CONFIDENT_SCORE);
    }
    expect(run('lorax', [un]).bought).toEqual([]);
  });
  it('an unlisted purchase of a title that is on the wishlist takes that record off the wishlist', () => {
    const r = run('gruffalo', [purchase({ title: 'The Gruffalo', unlisted: true })]);
    expect(r.bought).toHaveLength(1);
    expect(r.wishlist.map((h) => h.record.title)).not.toContain('The Gruffalo');
    expect(r.wishlist.map((h) => h.record.title)).toContain("The Gruffalo's Child");
  });
  it('several purchases: best match first, ties newest first, unrelated ones left out', () => {
    const bag = [buy('wishlist:2288'), buy('wishlist:4', { boughtAt: 1_700_000_900_000 }), buy('wishlist:1252'), buy('wishlist:2310')]; // last = The Gruffalo's Child
    const r = run('circus', bag);
    expect(r.bought).toHaveLength(3);
    expect(r.bought.map((b) => b.purchase.recordId)).not.toContain('wishlist:2310');
    for (let i = 1; i < r.bought.length; i++) expect(r.bought[i].score).toBeLessThanOrEqual(r.bought[i - 1].score);
    const tied = run('circus ship', [buy('wishlist:2288'), buy('wishlist:2288', { id: 'again', boughtAt: 1_700_000_800_000 })]).bought;
    expect(tied[0].purchase.id).toBe('again');
  });
  it('a purchase with an unknown record id or missing fields is handled', () => {
    const r = run('zzzfoo', [purchase({ recordId: 'wishlist:99999', title: 'Zzzfoo Bar' })]);
    expect([r.bought.length, r.bought[0].record]).toEqual([1, null]);
    const broken = [{ id: 'x', recordId: 'nope', title: undefined, author: null, publisher: undefined, language: undefined, stall: '', price: '', boughtAt: 0, unlisted: true }] as unknown as FairPurchase[];
    expect(() => run('circus ship', broken)).not.toThrow();
  });
  it('a fair_addition record is a library hit until a purchase explains it', () => {
    const fa: CatalogRecord = { ...RECORDS[0], id: 'fair:abc', source: 'fair_addition', title: 'Fair Special Book', author: 'Anon', publisher: '' };
    const idx = buildIndex([...RECORDS, fa]);
    expect(checkQuery(idx, 'fair special', []).owned[0].record.id).toBe('fair:abc');
    const bought = checkQuery(idx, 'fair special', [purchase({ recordId: 'fair:abc', title: fa.title, unlisted: true })]);
    expect([bought.owned.length, bought.bought.length]).toEqual([0, 1]);
  });
  const exact = RECORDS.filter((r) => r.source === 'wishlist' && r.ownedMatches.some((m) => m.kind === 'exact'));
  it('wishlist books whose title is already owned (exact) carry the caution data and show up in BOTH groups', () => {
    expect(exact.length).toBeGreaterThanOrEqual(40);
    const bad: string[] = [];
    for (const w of exact) {
      const r = run(w.title);
      const wanted = w.ownedMatches.filter((m) => m.kind === 'exact').map((m) => m.id);
      if (!wanted.some((id) => ids(r.owned.slice(0, 5)).includes(id))) bad.push(`${w.id} "${w.title}": owned ${wanted} not in top 5 owned`);
      if (!ids(r.wishlist.slice(0, 5)).includes(w.id)) bad.push(`${w.id} "${w.title}": wishlist record not in top 5 wishlist`);
      for (const id of wanted) expect(byId.get(id)?.source).toBe('owned');
    }
    expect(bad).toEqual([]);
  });
  it('after buying a wishlist book that duplicates an owned one, both the owned card and the bought card show', () => {
    const r = run('pinocchio', [buy(exact.find((x) => x.title === 'Pinocchio')!.id)]);
    expect(r.owned[0].record.source).toBe('owned');
    expect(r.bought).toHaveLength(1);
  });
});

function rng(seedValue: number) {
  let s = seedValue >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'on', 'to', 'my', 'for', 'is', 'at', 'by', 'with']);

describe('sweeps over every catalog record (deterministic)', () => {
  const owned = RECORDS.filter((r) => r.source === 'owned' && normalizeText(r.title).length >= 4);
  const sameTitle = new Map<string, number>();
  for (const r of RECORDS) sameTitle.set(`${r.source}|${normalizeText(r.title)}`, (sameTitle.get(`${r.source}|${normalizeText(r.title)}`) ?? 0) + 1);

  it('every record is found by its own exact title, in its own group only, among the first hits', () => {
    const bad: string[] = [];
    for (const [i, r] of RECORDS.entries()) {
      if (!normalizeText(r.title) || (r.source === 'wishlist' && i % 3 !== 0)) continue; // every owned book, every third wishlist book
      const res = run(r.title);
      const own = r.source === 'owned' ? res.owned : res.wishlist;
      const rank = own.findIndex((h) => h.record.id === r.id);
      if (rank < 0 || rank >= 2 + (sameTitle.get(`${r.source}|${normalizeText(r.title)}`) ?? 1) || own[rank].score < CONFIDENT_SCORE) bad.push(`${r.id} "${r.title}" rank=${rank}`);
      if ((r.source === 'owned' ? res.wishlist : res.owned).some((h) => h.record.id === r.id)) bad.push(`${r.id} leaked into the other group`);
    }
    expect(bad).toEqual([]);
  });

  function sweep(name: string, make: (r: CatalogRecord, toks: string[], rand: () => number) => string | null, minShare: number) {
    it(name, () => {
      const rand = rng(20240607);
      let n = 0;
      let ok = 0;
      const bad: string[] = [];
      for (const r of owned) {
        const q = make(r, normalizeText(r.title).split(' '), rand);
        if (!q) continue;
        n++;
        const hits = run(q).owned;
        const rank = hits.findIndex((h) => h.record.id === r.id);
        if (rank >= 0 && rank < 3 && hits[rank].score >= CONFIDENT_SCORE) ok++;
        else bad.push(`${r.id} "${r.title}" q="${q}" rank=${rank}`);
      }
      expect(n).toBeGreaterThan(100);
      expect(ok / n, bad.slice(0, 8).join('\n')).toBeGreaterThanOrEqual(minShare);
    });
  }
  const pickTok = (toks: string[], rand: () => number) => {
    const c = toks.map((t, i) => [t, i] as const).filter(([t]) => t.length >= 5 && !STOP.has(t));
    return c.length ? c[Math.floor(rand() * c.length)] : null;
  };
  sweep('one typo (delete / substitute / double) in a 5+ letter word', (_r, toks, rand) => {
    const p = pickTok(toks, rand);
    if (!p) return null;
    const [t, i] = p;
    const k = 1 + Math.floor(rand() * (t.length - 2));
    const kind = Math.floor(rand() * 3);
    const o = [...toks];
    o[i] = kind === 0 ? t.slice(0, k) + t.slice(k + 1) : kind === 1 ? `${t.slice(0, k)}${'aeiourstnl'[Math.floor(rand() * 10)]}${t.slice(k + 1)}` : t.slice(0, k) + t[k] + t.slice(k);
    return o.join(' ');
  }, 0.99);
  sweep('two adjacent letters swapped in a 5+ letter word', (_r, toks, rand) => {
    const p = pickTok(toks, rand);
    if (!p) return null;
    const [t, i] = p;
    const k = 1 + Math.floor(rand() * (t.length - 3));
    const o = [...toks];
    o[i] = t.slice(0, k) + t[k + 1] + t[k] + t.slice(k + 2);
    return o.join(' ');
  }, 0.99);
  sweep('words in reverse order', (_r, toks) => {
    const c = toks.filter((t) => !STOP.has(t));
    return c.length >= 2 && c.length <= 4 ? [...c].reverse().join(' ') : null;
  }, 0.99);
  sweep('filler words (the / of / and ...) left out', (_r, toks) => {
    const o = toks.filter((t) => !STOP.has(t));
    return o.length >= 1 && o.length < toks.length ? o.join(' ') : null;
  }, 0.99);
  sweep('the first 60 percent of the title, as typed so far', (_r, toks) => {
    const j = toks.join(' ');
    return j.length >= 8 ? j.slice(0, Math.max(5, Math.ceil(j.length * 0.6))) : null;
  }, 0.99);
  sweep('last word missing', (_r, toks) => (toks.length >= 3 ? toks.slice(0, -1).join(' ') : null), 0.99);
  sweep('first word missing', (_r, toks) => (toks.length >= 3 && toks[0].length > 2 && !STOP.has(toks[0]) ? toks.slice(1).join(' ') : null), 0.99);
  sweep('SHOUTING with extra spaces', (_r, toks) => `  ${toks.join('   ').toUpperCase()}  `, 0.99);
  sweep('title word + author word', (r, toks) => {
    const t = toks.filter((x) => x.length >= 4 && !STOP.has(x));
    const a = normalizeText(r.author).split(' ').filter((x) => x.length >= 4 && !/^(translated|translate|collection|multiple)$/.test(x));
    return t.length && a.length ? `${t[0]} ${a[a.length - 1]}` : null;
  }, 0.95);

  const TRANSLIT: Array<[string, RegExp, string]> = [
    ['th -> t', /th/, 't'], ['t -> th', /t(?!h)/, 'th'], ['a -> aa', /a/, 'aa'], ['aa -> a', /aa/, 'a'], ['v -> w', /v/, 'w'], ['doubled -> single', /([bcdfgjklmnprstvyz])\1/, '$1'],
    ['single -> doubled', /(?<=[aeiou])([bdgklmnprtv])(?=[aeiou])/, '$1$1'], ['i -> ee', /i/, 'ee'], ['ee -> i', /ee/, 'i'], ['u -> oo', /u/, 'oo'], ['oo -> u', /oo/, 'u'],
    ['d -> dh', /d(?!h)/, 'dh'], ['dh -> d', /dh/, 'd'], ['b -> bh', /b(?!h)/, 'bh'], ['s -> sh', /s(?!h)/, 'sh'], ['sh -> s', /sh/, 's'], ['k -> c', /k/, 'c'], ['c -> k', /c/, 'k'],
    ['y -> i', /y/, 'i'], ['drop final m', /m$/, ''], ['drop final u', /u$/, ''], ['j -> jj', /j/, 'jj'],
  ];
  it.each(TRANSLIT)('Telugu title spelled differently (%s) still finds the owned book', (_name, re, rep) => {
    let n = 0;
    const bad: string[] = [];
    for (const r of owned.filter((x) => /^owned:(telugu|new)/.test(x.id) && x.language !== 'English')) {
      const toks = normalizeText(r.title).split(' ');
      const hit = toks.map((t, i) => [t, i] as const).find(([t]) => re.test(t) && t.length >= 4);
      if (!hit) continue;
      const o = [...toks];
      o[hit[1]] = hit[0].replace(re, rep);
      if (!o[hit[1]] || o[hit[1]] === hit[0]) continue;
      n++;
      const hits = run(o.join(' ')).owned;
      const rank = hits.findIndex((h) => h.record.id === r.id);
      if (rank < 0 || rank > 2 || hits[rank].score < CONFIDENT_SCORE) bad.push(`${r.id} "${r.title}" q="${o.join(' ')}" rank=${rank}`);
    }
    expect(n).toBeGreaterThan(5);
    expect(bad).toEqual([]);
  });
});

// Speed (Node, whole catalog). Bounds are loose so a slow CI box does not flake; the measured numbers are printed.
describe('speed on the full catalog', () => {
  const summary = (xs: number[]) => ({ n: xs.length, avg: +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2), p95: +[...xs].sort((a, b) => a - b)[Math.floor(0.95 * xs.length)].toFixed(2), max: +Math.max(...xs).toFixed(2) });
  const time = (idx: SearchIndex, qs: string[], bag: FairPurchase[] = []) =>
    qs.map((q) => {
      const t = performance.now();
      checkQuery(idx, q, bag);
      return performance.now() - t;
    });

  function queries300(): string[] {
    const rand = rng(99);
    const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
    const titles = RECORDS.map((r) => r.title).filter(Boolean);
    const authors = RECORDS.map((r) => r.author).filter((a) => a.length > 5).map((a) => a.split(/[;,]/)[0]);
    const qs: string[] = [];
    for (let i = 0; i < 110; i++) qs.push(pick(titles));
    for (let i = 0; i < 60; i++) {
      const w = pick(titles).split(' ');
      const k = Math.floor(rand() * w.length);
      if (w[k].length >= 5) w[k] = w[k].slice(0, 2) + w[k].slice(3);
      qs.push(w.join(' '));
    }
    for (let i = 0; i < 50; i++) qs.push(pick(titles).slice(0, 6));
    for (let i = 0; i < 40; i++) qs.push(pick(authors));
    for (let i = 0; i < 10; i++) qs.push(pick(RECORDS.map((r) => r.publisher).filter(Boolean)));
    for (let i = 0; i < 20; i++) qs.push(pick(['qzxv', 'blorptastic', 'foobar baz', 'hrrmph', 'zyzzyva', 'asdf', 'lkjhg', 'mnbvc']));
    for (let i = 0; i < 10; i++) qs.push(pick(['a', 'b', 'c', 'm', 's', 't', 'k', 'p', 'r']));
    return qs;
  }

  it('builds the index quickly (records cloned so the per-record cache cannot help)', () => {
    const times = [0, 1, 2].map(() => {
      const copy = structuredClone(RECORDS);
      const t = performance.now();
      buildIndex(copy);
      return performance.now() - t;
    });
    console.info('[search-quality] index build ms', times.map((x) => x.toFixed(1)).join(', '));
    expect(Math.min(...times)).toBeLessThan(1000);
  });
  it('answers 300 realistic stall queries fast, with the typo net cold and warm', () => {
    const qs = queries300();
    expect(qs.length).toBe(300);
    for (const warm of [false, true]) {
      const idx = buildIndex(structuredClone(RECORDS));
      if (warm) warmSearch(idx);
      const s = summary(time(idx, qs));
      console.info(`[search-quality] checkQuery x300 ${warm ? 'warm' : 'cold'}`, JSON.stringify(s));
      expect(s.avg).toBeLessThan(25);
      expect(s.p95).toBeLessThan(100);
      expect(s.max).toBeLessThan(750);
    }
  });
  it('keeps up with typing: every prefix of 20 titles answers in well under a frame budget', () => {
    const idx = buildIndex(structuredClone(RECORDS));
    warmSearch(idx);
    const rand = rng(5);
    const titles = RECORDS.map((r) => r.title).filter((t) => t.length > 6);
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      const t = titles[Math.floor(rand() * titles.length)];
      for (let k = 1; k <= t.length; k++) times.push(...time(idx, [t.slice(0, k)]));
    }
    const s = summary(times);
    console.info('[search-quality] keystrokes', JSON.stringify(s));
    expect(s.p95).toBeLessThan(40);
    expect(s.max).toBeLessThan(400);
  });
  it('a pasted 120+ character listing stays bounded', () => {
    const idx = buildIndex(structuredClone(RECORDS));
    const qs = RECORDS.filter((_, i) => i % 600 === 0).map((r) => `${r.title} ${r.author} ${r.publisher} hardcover 2019 edition illustrated by someone else with a very long subtitle`);
    const times = time(idx, qs);
    console.info('[search-quality] long paste', JSON.stringify(summary(times)));
    expect(Math.max(...times)).toBeLessThan(2000);
  });
  it('checkQuery with 200 purchases in the bag is not noticeably slower', () => {
    const bag: FairPurchase[] = RECORDS.filter((r) => r.source === 'wishlist').slice(0, 200).map((r, i) => ({ id: `p${i}`, recordId: r.id, title: r.title, author: r.author, publisher: '', language: 'English', stall: '', price: '', boughtAt: 1_700_000_000_000 + i, unlisted: false }));
    const s = summary(time(buildIndex(structuredClone(RECORDS)), queries300().slice(0, 120), bag));
    console.info('[search-quality] checkQuery with 200 purchases', JSON.stringify(s));
    expect(s.avg).toBeLessThan(40);
    expect(s.p95).toBeLessThan(150);
  });
  it('searchRecords with a source filter returns only that source and honours the limit', () => {
    const w = searchRecords(index, 'the', { sources: ['wishlist'], limit: 500 });
    expect([w.length, w.every((h) => h.record.source === 'wishlist')]).toEqual([500, true]);
    const o = searchRecords(index, 'the', { sources: ['owned'], limit: 5 });
    expect([o.length, o.every((h) => h.record.source === 'owned')]).toEqual([5, true]);
    expect(searchRecords(index, 'circus', { limit: 2 })).toHaveLength(2);
  });
});
