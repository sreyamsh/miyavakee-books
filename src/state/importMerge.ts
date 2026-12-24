// applyImport(result, mode) as a pure function: (state, import) -> (next state, summary).
//   library / wishlist + 'merge'   adds records whose normalized (title, author) is not there yet,
//                                  fills missing fields / raises copy counts on matching ones
//   library / wishlist + 'replace' hides the whole seed source and stores the imported rows as 'added'
//   fair                           always merges purchases by id (a fair log is never wiped by an import)

import { normalizeText } from '../lib/normalize';
import type { OverlayDoc } from '../lib/db';
import type { CatalogRecord, FairPurchase, ImportResult, ImportSummary, Source } from '../types';
import { isCatalogId } from './backup';
import type { Env } from './env';
import { effectiveRecords, libraryOverlay, withFair, type PersistedState } from './overlay';
import { authorsCompatible, cleanText, coerceImportedPurchase, coerceImportedRecord } from './validate';

export type ImportMode = 'merge' | 'replace';

export interface ImportPlan {
  next: PersistedState;
  summary: ImportSummary;
}

type CatalogSource = 'owned' | 'wishlist';

export function planImport(state: PersistedState, env: Env, result: ImportResult, mode: ImportMode): ImportPlan {
  if (mode !== 'merge' && mode !== 'replace') throw new Error('Import mode must be "merge" or "replace".');
  if (!result || typeof result !== 'object') throw new Error('There is nothing to import.');
  const warnings = Array.isArray(result.warnings) ? result.warnings.filter((w) => typeof w === 'string') : [];
  const skipped = typeof result.skipped === 'number' && result.skipped > 0 ? Math.floor(result.skipped) : 0;
  const base = { warnings: [...warnings], skipped };

  switch (result.kind) {
    case 'fair':
      return importFair(state, env, result, mode, base);
    case 'library':
      return importCatalog(state, env, result, mode, 'owned', base);
    case 'wishlist':
      return importCatalog(state, env, result, mode, 'wishlist', base);
    default:
      throw new Error('This file is not a library, wishlist or fair-haul list.');
  }
}

interface Base {
  warnings: string[];
  skipped: number;
}

// ---------- fair ----------

function samePurchase(a: FairPurchase, b: FairPurchase): boolean {
  return (
    a.recordId === b.recordId &&
    a.title === b.title &&
    a.author === b.author &&
    a.publisher === b.publisher &&
    a.language === b.language &&
    a.stall === b.stall &&
    a.price === b.price &&
    a.boughtAt === b.boughtAt &&
    a.unlisted === b.unlisted
  );
}

/**
 * An unlisted purchase has no record id to match on, and a CSV row gets a hash id that differs from
 * the app's own id. Same title + author + the same second is the same pickup.
 */
function unlistedKey(p: FairPurchase): string {
  return `${p.title.trim().toLowerCase()}\u0001${p.author.trim().toLowerCase()}\u0001${Math.floor(p.boughtAt / 1000)}`;
}

function importFair(state: PersistedState, env: Env, result: ImportResult, mode: ImportMode, base: Base): ImportPlan {
  const rows = Array.isArray(result.purchases) ? result.purchases : [];
  const byId = new Map(state.fair.map((p) => [p.id, p]));
  const linked = new Set<string>();
  const unlisted = new Set<string>();
  for (const p of state.fair) {
    if (p.recordId) linked.add(p.recordId);
    else unlisted.add(unlistedKey(p));
  }
  let { skipped } = base;
  let added = 0;
  let updated = 0;
  const warnings = [...base.warnings];
  if (mode === 'replace') warnings.push('Fair purchases are always merged by id, never replaced.');

  for (const raw of rows) {
    const p = coerceImportedPurchase(raw, env.newId, env.now());
    if (!p) {
      skipped++;
      continue;
    }
    const existing = byId.get(p.id);
    if (existing) {
      if (samePurchase(existing, p)) skipped++;
      else {
        byId.set(p.id, p);
        updated++;
      }
      continue;
    }
    if (p.recordId && linked.has(p.recordId)) {
      skipped++; // that book is already in the bag
      continue;
    }
    if (!p.recordId && unlisted.has(unlistedKey(p))) {
      skipped++; // an unlisted pickup that is already in the bag (re-importing your own export)
      continue;
    }
    byId.set(p.id, p);
    if (p.recordId) linked.add(p.recordId);
    else unlisted.add(unlistedKey(p));
    added++;
  }
  const changed = added + updated > 0;
  return { next: changed ? withFair(state, [...byId.values()]) : state, summary: { added, updated, skipped, warnings } };
}

// ---------- library / wishlist ----------

function assignId(rawId: unknown, source: CatalogSource, taken: Set<string>, newId: () => string): string {
  let id: string;
  if (isCatalogId(rawId) && rawId.startsWith(`${source}:`) && !taken.has(rawId)) id = rawId;
  else id = source === 'owned' ? `owned:user:${newId()}` : `wishlist:import:${newId()}`;
  taken.add(id);
  return id;
}

type OwnedTitleIndex = Map<string, string[]>;

function ownedTitleIndex(records: CatalogRecord[]): OwnedTitleIndex {
  const map: OwnedTitleIndex = new Map();
  for (const r of records) {
    if (r.source !== 'owned') continue;
    const key = normalizeText(r.title);
    if (!key) continue;
    const list = map.get(key);
    if (list) list.push(r.id);
    else map.set(key, [r.id]);
  }
  return map;
}

/** Build-time overlap info is not available for imported wishlist rows: derive the exact part. */
function withExactOwnedMatches(rec: CatalogRecord, owned: OwnedTitleIndex): CatalogRecord {
  const ids = owned.get(normalizeText(rec.title)) ?? [];
  return { ...rec, ownedMatches: ids.slice(0, 3).map((id) => ({ id, kind: 'exact' as const, score: 1 })) };
}

function importCatalog(
  state: PersistedState,
  env: Env,
  result: ImportResult,
  mode: ImportMode,
  source: CatalogSource,
  base: Base,
): ImportPlan {
  const rows = Array.isArray(result.records) ? result.records : [];
  const current = effectiveRecords(env.seed, libraryOverlay(state), []);
  const owned = source === 'wishlist' ? ownedTitleIndex(current) : null;
  const finish = (rec: CatalogRecord) => (owned ? withExactOwnedMatches(rec, owned) : rec);
  const warnings = [...base.warnings];
  let skipped = base.skipped;

  if (mode === 'replace') {
    const taken = new Set<string>();
    for (const r of env.seed.records) if (r.source !== source) taken.add(r.id);
    for (const r of state.overlay.added) if (r.source !== source) taken.add(r.id);
    const imported: CatalogRecord[] = [];
    for (const raw of rows) {
      const clean = coerceImportedRecord(raw, source, 'tmp', 'import');
      if (!clean) {
        skipped++;
        continue;
      }
      imported.push(finish({ ...clean, id: assignId((raw as CatalogRecord).id, source, taken, env.newId) }));
    }
    if (imported.length === 0) {
      throw new Error('Nothing was replaced: the file has no books with a title.');
    }
    const userAdded = state.overlay.added.filter((r) => r.source === source && r.origin === 'user').length;
    if (userAdded > 0) {
      warnings.push(`${userAdded} ${userAdded === 1 ? 'book' : 'books'} you added in the app ${userAdded === 1 ? 'was' : 'were'} replaced.`);
    }
    const overlay: OverlayDoc = {
      added: [...state.overlay.added.filter((r) => r.source !== source), ...imported],
      overrides: Object.fromEntries(
        Object.entries(state.overlay.overrides).filter(([id]) => env.seedById.get(id)?.source !== source),
      ),
      removed: state.overlay.removed.filter((id) => env.seedById.get(id)?.source !== source),
      replaced: { ...state.overlay.replaced, [source]: true },
    };
    return { next: { ...state, overlay }, summary: { added: imported.length, updated: 0, skipped, warnings } };
  }

  // ----- merge -----
  const taken = new Set<string>(env.seedById.keys());
  for (const r of state.overlay.added) taken.add(r.id);
  const byTitle = new Map<string, CatalogRecord[]>();
  for (const r of current) {
    if (r.source !== source) continue;
    const key = normalizeText(r.title);
    if (!key) continue;
    const list = byTitle.get(key);
    if (list) list.push(r);
    else byTitle.set(key, [r]);
  }

  const workAdded = [...state.overlay.added];
  const workOverrides = { ...state.overlay.overrides };
  let addedChanged = false;
  let overridesChanged = false;
  let added = 0;
  let updated = 0;

  for (const raw of rows) {
    const clean = coerceImportedRecord(raw, source, 'tmp', 'import');
    const key = clean ? normalizeText(clean.title) : '';
    if (!clean || !key) {
      skipped++;
      continue;
    }
    const author = normalizeText(clean.author);
    const candidates = byTitle.get(key);
    const match = candidates?.find((c) => authorsCompatible(normalizeText(c.author), author));

    if (!match) {
      const rec = finish({ ...clean, id: assignId((raw as CatalogRecord).id, source, taken, env.newId) });
      workAdded.push(rec);
      addedChanged = true;
      added++;
      const list = byTitle.get(key);
      if (list) list.push(rec);
      else byTitle.set(key, [rec]);
      continue;
    }

    const patch = fillPatch(match, clean, source);
    if (Object.keys(patch).length === 0) {
      skipped++;
      continue;
    }
    const at = workAdded.findIndex((r) => r.id === match.id);
    if (at >= 0) {
      workAdded[at] = { ...workAdded[at], ...patch };
      addedChanged = true;
    } else {
      workOverrides[match.id] = { ...workOverrides[match.id], ...patch };
      overridesChanged = true;
    }
    candidates![candidates!.indexOf(match)] = { ...match, ...patch };
    updated++;
  }

  if (!addedChanged && !overridesChanged) {
    return { next: state, summary: { added, updated, skipped, warnings } };
  }
  const overlay: OverlayDoc = {
    ...state.overlay,
    added: addedChanged ? workAdded : state.overlay.added,
    overrides: overridesChanged ? workOverrides : state.overlay.overrides,
  };
  return { next: { ...state, overlay }, summary: { added, updated, skipped, warnings } };
}

/** What the incoming row can add to an existing record: blank fields and a higher copy count. */
function fillPatch(existing: CatalogRecord, incoming: CatalogRecord, source: Source): Partial<CatalogRecord> {
  const patch: Partial<CatalogRecord> = {};
  for (const f of ['author', 'illustrator', 'publisher', 'language', 'genre', 'note'] as const) {
    if (!cleanText(existing[f]) && incoming[f]) patch[f] = incoming[f];
  }
  if (source === 'owned') {
    if (existing.ageGroups.length === 0 && incoming.ageGroups.length > 0) patch.ageGroups = incoming.ageGroups;
    if (incoming.copyCount > existing.copyCount) patch.copyCount = incoming.copyCount;
  } else if (!existing.bookFormat && incoming.bookFormat) {
    patch.bookFormat = incoming.bookFormat;
  }
  return patch;
}
