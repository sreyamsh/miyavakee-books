// @ts-ignore node built-in; @types/node is not installed in this project
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import seed from '../src/data/catalog.json';
import type { CatalogSeed, FairPurchase } from '../src/types';
import { fairHaulCsv, toCsv } from '../src/lib/csv';
import { readSpreadsheetFile, sheetToRows } from '../src/lib/xlsxImport';

const catalog = seed as unknown as CatalogSeed;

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

const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd(); // vitest runs from the project root

function fileOf(name: string): File {
  const buf: Uint8Array = readFileSync(`${cwd}/${name}`);
  return new File([new Uint8Array(buf)], name);
}

// The two source workbooks are git-ignored (the app ships the converted catalog), so a clean checkout
// (CI) does not have them. The tests that read them run locally and skip there; everything about the
// importer itself is covered by the csv tests and the other cases in this file.
const hasOwned = existsSync(`${cwd}/Books of miyavakee.xlsx`);
const hasWishlist = existsSync(`${cwd}/Books to buy.xlsx`);
const hasBoth = hasOwned && hasWishlist;

describe('readSpreadsheetFile: real workbooks', () => {
  it.skipIf(!hasOwned)('reads Books of miyavakee.xlsx: Telugu, English, new and the Sheet3 register become library results, copied-subset tabs are reported', async () => {
    const results = await readSpreadsheetFile(fileOf('Books of miyavakee.xlsx'));
    const named = new Map(results.map((r) => [r.sheetName, r]));
    expect([...named.keys()]).toEqual(['Telugu', 'English', 'Sheet4', 'new', 'Sheet3', 'Base']);
    expect(named.get('Telugu')!.records).toHaveLength(262); // the two 'Naa Football' rows merge (a translator tail is not part of the author)
    expect(named.get('English')!.records).toHaveLength(358);
    expect(named.get('new')!.records).toHaveLength(88);
    expect(named.get('new')!.skipped).toBe(1);
    // Sheet3 is a register of different books (Telugu / bilingual), so it is imported; its 'No' column is the copy count
    const register = named.get('Sheet3')!;
    expect(register.records).toHaveLength(489);
    expect(register.records.reduce((n, r) => n + r.copyCount, 0)).toBe(497);
    expect(register.records.every((r) => r.origin === 'Sheet3' && r.note === '' && r.ageGroups.length === 0)).toBe(true);
    // Sheet4 only repeats English and Base is empty: both stay out
    for (const scratch of ['Sheet4', 'Base']) {
      const r = named.get(scratch)!;
      expect(r.records).toHaveLength(0);
      expect(r.warnings.join(' ')).toMatch(/skipped/);
    }
    for (const r of results) expect(r.kind).toBe('library');
  });

  it.skipIf(!hasWishlist)('reads Books to buy.xlsx as one wishlist result with merged duplicates', async () => {
    const results = await readSpreadsheetFile(fileOf('Books to buy.xlsx'));
    expect(results).toHaveLength(1);
    expect(results[0].kind).toBe('wishlist');
    expect(results[0].sheetName).toBe('catalogue-english');
    expect(results[0].records).toHaveLength(2665);
    expect(results[0].records.reduce((n, r) => n + r.dupCount, 0)).toBe(2900);
  });

  it.skipIf(!hasBoth)('reproduces the bundled seed record for record (everything except ownedMatches)', async () => {
    const results = [
      ...(await readSpreadsheetFile(fileOf('Books of miyavakee.xlsx'))),
      ...(await readSpreadsheetFile(fileOf('Books to buy.xlsx'))),
    ];
    // Sheet3 (the register) is readable on demand but deliberately not part of the seed
    const mine = results.filter((r) => r.sheetName !== 'Sheet3').flatMap((r) => r.records);
    expect(mine).toHaveLength(catalog.records.length);
    const seeded = new Map(catalog.records.map((r) => [r.id, r]));
    for (const r of mine) {
      const s = seeded.get(r.id);
      expect(s, r.id).toBeDefined();
      const { ownedMatches: _a, ...a } = r;
      const { ownedMatches: _b, ...b } = s!;
      void _a;
      void _b;
      expect(a).toEqual(b);
    }
  });

  it('reads a .csv file and an exported fair haul file', async () => {
    const csv = new File([toCsv([['Name', 'Language'], ['A Book', 'english']])], 'lib.csv');
    const [lib] = await readSpreadsheetFile(csv);
    expect(lib.kind).toBe('library');
    expect(lib.records[0]).toMatchObject({ title: 'A Book', language: 'English' });
    const haul = new File([fairHaulCsv([mk({ title: 'Bought One' })])], 'haul.csv');
    const [h] = await readSpreadsheetFile(haul);
    expect(h.kind).toBe('fair');
    expect(h.purchases[0].title).toBe('Bought One');
  });

  it('never fails silently: an unrecognizable csv comes back with a warning', async () => {
    const [r] = await readSpreadsheetFile(new File(['foo,bar\n1,2\n'], 'junk.csv'));
    expect(r.records).toEqual([]);
    expect(r.warnings[0]).toMatch(/recognise/);
  });

  it.skipIf(!hasWishlist)('sniffs the format when the file name has no useful extension', async () => {
    const buf: Uint8Array = readFileSync(`${(globalThis as unknown as { process: { cwd(): string } }).process.cwd()}/Books to buy.xlsx`);
    const asXlsx = await readSpreadsheetFile(new File([new Uint8Array(buf)], 'download'));
    expect(asXlsx[0].records).toHaveLength(2665);
    const asCsv = await readSpreadsheetFile(new File([toCsv([['Name', 'Language'], ['Some Book', 'Telugu']])], 'export (1)'));
    expect(asCsv[0].records[0].title).toBe('Some Book');
    const upper = await readSpreadsheetFile(new File([new Uint8Array(buf)], 'BOOKS.XLSX'));
    expect(upper[0].kind).toBe('wishlist');
  });

  it('rejects files over 15 MB, old .xls files and corrupt workbooks', async () => {
    const big = new File([new Uint8Array(15 * 1024 * 1024 + 1)], 'big.xlsx');
    await expect(readSpreadsheetFile(big)).rejects.toThrow(/15 MB/);
    await expect(readSpreadsheetFile(new File(['x'], 'old.xls'))).rejects.toThrow(/\.xls/);
    await expect(readSpreadsheetFile(new File(['not a zip'], 'bad.xlsx'))).rejects.toThrow(/Could not read/);
  });
});

describe('sheetToRows', () => {
  it('turns numbers, booleans, dates and blanks into strings', () => {
    expect(sheetToRows([[1, 2.5, true, null, undefined, 'x', new Date(Date.UTC(2026, 0, 5))]])).toEqual([
      ['1', '2.5', 'TRUE', '', '', 'x', '2026-01-05'],
    ]);
  });
});
