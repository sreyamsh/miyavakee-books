import { describe, expect, it } from 'vitest';
import seed from '../src/data/catalog.json';
import type { CatalogRecord, CatalogSeed, FairPurchase } from '../src/types';
import { normalizeText } from '../src/lib/normalize';
import {
  detectImportKind,
  fairHaulCsv,
  formatLocalDate,
  formatLocalIso,
  importFromRows,
  parseCsv,
  parseImportCsv,
  remainingWishlistCsv,
  toCsv,
  updatedLibraryCsv,
} from '../src/lib/csv';

const catalog = seed as unknown as CatalogSeed;

// ---------- parseCsv / toCsv ----------

describe('parseCsv', () => {
  it('reads simple rows with LF, CRLF and CR endings', () => {
    const want = [['a', 'b'], ['c', 'd']];
    expect(parseCsv('a,b\nc,d')).toEqual(want);
    expect(parseCsv('a,b\r\nc,d\r\n')).toEqual(want);
    expect(parseCsv('a,b\rc,d\r')).toEqual(want);
  });

  it('strips a UTF-8 BOM', () => {
    expect(parseCsv('﻿Title,Author\nx,y')).toEqual([['Title', 'Author'], ['x', 'y']]);
  });

  it('reads quoted cells with commas, escaped quotes and newlines', () => {
    expect(parseCsv('"a,b","say ""hi""","line1\nline2"\n')).toEqual([['a,b', 'say "hi"', 'line1\nline2']]);
    expect(parseCsv('"x\r\ny",z')).toEqual([['x\r\ny', 'z']]);
  });

  it('keeps empty cells, drops trailing blank lines, keeps inner blank lines', () => {
    expect(parseCsv('a,,c\n,,\n')).toEqual([['a', '', 'c'], ['', '', '']]);
    expect(parseCsv('a\n\n\n')).toEqual([['a']]);
    expect(parseCsv('a\n\nb')).toEqual([['a'], [''], ['b']]);
    expect(parseCsv('a,\n')).toEqual([['a', '']]);
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('\n\n')).toEqual([]);
  });

  it('is lenient about stray quotes inside unquoted cells and an unterminated quote', () => {
    expect(parseCsv('5" pipe,x')).toEqual([['5" pipe', 'x']]);
    expect(parseCsv('"never closed,x')).toEqual([['never closed,x']]);
  });
});

describe('toCsv', () => {
  it('uses CRLF and quotes only when needed', () => {
    expect(toCsv([['a', 'b c'], ['d,e', 'f']])).toBe('a,b c\r\n"d,e",f\r\n');
    expect(toCsv([['say "hi"', 'x\ny']])).toBe('"say ""hi""","x\ny"\r\n');
    expect(toCsv([])).toBe('');
  });

  it('neutralizes formula injection but leaves plain numbers alone', () => {
    expect(toCsv([['=SUM(A1)', '+1+1', '-cmd', '@x', '\tx']])).toBe("'=SUM(A1),'+1+1,'-cmd,'@x,'\tx\r\n");
    expect(toCsv([['-5', '+91', '3.14', '-0.5', '1e5', '.5']])).toBe('-5,+91,3.14,-0.5,1e5,.5\r\n');
    expect(toCsv([['-5 apples', '=1']])).toBe("'-5 apples,'=1\r\n");
  });

  it('turns null / undefined / numbers into cells', () => {
    expect(toCsv([[null, undefined, 7, 'x']])).toBe(',,7,x\r\n');
  });

  it('round-trips awkward text through parseCsv unchanged', () => {
    const rows = [
      ['Title', 'Author', 'Notes'],
      ['Nasreen’s "Secret" School', 'Jeanette Winter; translated by Vidushak', 'line one\nline two'],
      ['నేనే బుద్ధిగానే ఉంటా', 'Siri Mallika', 'Telugu script, with comma'],
      ['Café Crème Brûlée ☃ 📚', '', ' leading and trailing '],
      ['a,b', 'c"d', "e'f"],
      ['', '', ''],
      ['only one cell'],
      ['crlf\r\ninside'],
      ['5-in-1', '-12', '3.5'],
    ];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it('round-trips a row holding a single empty cell and a run of blank cells', () => {
    const rows = [['a'], [''], ['b', '', '']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it('round-trips random printable junk', () => {
    let s = 42;
    const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
    const alphabet = ['a', 'B', ' ', ',', '"', '\n', '\r', 'é', 'క', "'", '1', '.', 'x'];
    const rows: string[][] = [];
    for (let r = 0; r < 200; r++) {
      const row: string[] = [];
      const n = 1 + Math.floor(rnd() * 4);
      for (let c = 0; c < n; c++) {
        let cell = '';
        const len = Math.floor(rnd() * 8);
        for (let k = 0; k < len; k++) cell += alphabet[Math.floor(rnd() * alphabet.length)];
        // formula-looking cells are intentionally rewritten by toCsv, so start with a letter
        row.push('t' + cell);
      }
      rows.push(row);
    }
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
});

// ---------- header detection ----------

describe('detectImportKind', () => {
  it('recognises the library sheets in any case', () => {
    expect(detectImportKind(['Code', 'Language', 'Name', 'Author', 'Illustrator', 'Publisher', 'Age Group'])).toBe('library');
    expect(detectImportKind(['code', 'LANGUAGE', 'name', 'author'])).toBe('library');
    expect(detectImportKind(['BOOK name', 'Author Name', 'Book Type'])).toBe('library');
    expect(detectImportKind(['Code', 'Language', 'Name', 'Author', 'Illustrator', 'Publisher', 'Age Group', 'Notes'])).toBe('library');
  });

  it('recognises the wishlist sheet', () => {
    expect(detectImportKind(['Sr No', 'title', 'author', 'barcode', 'book_format', 'language'])).toBe('wishlist');
    expect(detectImportKind(['Sr No', 'title'])).toBe('wishlist');
    expect(detectImportKind(['title', 'book_format'])).toBe('wishlist');
    expect(detectImportKind(['SR. NO.', 'Title'])).toBe('wishlist');
  });

  it('recognises our own fair haul export', () => {
    expect(detectImportKind(['Title', 'Author', 'Publisher', 'Language', 'Stall', 'Price', 'Bought At', 'Listed', 'Record Id'])).toBe('fair');
  });

  it('returns null for anything else', () => {
    expect(detectImportKind(['Name', 'Phone'])).toBeNull();
    expect(detectImportKind(['title', 'author'])).toBeNull();
    expect(detectImportKind([])).toBeNull();
    expect(detectImportKind(['Sno', 'Book Name', 'No', 'ISBN no.', 'Author'])).toBeNull();
  });
});

// ---------- importing ----------

const LIBRARY_ROWS: string[][] = [
  ['Code', 'Language', 'Name', 'Author', 'Illustrator', 'Publisher', 'Age Group', '', ''],
  ['', 'Telugu', 'Nene buddigane unta', 'siri mallika', 'gayatri vennela', 'manchi pusthakam', 'B', 'Legend', ''],
  ['', 'Telugu', 'pichi pullayya', 'leo tolstoy\ntranslated by k suresh', '', 'Manchi pusthakam', 'T', 'Age Group', ''],
  ['', 'Telugu ', 'Chitti Ala', 'Sumana Chandavarkar', 'Prakash Eeshwaramurthy', 'Manchi pusthakam', 'k', '1-4yrs', 'B (babies)'],
  ['', 'Multi', 'two copy book', '', '', '', 'K,M', '2 copies', ''],
  ['', 'English', 'the seed', 'deepa balsavar', '', 'muskan', 'T/M', 'hard bound', ''],
  ['', '', '', '', '', '', '', 'Adults', 'A'],
  ['', '', 'ghost', '', '', '', '', '3 cop', ''],
  ['', 'Telugu', '', 'orphan author', '', '', 'K', '', ''],
  ['', '', '', '', '', '', '', '', ''],
  ['', 'English', 'Pinocchio', '', '', 'Muskan', '10+', 'hard bound (damaged)', ''],
];

describe('importFromRows: library', () => {
  const res = importFromRows(LIBRARY_ROWS, 'Telugu')!;
  const by = (id: string) => res.records.find((r) => r.id === id)!;

  it('detects the kind and the sheet name', () => {
    expect(res.kind).toBe('library');
    expect(res.sheetName).toBe('Telugu');
    expect(res.purchases).toEqual([]);
  });

  it('ids follow owned:<sheet lowercase>:<1-based row>', () => {
    expect(res.records.map((r) => r.id)).toEqual([
      'owned:telugu:2',
      'owned:telugu:3',
      'owned:telugu:4',
      'owned:telugu:5',
      'owned:telugu:6',
      'owned:telugu:8',
      'owned:telugu:11',
    ]);
    expect(res.records.every((r) => r.source === 'owned' && r.origin === 'Telugu')).toBe(true);
  });

  it('cleans titles, authors and publishers like the build script', () => {
    expect(by('owned:telugu:2')).toMatchObject({
      title: 'Nene buddigane unta', // mixed case is never touched
      author: 'Siri Mallika',
      illustrator: 'Gayatri Vennela',
      language: 'Telugu',
      ageGroups: ['B'],
      copyCount: 1,
      note: '',
    });
    expect(by('owned:telugu:3').title).toBe('Pichi Pullayya'); // all lowercase is recased
    expect(by('owned:telugu:3').author).toBe('Leo Tolstoy; Translated by K Suresh');
    // same publisher, different casing -> one display name (the cased spelling wins)
    expect(by('owned:telugu:2').publisher).toBe('Manchi pusthakam');
    expect(by('owned:telugu:3').publisher).toBe('Manchi pusthakam');
    expect(by('owned:telugu:4').language).toBe('Telugu');
    expect(by('owned:telugu:4').ageGroups).toEqual(['K']);
  });

  it('ignores the legend block in the notes columns', () => {
    for (const r of res.records) {
      expect(['', 'hard bound', 'hard bound (damaged)']).toContain(r.note);
    }
    expect(by('owned:telugu:2').note).toBe('');
    expect(by('owned:telugu:4').note).toBe('');
    expect(by('owned:telugu:4').copyCount).toBe(1);
  });

  it('reads copies and notes from column H', () => {
    expect(by('owned:telugu:5')).toMatchObject({ copyCount: 2, note: '', language: 'Multi', ageGroups: ['K', 'M'] });
    expect(by('owned:telugu:6')).toMatchObject({ copyCount: 1, note: 'hard bound', ageGroups: ['M', 'T'] });
    expect(by('owned:telugu:11').note).toBe('hard bound (damaged)');
  });

  it('skips blank and title-less rows, counts and explains the ones that had data', () => {
    // row 7 holds only legend text (no title, nothing else): ignored without a fuss
    expect(res.records.find((r) => r.id === 'owned:telugu:7')).toBeUndefined();
    expect(by('owned:telugu:8')).toMatchObject({ title: 'Ghost', copyCount: 3, note: '' });
    expect(res.skipped).toBe(1);
    expect(res.warnings.some((w) => w.includes('Row 9'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('10+'))).toBe(true);
  });

  it('falls back to the sheet language when the Language cell is blank, and to Telugu otherwise', () => {
    const rows = [['Code', 'Language', 'Name'], ['', '', 'a book']];
    expect(importFromRows(rows, 'English')!.records[0].language).toBe('English');
    expect(importFromRows(rows, 'Telugu')!.records[0].language).toBe('Telugu');
    expect(importFromRows(rows)!.records[0].id).toBe('owned:import:2');
  });

  it('merges the same title and author within a sheet, adding copies', () => {
    const rows = [
      ['Name', 'Language', 'Author'],
      ['Tales of Tenali Rama', 'English', 'x'],
      ['tales of tenali rama', 'English', 'X'],
      ['Tales of Tenali Rama', 'English', 'someone else'],
    ];
    const r = importFromRows(rows, 'English')!;
    expect(r.records).toHaveLength(2);
    expect(r.records[0]).toMatchObject({ id: 'owned:english:2', copyCount: 2 });
  });

  it('imports the "new" tab style (BOOK name, Author Name, Book Type)', () => {
    const rows = [
      ['BOOK name', 'Author Name', 'Book Type'],
      ['Anubhavalu Gnyapakaalu', 'Sripada subrhamanyam', 'Aatmakatha'],
      ['', 'no title', 'Novel'],
    ];
    const r = importFromRows(rows, 'new')!;
    expect(r.records).toHaveLength(1);
    expect(r.records[0]).toMatchObject({
      id: 'owned:new:2',
      title: 'Anubhavalu Gnyapakaalu',
      author: 'Sripada subrhamanyam',
      genre: 'Aatmakatha',
      language: 'Telugu',
      ageGroups: ['A'], // the 'new' tab lists adult Telugu literature
      origin: 'new',
    });
    expect(r.skipped).toBe(1);
  });

  it('finds the header even when blank rows come first', () => {
    const rows = [[''], ['', ''], ['Name', 'Language'], ['A Book', 'English']];
    const r = importFromRows(rows)!;
    expect(r.records[0].id).toBe('owned:import:4');
  });

  it('returns null when nothing looks like one of our sheets', () => {
    expect(importFromRows([['Name', 'Phone'], ['a', '1']])).toBeNull();
    expect(importFromRows([])).toBeNull();
  });
});

describe('importFromRows: wishlist', () => {
  const rows = [
    ['Sr No', 'title', 'author', 'barcode', 'book_format', 'language'],
    ['1', 'Habber- Jabber- Law : A Nonsense Adventure', 'Sukumar Ray', '', 'poetry', 'American English'],
    ['2', 'Our World - Hamari Duniya', '', '', 'activity_book', 'Bilingual'],
    ['3', "NASREEN'S SECRET SCHOOL", 'Jeanette Winter', '', 'picture_book', 'Bilingual'],
    ['4', 'nasreen’s secret school', 'jeanette winter', '', '', 'Bilingual'],
    ['5', 'Mystery', '', '', 'not_a_format', ''],
    ['x', 'Bad serial', '', '', '', ''],
    ['', '', '', '', '', ''],
    ['7', '', 'no title', '', '', ''],
    ['8', 'Mystery', '', '', 'board_book', 'english'],
  ];
  const res = importFromRows(rows, 'catalogue-english')!;

  it('builds wishlist records with the first Sr No in the id', () => {
    expect(res.kind).toBe('wishlist');
    expect(res.records.map((r) => r.id)).toEqual(['wishlist:1', 'wishlist:2', 'wishlist:3', 'wishlist:5']);
    expect(res.records[0]).toMatchObject({
      source: 'wishlist',
      title: 'Habber- Jabber- Law : A Nonsense Adventure',
      bookFormat: 'poetry',
      language: 'English',
      copyCount: 0,
      origin: 'Books to buy',
      srNos: [1],
      dupCount: 1,
      ownedMatches: [],
    });
  });

  it('merges repeated titles (same author) into one record', () => {
    const nasreen = res.records.find((r) => r.id === 'wishlist:3')!;
    expect(nasreen.title).toBe("Nasreen's Secret School");
    expect(nasreen.srNos).toEqual([3, 4]);
    expect(nasreen.dupCount).toBe(2);
    expect(nasreen.bookFormat).toBe('picture_book');
    const mystery = res.records.find((r) => r.id === 'wishlist:5')!;
    expect(mystery.srNos).toEqual([5, 8]);
    expect(mystery.bookFormat).toBe('board_book'); // first record had no valid format
    expect(mystery.language).toBe('English');
  });

  it('skips unusable rows and says so', () => {
    expect(res.skipped).toBe(2);
    expect(res.warnings.some((w) => w.includes('Sr No'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('unknown book format'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('no title'))).toBe(true);
  });
});

describe('importFromRows: capped warnings', () => {
  it('collapses an avalanche of warnings into one summary line', () => {
    const rows: string[][] = [['Sr No', 'title']];
    for (let i = 0; i < 100; i++) rows.push(['bad', `t${i}`]);
    const r = importFromRows(rows)!;
    expect(r.skipped).toBe(100);
    expect(r.warnings.length).toBeLessThanOrEqual(26);
    expect(r.warnings[r.warnings.length - 1]).toMatch(/more similar warnings/);
  });
});

// ---------- exports ----------

const mk = (over: Partial<FairPurchase>): FairPurchase => ({
  id: 'p',
  recordId: null,
  title: 'T',
  author: '',
  publisher: '',
  language: 'English',
  stall: '',
  price: '',
  boughtAt: new Date(2026, 11, 18, 14, 5, 9).getTime(),
  unlisted: true,
  ...over,
});

describe('date helpers', () => {
  it('format local time without a zone', () => {
    const ms = new Date(2026, 0, 5, 7, 8, 9).getTime();
    expect(formatLocalIso(ms)).toBe('2026-01-05T07:08:09');
    expect(formatLocalDate(ms)).toBe('2026-01-05');
  });
});

describe('fairHaulCsv', () => {
  const purchases: FairPurchase[] = [
    mk({ id: 'b', recordId: 'wishlist:4', title: 'The Cricus Ship', author: 'Chris Van Dusen', stall: 'A12', price: '250', unlisted: false, boughtAt: new Date(2026, 11, 18, 15, 0, 0).getTime() }),
    mk({ id: 'a', title: 'Pathashala, "kathalu"', author: 'x\ny', publisher: 'Manchi', language: 'Telugu', price: '', boughtAt: new Date(2026, 11, 18, 10, 30, 5).getTime() }),
    mk({ id: 'c', title: '=cmd|calc', author: '-danger', boughtAt: new Date(2026, 11, 19, 9, 0, 0).getTime() }),
  ];

  it('writes the documented header and one row per purchase, oldest first', () => {
    const rows = parseCsv(fairHaulCsv(purchases));
    expect(rows[0]).toEqual(['Title', 'Author', 'Publisher', 'Language', 'Stall', 'Price', 'Bought At', 'Listed', 'Record Id']);
    expect(rows).toHaveLength(4);
    expect(rows[1][6]).toBe('2026-12-18T10:30:05');
    expect(rows[1][7]).toBe('unlisted');
    expect(rows[2]).toEqual(['The Cricus Ship', 'Chris Van Dusen', '', 'English', 'A12', '250', '2026-12-18T15:00:00', 'wishlist', 'wishlist:4']);
  });

  it('neutralizes formulas in exported cells', () => {
    const rows = parseCsv(fairHaulCsv(purchases));
    expect(rows[3][0]).toBe("'=cmd|calc");
    expect(rows[3][1]).toBe("'-danger");
  });

  it('round-trips through the importer (ids are regenerated, everything else survives)', () => {
    const clean = purchases.slice(0, 2);
    const res = parseImportCsv(fairHaulCsv(clean))!;
    expect(res.kind).toBe('fair');
    expect(res.records).toEqual([]);
    expect(res.purchases).toHaveLength(2);
    const [first, second] = res.purchases; // oldest first
    expect(first).toMatchObject({ recordId: null, title: 'Pathashala, "kathalu"', author: 'x y', publisher: 'Manchi', language: 'Telugu', unlisted: true, boughtAt: clean[1].boughtAt });
    expect(second).toMatchObject({ recordId: 'wishlist:4', title: 'The Cricus Ship', stall: 'A12', price: '250', unlisted: false, boughtAt: clean[0].boughtAt });
    expect(new Set(res.purchases.map((p) => p.id)).size).toBe(2);
  });

  it('restores neutralized cells on re-import and gives the same ids when imported twice', () => {
    const once = parseImportCsv(fairHaulCsv(purchases))!;
    const twice = parseImportCsv(fairHaulCsv(purchases))!;
    expect(once.purchases.find((p) => p.title === '=cmd|calc')).toBeDefined();
    expect(once.purchases.map((p) => p.id)).toEqual(twice.purchases.map((p) => p.id));
  });

  it('keeps two identical purchases apart', () => {
    const dup = [mk({ id: '1', title: 'Same' }), mk({ id: '2', title: 'Same' })];
    const res = parseImportCsv(fairHaulCsv(dup))!;
    expect(res.purchases).toHaveLength(2);
    expect(new Set(res.purchases.map((p) => p.id)).size).toBe(2);
  });

  it('warns about an unreadable date instead of losing the row', () => {
    const res = parseImportCsv('Title,Bought At,Listed\r\nA Book,not a date,unlisted\r\n')!;
    expect(res.purchases).toHaveLength(1);
    expect(res.warnings.some((w) => w.includes('Bought At'))).toBe(true);
  });

  it('exports just a header for an empty haul', () => {
    expect(parseCsv(fairHaulCsv([]))).toHaveLength(1);
  });
});

describe('updatedLibraryCsv', () => {
  const records = catalog.records;
  const owned = records.filter((r) => r.source === 'owned');

  it('uses the source sheet header and one row per owned record', () => {
    const rows = parseCsv(updatedLibraryCsv(records, []));
    expect(rows[0]).toEqual(['Code', 'Language', 'Name', 'Author', 'Illustrator', 'Publisher', 'Age Group', 'Notes']);
    expect(rows).toHaveLength(owned.length + 1);
  });

  it('carries copies, notes and age codes, and appends fair purchases as extra rows', () => {
    const recs: CatalogRecord[] = [
      { ...owned[0], title: 'Two Copies', copyCount: 2, note: '', ageGroups: ['K', 'M'] },
      { ...owned[0], id: 'owned:x:3', title: 'Bound', copyCount: 1, note: 'hard bound', ageGroups: ['T'] },
      { ...owned[0], id: 'owned:x:4', title: 'Both', copyCount: 3, note: 'magazine', ageGroups: [] },
    ];
    const p = mk({ id: 'p1', title: 'Fresh Find', author: 'New Author', publisher: 'Tulika', language: 'English', boughtAt: new Date(2026, 11, 18, 12, 0, 0).getTime() });
    const rows = parseCsv(updatedLibraryCsv(recs, [p]));
    expect(rows[1][6]).toBe('K,M');
    expect(rows[1][7]).toBe('2 copies');
    expect(rows[2][7]).toBe('hard bound');
    expect(rows[3][7]).toBe('3 copies, magazine');
    expect(rows[4]).toEqual(['', 'English', 'Fresh Find', 'New Author', '', 'Tulika', '', 'bought at fair 2026-12-18']);
  });

  it('re-imports to the same library (copies, notes, ages, titles)', () => {
    const csv = updatedLibraryCsv(records, []);
    const res = parseImportCsv(csv)!;
    expect(res.kind).toBe('library');
    // one sheet now: the same book listed on two tabs (title + author) merges, its copies added
    const keyOf = (r: { title: string; author: string }) => `${normalizeText(r.title)}|${normalizeText(r.author.replace(/[;,]?\s*translated by\b.*$/i, ''))}`;
    const seen = new Map<string, number>();
    for (const r of owned) seen.set(keyOf(r), (seen.get(keyOf(r)) ?? 0) + 1);
    const twice = new Set([...seen].filter(([, c]) => c > 1).map(([k]) => k));
    expect(res.records.length).toBe(seen.size);
    expect(res.records.reduce((sum, r) => sum + r.copyCount, 0)).toBe(owned.reduce((sum, r) => sum + r.copyCount, 0));
    const byTitle = new Map(res.records.map((r) => [keyOf(r), r]));
    for (const r of owned.filter((x) => !twice.has(keyOf(x))).slice(0, 400)) {
      const back = byTitle.get(keyOf(r))!;
      expect(back, r.id).toBeDefined();
      expect(back.copyCount).toBe(r.copyCount);
      expect(back.note).toBe(r.note);
      expect(back.ageGroups).toEqual(r.ageGroups);
      expect(back.language).toBe(r.language);
      expect(back.publisher).toBe(r.publisher);
    }
  });
});

describe('remainingWishlistCsv', () => {
  const wish = catalog.records.filter((r) => r.source === 'wishlist');

  it('lists every wishlist record that was not bought, with the source header', () => {
    const rows = parseCsv(remainingWishlistCsv(catalog.records, []));
    expect(rows[0]).toEqual(['Sr No', 'title', 'author', 'barcode', 'book_format', 'language']);
    expect(rows).toHaveLength(wish.length + 1);
    expect(rows[1][0]).toBe('1');
  });

  it('drops bought records only', () => {
    const p = mk({ id: 'x', recordId: 'wishlist:4', unlisted: false });
    const rows = parseCsv(remainingWishlistCsv(catalog.records, [p, mk({ id: 'u' })]));
    expect(rows).toHaveLength(wish.length);
    expect(rows.some((r) => r[1] === 'The Cricus Ship')).toBe(false);
  });

  it('re-imports as the same wishlist (ids, formats, languages)', () => {
    const res = parseImportCsv(remainingWishlistCsv(catalog.records, []))!;
    expect(res.kind).toBe('wishlist');
    expect(res.records).toHaveLength(wish.length);
    const ids = new Map(res.records.map((r) => [r.id, r]));
    for (const r of wish.slice(0, 500)) {
      const back = ids.get(r.id)!;
      expect(back.title).toBe(r.title);
      expect(back.bookFormat).toBe(r.bookFormat);
      expect(back.language).toBe(r.language);
      expect(back.author).toBe(r.author);
    }
  });
});
