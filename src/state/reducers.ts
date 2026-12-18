// One pure reducer per user action: (state, env, args) -> { next, result }.
// `next === state` means "nothing changed" and nothing is written. Reducers throw plain Errors with
// messages that are safe to show to the user; they never mutate their inputs.

import type { OverlayDoc } from '../lib/db';
import type { CatalogRecord, FairPurchase, ImportResult, ImportSummary, LibraryDraft, UnlistedDraft } from '../types';
import { parseBackup, serializeBackup } from './backup';
import type { Env } from './env';
import { planImport, type ImportMode } from './importMerge';
import { emptyState, resolveRecord, withFair, type PersistedState } from './overlay';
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

export function addLibraryBook(s: PersistedState, env: Env, draft: LibraryDraft): Out<CatalogRecord> {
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
  return { next: withOverlay(s, { ...s.overlay, added: [...s.overlay.added, rec] }), result: rec };
}

export function updateLibraryBook(s: PersistedState, env: Env, id: string, patch: Partial<LibraryDraft>): Out<void> {
  const rec = requireOwned(env, s, id);
  const fields = cleanLibraryFields(patch ?? {});
  if (patch?.title !== undefined && !fields.title) throw new Error('The title cannot be empty.');
  if (fields.copyCount !== undefined) fields.copyCount = Math.max(1, fields.copyCount);
  const changed = (Object.keys(fields) as (keyof CatalogRecord)[]).some(
    (k) => JSON.stringify(fields[k]) !== JSON.stringify(rec[k]),
  );
  if (!changed) return { next: s, result: undefined };

  const at = s.overlay.added.findIndex((r) => r.id === id);
  if (at >= 0) {
    const added = s.overlay.added.slice();
    added[at] = { ...added[at], ...fields };
    return { next: withOverlay(s, { ...s.overlay, added }), result: undefined };
  }
  const overrides = { ...s.overlay.overrides, [id]: { ...s.overlay.overrides[id], ...fields } };
  return { next: withOverlay(s, { ...s.overlay, overrides }), result: undefined };
}

export function removeLibraryBook(s: PersistedState, env: Env, id: string): Out<void> {
  requireOwned(env, s, id);
  if (s.overlay.added.some((r) => r.id === id)) {
    const added = s.overlay.added.filter((r) => r.id !== id);
    return { next: withOverlay(s, { ...s.overlay, added }), result: undefined };
  }
  const { [id]: _dropped, ...overrides } = s.overlay.overrides;
  void _dropped;
  const removed = s.overlay.removed.includes(id) ? s.overlay.removed : [...s.overlay.removed, id];
  return { next: withOverlay(s, { ...s.overlay, overrides, removed }), result: undefined };
}

// ---------- bulk ----------

export function applyImport(s: PersistedState, env: Env, result: ImportResult, mode: ImportMode): Out<ImportSummary> {
  const plan = planImport(s, env, result, mode);
  return { next: plan.next, result: plan.summary };
}

export function resetToSeed(): Out<void> {
  return { next: emptyState(), result: undefined };
}

export function exportBackup(s: PersistedState, env: Env): string {
  return serializeBackup(s, env.now());
}

/** Replaces everything (purchases + overlay) with the backup, or throws and changes nothing. */
export function restoreBackup(env: Env, text: string): Out<ImportSummary> {
  const parsed = parseBackup(text);
  const warnings: string[] = [];
  const unknown = [...Object.keys(parsed.overlay.overrides), ...parsed.overlay.removed].filter(
    (id) => !env.seedById.has(id) && !parsed.overlay.added.some((r) => r.id === id),
  );
  if (unknown.length > 0) {
    warnings.push(`${unknown.length} edited or removed books are not in this version of the catalog and were ignored.`);
  }
  const next = withFair({ fair: [], overlay: parsed.overlay, additions: [] }, parsed.fair);
  return {
    next,
    result: {
      added: parsed.fair.length + parsed.overlay.added.length,
      updated: Object.keys(parsed.overlay.overrides).length + parsed.overlay.removed.length,
      skipped: 0,
      warnings,
    },
  };
}
