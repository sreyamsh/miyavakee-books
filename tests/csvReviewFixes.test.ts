import { describe, expect, it } from 'vitest';
import { importFromRows } from '../src/lib/csv';

// Review fixes in the spreadsheet importer: the Sheet3 register layout and the same book listed with
// the author written another way (mirrors scripts/build_data.py, see tests/xlsxImport.test.ts for the parity run).

describe('importFromRows: the accession register tab (Sheet3 layout)', () => {
  const rows = [
    ['Sno', 'Book Name', 'No', 'ISBN no. ', 'Author', 'Illustrator', 'Publisher', 'Language', 'Genre', 'Verified', 'ENTRY  DATE', 'RECEVIED DATE', 'REMARKS', 'working date', ''],
    ['1', 'Aaku Kuralu Aadayam', '1', '81-237-2478-0', 'A. Raghavaya', 'Suresh Lal', 'National Book  Trust ', '1. Telugu', '', '', '', '', 'receive/entry/genre', '', ''],
    ['2', 'Mumtaz Kalala Allikaloo', '2', '978-93-5022-083-2', 'Jolly Rohatgi', 'Ram Somi', 'Pratham Books ', '3. Biling - T/E', 'fiction', 'Verified', '45348', '44624', 'completed', '', ''],
    ['3', 'Home', '', '978-81-237-019-2', 'no', 'Mikky Patel', 'TULIKA', '6. Picture Book ', 'Wordless Picture', 'VERIFIED', '', '', 'g', '', ''],
    ['4', ' ', '1', '978-81-8479-441-0', 'Mini Shrinivasan', 'Deval Maniar', 'Pratham Books ', '3. Biling - T/E', '', '', '', '', '', '', ''],
  ];
  const res = importFromRows(rows, 'Sheet3')!;

  it('reads it as a library: copies from No, languages normalised, REMARKS is not a note, no title skipped', () => {
    expect(res.kind).toBe('library');
    expect(res.records.map((r) => r.id)).toEqual(['owned:sheet3:2', 'owned:sheet3:3', 'owned:sheet3:4']);
    expect(res.records.map((r) => r.copyCount)).toEqual([1, 2, 1]);
    expect(res.records.map((r) => r.language)).toEqual(['Telugu', 'Bilingual', 'Other']);
    expect(res.records.every((r) => r.note === '' && r.origin === 'Sheet3' && r.ageGroups.length === 0)).toBe(true);
    expect(res.skipped).toBe(1);
  });

  it('uses one spelling for a publisher, drops placeholder authors, tidies the genre case', () => {
    expect(res.records.map((r) => r.publisher)).toEqual(['National Book Trust, India', 'Pratham Books', 'Tulika publishers']);
    expect(res.records[2].author).toBe('');
    expect(res.records[1].genre).toBe('Fiction');
  });
});

describe('importFromRows: same book, author written another way', () => {
  it('merges library rows that differ only by a "translated by" tail, adding copies', () => {
    const rows = [
      ['Name', 'Author', 'Language', 'Age Group', ''],
      ['Naa Football', 'Kshama Sharma', 'Telugu', 'K', ''],
      ['naa football', 'Kshama Sharma\ntranslated by siri', 'Telugu', 'M', '2 copies'],
    ];
    const r = importFromRows(rows, 'Telugu')!;
    expect(r.records).toHaveLength(1);
    expect(r.records[0]).toMatchObject({ id: 'owned:telugu:2', copyCount: 3, ageGroups: ['K', 'M'] });
  });

  it('merges wishlist titles whose author is spelled another way, and a blank author joins the one authored record', () => {
    const rows = [
      ['Sr No', 'title', 'author', 'book_format', 'language'],
      ['1', 'The Carrot Seed', 'Ruth Krauss', 'picture_book', 'English'],
      ['2', 'The Carrot Seed', 'Krauss, Ruth', '', 'English'],
      ['3', "Charlotte's Web", 'Elwyn Brooks White', '', 'English'],
      ['4', "Charlotte's Web", 'E. B. White', 'chapter_book', 'English'],
      ['5', 'A Little Princess', 'Frances Hodgson Burnett', '', 'English'],
      ['6', 'A Little Princess', 'Unknown', '', 'English'],
      ['7', 'Home', 'Anna One', '', 'English'],
      ['8', 'Home', 'Bella Two', '', 'English'],
      ['9', 'Home', '', '', 'English'],
    ];
    const r = importFromRows(rows, 'catalogue-english')!;
    const byId = new Map(r.records.map((x) => [x.id, x]));
    expect(byId.get('wishlist:1')).toMatchObject({ srNos: [1, 2], dupCount: 2, author: 'Ruth Krauss' });
    expect(byId.get('wishlist:3')).toMatchObject({ srNos: [3, 4], dupCount: 2, bookFormat: 'chapter_book' });
    expect(byId.get('wishlist:5')).toMatchObject({ srNos: [5, 6], dupCount: 2 });
    // two different authors on one title stay apart, and the blank one is ambiguous so it stays too
    expect(r.records.filter((x) => x.title === 'Home').map((x) => x.id)).toEqual(['wishlist:7', 'wishlist:8', 'wishlist:9']);
    expect(r.records.map((x) => x.srNos[0])).toEqual([1, 3, 5, 7, 8, 9]);
  });
});
