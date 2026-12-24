// One pure reducer per user action: (state, env, args) -> { next, result }.
// `next === state` means "nothing changed" and nothing is written. Reducers throw plain Errors with
// messages that are safe to show to the user; they never mutate their inputs.

import type { OverlayDoc } from '../lib/db';
import { addOp, diffBooks, sameBooks, toSheetBook } from '../lib/sync/books';
import { atRiskCount, queueOps, viewBooks } from '../lib/sync/engine';
import type { SheetBook } from '../lib/sync/types';
import type { CatalogRecord, FairPurchase, ImportResult, ImportSummary, LibraryDraft, UnlistedDraft } from '../types';
import { parseBackup, serializeBackup } from './backup';
import type { Env } from './env';
import { planImport, type ImportMode } from './importMerge';
import { effectiveRecords, emptyState, libraryOverlay, resolveRecord, withFair, type PersistedState } from './overlay';
import { cleanLibraryFields, cleanText, MAX_NOTE, MAX_TITLE } from './validate';

export interface Out<T> {
  next: PersistedState;
  result: T;
}

export type PurchasePatch = Partial<Pick<FairPurchase, 'title' | 'author' | 'publisher' | 'language' | 'stall' | 'price'>>;

// ---------- purchases ----------

export function markBought(
  s: PersistedState,
  env: Env,
  recordId: string,
  extra?: { stall?: string; price?: string },
): Out<FairPurchase> {
  if (typeof recordId !== 'string' || recordId === '') throw new Error('Pick a book to mark as bought.');
  // A derived 'fair:<id>' record IS a purchase already.
  const existing = recordId.startsWith('fair:')
    ? s.fair.find((p) => p.id === recordId.slice(5))
    : s.fair.find((p) => p.recordId === recordId);
  if (existing) return { next: s, result: existing };

  const rec = resolveRecord(env, s, recordId);
  if (!rec) throw new Error('That book is not in the catalog any more.');
  const purchase: FairPurchase = {
    id: env.newId(),
    recordId: rec.id,
    title: rec.title,
    author: rec.author,
    publisher: rec.publisher,
    language: String(rec.language ?? ''),
    stall: cleanText(extra?.stall, 100),
    price: cleanText(extra?.price, 40),
    boughtAt: env.now(),
    unlisted: false,
  };
  return { next: withFair(s, [purchase, ...s.fair]), result: purchase };
}

export function logUnlisted(s: PersistedState, env: Env, draft: UnlistedDraft): Out<FairPurchase> {
  const title = cleanText(draft?.title, MAX_TITLE);
  if (!title) throw new Error('Enter the book title first.');
  const purchase: FairPurchase = {
    id: env.newId(),
    recordId: null,
    title,
    author: cleanText(draft.author, MAX_NOTE),
    publisher: cleanText(draft.publisher),
    language: cleanText(draft.language, 40),
    stall: cleanText(draft.stall, 100),
    price: cleanText(draft.price, 40),
    boughtAt: env.now(),
    unlisted: true,
  };
  return { next: withFair(s, [purchase, ...s.fair]), result: purchase };
}

/** Removes a purchase (and with it the derived fair_addition record). Unknown ids are a no-op. */
export function undoPurchase(s: PersistedState, id: string): Out<void> {
  if (!s.fair.some((p) => p.id === id)) return { next: s, result: undefined };
  return { next: withFair(s, s.fair.filter((p) => p.id !== id)), result: undefined };
}

export function updatePurchase(s: PersistedState, id: string, patch: PurchasePatch): Out<void> {
  const old = s.fair.find((p) => p.id === id);
  if (!old) throw new Error('That purchase no longer exists.');
  const fields: PurchasePatch = {};
  if (patch.title !== undefined) {
    const title = cleanText(patch.title, MAX_TITLE);
    if (!title) throw new Error('The title cannot be empty.');
    fields.title = title;
  }
  if (patch.author !== undefined) fields.author = cleanText(patch.author, MAX_NOTE);
  if (patch.publisher !== undefined) fields.publisher = cleanText(patch.publisher);
  if (patch.language !== undefined) fields.language = cleanText(patch.language, 40);
  if (patch.stall !== undefined) fields.stall = cleanText(patch.stall, 100);
  if (patch.price !== undefined) fields.price = cleanText(patch.price, 40);
  const changed = (Object.keys(fields) as (keyof PurchasePatch)[]).some((k) => fields[k] !== old[k]);
  if (!changed) return { next: s, result: undefined };
  const updated: FairPurchase = { ...old, ...fields };
  return { next: withFair(s, s.fair.map((p) => (p.id === id ? updated : p))), result: undefined };
}

export function clearFair(s: PersistedState): Out<void> {
  if (s.fair.length === 0) return { next: s, result: undefined };
  return { next: withFair(s, []), result: undefined };
}

// ---------- library ----------

function withOverlay(s: PersistedState, overlay: OverlayDoc): PersistedState {
  return { ...s, overlay };
}

function requireOwned(env: Env, s: PersistedState, id: string): CatalogRecord {
  const rec = typeof id === 'string' ? resolveRecord(env, s, id) : undefined;
  if (!rec || rec.source !== 'owned') throw new Error('That book is not in your library.');
  return rec;
}

const CHANGED_MEANWHILE =
  'This book changed in the Google Sheet while you were editing, so your change was not saved. Close this, find the book and edit it again. If it was deleted in the sheet, you can put it back on the Backup tab.';

/**
 * A sync may land while the Edit or Delete sheet is open, and the id may then name another book: a
 * copy of its row. While synced, the change goes ahead only if the book is still as the user saw it.
 */
function requireAsSeen(s: PersistedState, now: CatalogRecord | undefined, seen?: CatalogRecord): void {
  if (s.sync && seen && now && !sameBooks([toSheetBook(now)], [toSheetBook(seen)])) throw new Error(CHANGED_MEANWHILE);
}

/**
 * Runs a library change. While a sync document exists `reduce` works on a copy of the state whose
 * overlay is the synced library, and what it changed there is queued for the sheet; the stored
 * overlay stays as it was.
 */
function onLibrary<T>(s: PersistedState, reduce: (s: PersistedState) => Out<T>): Out<T> {
  if (!s.sync) return reduce(s);
  const shadow: PersistedState = { ...s, sync: null, overlay: libraryOverlay(s) };
  const { next, result } = reduce(shadow);
  if (next === shadow) return { next: s, result };
  const owned = next.overlay.added.filter((r) => r.source === 'owned').map(toSheetBook);
  const ops = diffBooks(viewBooks(s.sync), owned);
  const sync = queueOps(s.sync, ops);
  return { next: sync === s.sync ? s : { ...s, sync }, result };
}

export function addLibraryBook(s: PersistedState, env: Env, draft: LibraryDraft): Out<CatalogRecord> {
  return onLibrary(s, (lib) => {
    const fields = cleanLibraryFields({ ...draft, copyCount: draft?.copyCount ?? 1 });
    if (!fields.title) throw new Error('Enter the book title first.');
    const rec: CatalogRecord = {
      id: `owned:user:${env.newId()}`,
      source: 'owned',
      title: fields.title,
      author: fields.author ?? '',
      illustrator: fields.illustrator ?? '',
      publisher: fields.publisher ?? '',
      language: fields.language ?? '',
      bookFormat: '',
      genre: '',
      ageGroups: fields.ageGroups ?? [],
      copyCount: Math.max(1, fields.copyCount ?? 1),
      note: fields.note ?? '',
      origin: 'user',
      dupCount: 1,
      srNos: [],
      ownedMatches: [],
    };
    return { next: withOverlay(lib, { ...lib.overlay, added: [...lib.overlay.added, rec] }), result: rec };
  });
}

/** `seen` is the book as the user saw it when the edit began. */
export function updateLibraryBook(
  s: PersistedState,
  env: Env,
  id: string,
  patch: Partial<LibraryDraft>,
  seen?: CatalogRecord,
): Out<void> {
  const update = (lib: PersistedState): Out<void> => {
    // a sync can remove the book while its Edit sheet is open: say that the change was not saved
    const now = resolveRecord(env, lib, id);
    if (s.sync && seen && !now) throw new Error(CHANGED_MEANWHILE);
    requireAsSeen(s, now, seen);
    const rec = requireOwned(env, lib, id);
    const fields = cleanLibraryFields(patch ?? {});
    if (patch?.title !== undefined && !fields.title) throw new Error('The title cannot be empty.');
    if (fields.copyCount !== undefined) fields.copyCount = Math.max(1, fields.copyCount);
    const changed = (Object.keys(fields) as (keyof CatalogRecord)[]).some(
      (k) => JSON.stringify(fields[k]) !== JSON.stringify(rec[k]),
    );
    if (!changed) return { next: lib, result: undefined };

    const at = lib.overlay.added.findIndex((r) => r.id === id);
    if (at >= 0) {
      const added = lib.overlay.added.slice();
      added[at] = { ...added[at], ...fields };
      return { next: withOverlay(lib, { ...lib.overlay, added }), result: undefined };
    }
    const overrides = { ...lib.overlay.overrides, [id]: { ...lib.overlay.overrides[id], ...fields } };
    return { next: withOverlay(lib, { ...lib.overlay, overrides }), result: undefined };
  };
  return onLibrary(s, update);
}

/** `seen` is the book as the user saw it when the delete was confirmed. */
export function removeLibraryBook(s: PersistedState, env: Env, id: string, seen?: CatalogRecord): Out<void> {
  const remove = (lib: PersistedState): Out<void> => {
    requireAsSeen(s, requireOwned(env, lib, id), seen);
    if (lib.overlay.added.some((r) => r.id === id)) {
      const added = lib.overlay.added.filter((r) => r.id !== id);
      return { next: withOverlay(lib, { ...lib.overlay, added }), result: undefined };
    }
    const { [id]: _dropped, ...overrides } = lib.overlay.overrides;
    void _dropped;
    const removed = lib.overlay.removed.includes(id) ? lib.overlay.removed : [...lib.overlay.removed, id];
    return { next: withOverlay(lib, { ...lib.overlay, overrides, removed }), result: undefined };
  };
  return onLibrary(s, remove);
}

/** What an override may hold: the same list backup.ts accepts, or a backup could not be restored. */
const EDITABLE = ['title', 'author', 'illustrator', 'publisher', 'language', 'genre', 'note', 'bookFormat', 'ageGroups', 'copyCount'] as const;

/** Undo of a delete: brings the same book back under the same id. */
export function restoreLibraryBook(s: PersistedState, env: Env, book: CatalogRecord): Out<CatalogRecord> {
  return onLibrary(s, (lib) => {
    const present = resolveRecord(env, lib, book.id);
    if (present) return { next: lib, result: present };
    if (book.source !== 'owned') throw new Error('That book is not in your library.');
    const { overlay } = lib;
    const seeded = env.seedById.get(book.id);
    if (!seeded || overlay.replaced.owned) {
      return { next: withOverlay(lib, { ...overlay, added: [...overlay.added, book] }), result: book };
    }
    // a book that came with the app is un-hidden, with the user's edits put over it again
    const edited = EDITABLE.filter((k) => JSON.stringify(book[k]) !== JSON.stringify(seeded[k]));
    const patch = Object.fromEntries(edited.map((k) => [k, book[k]])) as Partial<CatalogRecord>;
    const overrides = edited.length ? { ...overlay.overrides, [book.id]: patch } : overlay.overrides;
    const removed = overlay.removed.filter((id) => id !== book.id);
    return { next: withOverlay(lib, { ...overlay, overrides, removed }), result: book };
  });
}

// ---------- bulk ----------

export function applyImport(s: PersistedState, env: Env, result: ImportResult, mode: ImportMode): Out<ImportSummary> {
  const run = (state: PersistedState, rows: ImportResult): Out<ImportSummary> => {
    const plan = planImport(state, env, rows, mode);
    return { next: plan.next, result: plan.summary };
  };
  if (!s.sync || result?.kind !== 'library') return run(s, result);
  if (mode === 'replace') throw new Error('Replace is off while the library is synced with the Google Sheet.');
  // Ids in a file are row numbers: reusing one would revive a deleted sheet row and lose the new book.
  const records = Array.isArray(result.records) ? result.records.map((r) => ({ ...r, id: '' })) : [];
  return onLibrary(s, (lib) => run(lib, { ...result, records }));
}

/** Wipes this phone, the sync connection included. The sheet is not touched. */
export function resetToSeed(s: PersistedState): Out<void> {
  if (s.config && s.sync && atRiskCount(s.sync) > 0) {
    throw new Error('Some changes are not in the Google Sheet yet. Sync first, or disconnect.');
  }
  return { next: emptyState(), result: undefined };
}

/** The library as it is now, synced or not. The sync document and passphrase are never included. */
export function exportBackup(s: PersistedState, env: Env): string {
  return serializeBackup({ fair: s.fair, overlay: libraryOverlay(s) }, env.now());
}

/** What makes two books with different ids the same one. */
function nameOf(b: SheetBook): string {
  return JSON.stringify([b.title, b.author, b.illustrator, b.publisher, b.language].map((v) => v.toLowerCase()));
}

/**
 * The owned books of a backup that the synced library `here` lacks, those that came with the app
 * included. A book here under an id the backup does not know stands for one of the same name: ids can
 * change in the sheet, and adding by id alone would then double the library. `renamed` counts those.
 */
function missingFrom(env: Env, backup: OverlayDoc, here: readonly SheetBook[]) {
  const backed = effectiveRecords(env.seed, backup, []).filter((r) => r.source === 'owned').map(toSheetBook);
  const backedIds = new Set(backed.map((b) => b.id));
  const hereIds = new Set(here.map((b) => b.id));
  const spare = new Map<string, number>();
  for (const b of here) if (!backedIds.has(b.id)) spare.set(nameOf(b), (spare.get(nameOf(b)) ?? 0) + 1);
  let renamed = 0;
  const missing = backed.filter((b) => {
    if (hereIds.has(b.id)) return false;
    const left = spare.get(nameOf(b)) ?? 0;
    if (!left) return true;
    spare.set(nameOf(b), left - 1);
    renamed++;
    return false;
  });
  return { missing, renamed };
}

/**
 * Replaces everything (purchases + overlay) with the backup, or throws and changes nothing. While a
 * sync document exists the library belongs to the sheet: the backup only adds back books that are
 * missing from it, and changes or removes none.
 */
export function restoreBackup(s: PersistedState, env: Env, text: string): Out<ImportSummary> {
  const parsed = parseBackup(text);
  const warnings: string[] = [];
  const unknown = [...Object.keys(parsed.overlay.overrides), ...parsed.overlay.removed].filter(
    (id) => !env.seedById.has(id) && !parsed.overlay.added.some((r) => r.id === id),
  );
  if (unknown.length > 0) {
    warnings.push(`${unknown.length} edited or removed books are not in this version of the catalog and were ignored.`);
  }
  let { sync } = s;
  let books = parsed.overlay.added.length;
  let edits = [...Object.keys(parsed.overlay.overrides), ...parsed.overlay.removed];
  if (sync) {
    const { missing, renamed } = missingFrom(env, parsed.overlay, viewBooks(sync));
    // A book whose delete is not confirmed comes back as it was deleted, not as the backup has it: the
    // delete may never be made, and the backup's older values would then be written over the sheet's.
    const asDeleted = new Map<string, SheetBook>();
    for (const o of [...(sync.inflight?.ops ?? []), ...sync.outbox]) {
      if (o.op === 'del') asDeleted.set(o.id, { id: o.id, ...o.was, ...o.to });
    }
    sync = queueOps(sync, missing.map((b) => addOp(asDeleted.get(b.id) ?? b)));
    books = missing.length;
    edits = edits.filter((id) => !id.startsWith('owned:'));
    if (renamed > 0) {
      warnings.push(
        renamed === 1
          ? '1 book is already in your library under a different ID, so it was not added again.'
          : `${renamed} books are already in your library under a different ID, so they were not added again.`,
      );
    }
  }
  const next = withFair({ fair: [], overlay: parsed.overlay, additions: [], sync, config: s.config }, parsed.fair);
  return { next, result: { added: parsed.fair.length + books, updated: edits.length, skipped: 0, warnings } };
}
