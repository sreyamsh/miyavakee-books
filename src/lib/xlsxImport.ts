// Read a .csv or .xlsx file chosen by the user into ImportResult[] (one per sheet).
// read-excel-file is loaded lazily so it never weighs on the first paint.

import type { ImportResult } from '../types';
import { importFromRows, parseImportCsv } from './csvImport';
import { cleanDisplay, normalizeText, PUBLISHER_CANON } from './normalize';

export const MAX_IMPORT_BYTES = 15 * 1024 * 1024;

/** Tabs people leave lying around: 'Sheet3', 'Sheet4', 'Base' (template). A tab with such a name is kept when it holds books the other tabs do not. */
const SCRATCH_SHEET = /^(sheet\s*\d+|base|template)$/i;
/** a scratch-named tab is skipped when at least this share of its titles is already in the other tabs (a copied subset) */
const DUPLICATE_SHARE = 0.8;

type Cell = string | number | boolean | Date | null | undefined;

function cellToString(v: Cell): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return '';
    const iso = v.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 19);
  }
  return String(v);
}

/** xlsx cells (numbers, dates, booleans, null) -> the string grid the importers expect. */
export function sheetToRows(data: Cell[][]): string[][] {
  return data.map((row) => row.map(cellToString));
}

function warningResult(sheetName: string | undefined, message: string): ImportResult {
  const r: ImportResult = { kind: 'library', records: [], purchases: [], skipped: 0, warnings: [message] };
  if (sheetName !== undefined) r.sheetName = sheetName;
  return r;
}

function readText(file: Blob): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result ?? ''));
    fr.onerror = () => reject(fr.error ?? new Error('Could not read the file'));
    fr.readAsText(file);
  });
}

async function looksLikeXlsx(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  return head[0] === 0x50 && head[1] === 0x4b; // 'PK' zip header
}

/** Same publisher spelled differently on different tabs -> one display name. */
function unifyPublishers(results: ImportResult[]): void {
  const counts = new Map<string, Map<string, number>>();
  for (const res of results) {
    if (res.kind !== 'library') continue;
    for (const r of res.records) {
      if (!r.publisher) continue;
      const k = r.publisher.toLowerCase();
      const m = counts.get(k) ?? new Map<string, number>();
      m.set(r.publisher, (m.get(r.publisher) ?? 0) + 1);
      counts.set(k, m);
    }
  }
  const pick = new Map<string, string>();
  for (const [k, variants] of counts) {
    if (variants.size < 2) continue;
    const all = [...variants.entries()];
    const cased = all.filter(([v]) => /\p{Lu}/u.test(v)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    pick.set(k, PUBLISHER_CANON[k] ?? cleanDisplay(cased.length > 0 ? cased[0][0] : all.map(([v]) => v).sort()[0]));
  }
  if (pick.size === 0) return;
  for (const res of results) {
    if (res.kind !== 'library') continue;
    for (const r of res.records) {
      const p = r.publisher ? pick.get(r.publisher.toLowerCase()) : undefined;
      if (p) r.publisher = p;
    }
  }
}

/**
 * Read a spreadsheet the user picked. .csv gives one result; .xlsx gives one result per
 * recognizable sheet (sheetName set). Sheets that are skipped (unrecognized columns, or
 * scratch tabs like 'Sheet4' / 'Base' next to real ones) come back as an empty 'library' result
 * whose warnings say why, so nothing is dropped silently.
 * Throws an Error with a user-readable message for files over 15 MB or unreadable files.
 */
export async function readSpreadsheetFile(file: File): Promise<ImportResult[]> {
  if (!file) throw new Error('No file selected');
  const name = file.name ?? '';
  if (file.size > MAX_IMPORT_BYTES) {
    throw new Error(`"${name || 'File'}" is ${(file.size / 1048576).toFixed(1)} MB; the limit is 15 MB`);
  }
  const lower = name.toLowerCase();
  if (lower.endsWith('.xls')) throw new Error('Old .xls files are not supported. Save the sheet as .xlsx or .csv and try again');

  let isXlsx = lower.endsWith('.xlsx') || lower.endsWith('.xlsm');
  if (!isXlsx && !lower.endsWith('.csv') && !lower.endsWith('.txt')) isXlsx = await looksLikeXlsx(file);

  if (!isXlsx) {
    const text = await readText(file);
    const res = parseImportCsv(text);
    if (res) return [res];
    return [
      warningResult(
        undefined,
        'Could not recognise this file. Expected a library sheet (Name, Language, ...), a wishlist sheet (Sr No, title, book_format, ...) or a Fair Haul export.',
      ),
    ];
  }

  let sheets: Array<{ sheet: string; data: Cell[][] }>;
  try {
    const mod = await import('read-excel-file/universal-single-thread');
    sheets = (await mod.default(file)) as unknown as Array<{ sheet: string; data: Cell[][] }>;
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new Error(`Could not read "${name || 'the file'}" as an .xlsx workbook (${why})`);
  }
  if (sheets.length === 0) return [warningResult(undefined, 'The workbook has no sheets')];

  const parsed = sheets.map((s) => ({ name: s.sheet, res: importFromRows(sheetToRows(s.data), s.sheet) }));
  const hasRealSheet = parsed.some((p) => p.res && !SCRATCH_SHEET.test(p.name.trim()));
  const known = new Set<string>();
  for (const p of parsed) {
    if (p.res && p.res.kind === 'library' && !SCRATCH_SHEET.test(p.name.trim())) for (const r of p.res.records) known.add(normalizeText(r.title));
  }
  const copiesOfOthers = (res: ImportResult): boolean =>
    res.records.length === 0 || res.records.filter((r) => known.has(normalizeText(r.title))).length / res.records.length >= DUPLICATE_SHARE;
  const out: ImportResult[] = [];
  for (const p of parsed) {
    if (!p.res) {
      out.push(warningResult(p.name, `Sheet "${p.name}" skipped: its columns are not a library, wishlist or fair-haul sheet`));
    } else if (hasRealSheet && SCRATCH_SHEET.test(p.name.trim()) && (p.res.kind !== 'library' || copiesOfOthers(p.res))) {
      out.push(warningResult(p.name, `Sheet "${p.name}" skipped: it looks like a scratch or template tab next to the real sheets`));
    } else {
      if (p.res.records.length === 0 && p.res.purchases.length === 0) p.res.warnings.push(`Sheet "${p.name}" has no book rows`);
      out.push(p.res);
    }
  }
  unifyPublishers(out);
  return out;
}
