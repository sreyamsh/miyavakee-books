// Pure helpers behind the Import card: what a sheet contains, how the chosen sheets are grouped,
// and running the import. A library workbook has several tabs of the same kind (Telugu, English,
// new); they are combined into ONE import per kind, because 'replace' run once per tab would
// erase the tab imported just before it.

import type { ImportKind, ImportResult, ImportSummary } from '../../types';
import type { ImportMode } from '../../state';

export const KIND_LABEL: Record<ImportKind, string> = {
  library: 'Library list',
  wishlist: 'Wishlist',
  fair: 'Fair haul',
};

/** What the kind is called in a sentence ('your library list'). */
export const KIND_NOUN: Record<ImportKind, string> = {
  library: 'library list',
  wishlist: 'wishlist',
  fair: 'fair haul',
};

/** Number of rows the sheet would bring in (books, or purchases for a fair haul). */
export function rowCount(r: ImportResult): number {
  return r.kind === 'fair' ? r.purchases.length : r.records.length;
}

/** A sheet with nothing in it (scratch tab, unknown columns) cannot be imported. */
export function isImportable(r: ImportResult): boolean {
  return rowCount(r) > 0;
}

export function sheetLabel(r: ImportResult, fileName: string): string {
  return r.sheetName?.trim() ? `Sheet "${r.sheetName.trim()}"` : fileName;
}

/** 'Library list · 263 books · 1 row skipped' */
export function describeResult(r: ImportResult): string {
  const n = rowCount(r);
  const unit = r.kind === 'fair' ? (n === 1 ? 'purchase' : 'purchases') : n === 1 ? 'book' : 'books';
  const parts = [KIND_LABEL[r.kind], `${n.toLocaleString('en-US')} ${unit}`];
  if (r.skipped > 0) parts.push(`${r.skipped.toLocaleString('en-US')} ${r.skipped === 1 ? 'row' : 'rows'} skipped`);
  return parts.join(' · ');
}

/** The kinds a 'replace' would overwrite (a fair haul is never replaced, only merged). */
export function replaceKinds(results: ImportResult[]): Array<'library' | 'wishlist'> {
  const kinds = new Set<'library' | 'wishlist'>();
  for (const r of results) if (r.kind !== 'fair') kinds.add(r.kind);
  return [...kinds];
}

/** One result per kind: rows of the same kind joined, row-level warnings left out (already shown). */
export function combineByKind(results: ImportResult[]): ImportResult[] {
  const byKind = new Map<ImportKind, ImportResult>();
  for (const r of results) {
    const cur = byKind.get(r.kind);
    if (!cur) {
      byKind.set(r.kind, { kind: r.kind, records: [...r.records], purchases: [...r.purchases], skipped: r.skipped, warnings: [] });
    } else {
      cur.records.push(...r.records);
      cur.purchases.push(...r.purchases);
      cur.skipped += r.skipped;
    }
  }
  return [...byKind.values()];
}

export interface ImportRun {
  summary: ImportSummary;
  /** set when a step failed; the steps before it are already applied */
  failure: string | null;
}

/** Applies the chosen sheets, one import per kind, and adds the counts together. */
export async function runImport(
  results: ImportResult[],
  mode: ImportMode,
  apply: (result: ImportResult, mode: ImportMode) => Promise<ImportSummary>,
): Promise<ImportRun> {
  const total: ImportSummary = { added: 0, updated: 0, skipped: 0, warnings: [] };
  for (const group of combineByKind(results)) {
    try {
      const s = await apply(group, mode);
      total.added += s.added;
      total.updated += s.updated;
      total.skipped += s.skipped;
      for (const w of s.warnings) if (!total.warnings.includes(w)) total.warnings.push(w);
    } catch (e) {
      return { summary: total, failure: e instanceof Error ? e.message : 'The import did not work.' };
    }
  }
  return { summary: total, failure: null };
}
