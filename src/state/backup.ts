// Full JSON snapshot of everything the user changed (purchases + overlay), and its strict reader.
// parseBackup either returns a fully validated snapshot or throws BackupError: nothing is ever
// applied partially.

import { emptyOverlay, type OverlayDoc } from '../lib/db';
import type { CatalogRecord, FairPurchase } from '../types';
import { AGE_CODES, BOOK_FORMATS } from './validate';
import { sortFair, type PersistedState } from './overlay';

export const BACKUP_SCHEMA = 'book-fair-companion-backup';
export const BACKUP_VERSION = 1;
const MAX_BACKUP_CHARS = 40_000_000;
const MAX_ITEMS = 50_000;

export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupError';
  }
}

export interface BackupPayload {
  schema: typeof BACKUP_SCHEMA;
  version: number;
  exportedAt: string;
  fair: FairPurchase[];
  overlay: OverlayDoc;
}

export function serializeBackup(state: Pick<PersistedState, 'fair' | 'overlay'>, now: number): string {
  const payload: BackupPayload = {
    schema: BACKUP_SCHEMA,
    version: BACKUP_VERSION,
    exportedAt: new Date(now).toISOString(),
    fair: state.fair,
    overlay: state.overlay,
  };
  return JSON.stringify(payload);
}

// ---------- strict readers ----------

type Obj = Record<string, unknown>;

function fail(path: string, expected: string): never {
  throw new BackupError(`Invalid backup: ${path} ${expected}.`);
}

function obj(v: unknown, path: string): Obj {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail(path, 'must be an object');
  return v as Obj;
}

function arr(v: unknown, path: string): unknown[] {
  if (!Array.isArray(v)) fail(path, 'must be a list');
  if (v.length > MAX_ITEMS) fail(path, `has too many entries (max ${MAX_ITEMS})`);
  return v;
}

function text(o: Obj, key: string, path: string, opts: { required?: boolean; max?: number } = {}): string {
  const v = o[key];
  if (typeof v !== 'string') fail(`${path}.${key}`, 'must be text');
  if (v.length > (opts.max ?? 2000)) fail(`${path}.${key}`, 'is too long');
  if (opts.required && v.trim() === '') fail(`${path}.${key}`, 'must not be empty');
  return v;
}

function count(v: unknown, path: string, min: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > 1_000_000) {
    fail(path, `must be a whole number (at least ${min})`);
  }
  return v;
}

export function readPurchase(raw: unknown, path: string): FairPurchase {
  const o = obj(raw, path);
  const recordId = o.recordId;
  if (recordId !== null && typeof recordId !== 'string') fail(`${path}.recordId`, 'must be text or null');
  if (typeof o.unlisted !== 'boolean') fail(`${path}.unlisted`, 'must be true or false');
  if (o.unlisted !== (recordId === null)) fail(`${path}.unlisted`, 'does not match recordId');
  if (typeof o.boughtAt !== 'number' || !Number.isFinite(o.boughtAt) || o.boughtAt <= 0) {
    fail(`${path}.boughtAt`, 'must be a timestamp');
  }
  return {
    id: text(o, 'id', path, { required: true, max: 80 }),
    recordId: recordId as string | null,
    title: text(o, 'title', path, { required: true, max: 400 }),
    author: text(o, 'author', path),
    publisher: text(o, 'publisher', path),
    language: text(o, 'language', path),
    stall: text(o, 'stall', path),
    price: text(o, 'price', path),
    boughtAt: o.boughtAt,
    unlisted: o.unlisted,
  };
}

const ID_PATTERN = /^(owned|wishlist):[^\r\n]{1,200}$/;

/** true for ids a library/wishlist record may carry (also what a backup accepts) */
export function isCatalogId(id: unknown): id is string {
  return typeof id === 'string' && ID_PATTERN.test(id);
}

export function readRecord(raw: unknown, path: string): CatalogRecord {
  const o = obj(raw, path);
  const id = text(o, 'id', path, { required: true, max: 200 });
  if (!ID_PATTERN.test(id)) fail(`${path}.id`, 'is not a library or wishlist id');
  const source = o.source;
  if (source !== 'owned' && source !== 'wishlist') fail(`${path}.source`, 'must be "owned" or "wishlist"');
  if (!id.startsWith(`${source}:`)) fail(`${path}.id`, 'does not match its source');
  const bookFormat = o.bookFormat;
  if (bookFormat !== '' && !(BOOK_FORMATS as readonly unknown[]).includes(bookFormat)) {
    fail(`${path}.bookFormat`, 'is not a known format');
  }
  const ages = arr(o.ageGroups, `${path}.ageGroups`);
  for (const a of ages) if (!(AGE_CODES as readonly unknown[]).includes(a)) fail(`${path}.ageGroups`, 'has an unknown age code');
  const srNos = arr(o.srNos, `${path}.srNos`);
  for (const n of srNos) if (typeof n !== 'number' || !Number.isFinite(n)) fail(`${path}.srNos`, 'must be numbers');
  const matches = arr(o.ownedMatches, `${path}.ownedMatches`).map((m, i) => {
    const mo = obj(m, `${path}.ownedMatches[${i}]`);
    const kind: 'exact' | 'close' =
      mo.kind === 'exact' ? 'exact' : mo.kind === 'close' ? 'close' : fail(`${path}.ownedMatches[${i}].kind`, 'must be "exact" or "close"');
    if (typeof mo.score !== 'number' || !Number.isFinite(mo.score)) fail(`${path}.ownedMatches[${i}].score`, 'must be a number');
    return { id: text(mo, 'id', `${path}.ownedMatches[${i}]`, { required: true, max: 200 }), kind, score: mo.score };
  });
  return {
    id,
    source,
    title: text(o, 'title', path, { required: true, max: 400 }),
    author: text(o, 'author', path),
    illustrator: text(o, 'illustrator', path),
    publisher: text(o, 'publisher', path),
    language: text(o, 'language', path),
    bookFormat: bookFormat as CatalogRecord['bookFormat'],
    genre: text(o, 'genre', path),
    ageGroups: ages as CatalogRecord['ageGroups'],
    copyCount: count(o.copyCount, `${path}.copyCount`, 0),
    note: text(o, 'note', path),
    origin: text(o, 'origin', path),
    dupCount: count(o.dupCount, `${path}.dupCount`, 1),
    srNos: srNos as number[],
    ownedMatches: matches,
  };
}

/** Fields an edit may change on a seed record. Anything else in an override is rejected. */
const OVERRIDE_FIELDS = ['title', 'author', 'illustrator', 'publisher', 'language', 'genre', 'note', 'bookFormat', 'ageGroups', 'copyCount'] as const;

function readOverride(raw: unknown, path: string): Partial<CatalogRecord> {
  const o = obj(raw, path);
  const out: Partial<CatalogRecord> = {};
  for (const key of Object.keys(o)) {
    if (!(OVERRIDE_FIELDS as readonly string[]).includes(key)) fail(`${path}.${key}`, 'is not an editable field');
  }
  for (const key of ['title', 'author', 'illustrator', 'publisher', 'language', 'genre', 'note'] as const) {
    if (key in o) out[key] = text(o, key, path, { required: key === 'title', max: 400 });
  }
  if ('bookFormat' in o) {
    if (o.bookFormat !== '' && !(BOOK_FORMATS as readonly unknown[]).includes(o.bookFormat)) {
      fail(`${path}.bookFormat`, 'is not a known format');
    }
    out.bookFormat = o.bookFormat as CatalogRecord['bookFormat'];
  }
  if ('ageGroups' in o) {
    const ages = arr(o.ageGroups, `${path}.ageGroups`);
    for (const a of ages) if (!(AGE_CODES as readonly unknown[]).includes(a)) fail(`${path}.ageGroups`, 'has an unknown age code');
    out.ageGroups = ages as CatalogRecord['ageGroups'];
  }
  if ('copyCount' in o) out.copyCount = count(o.copyCount, `${path}.copyCount`, 0);
  return out;
}

export interface ParsedBackup {
  fair: FairPurchase[];
  overlay: OverlayDoc;
}

export function parseBackup(input: string): ParsedBackup {
  if (typeof input !== 'string' || input.trim() === '') throw new BackupError('The backup file is empty.');
  if (input.length > MAX_BACKUP_CHARS) throw new BackupError('The backup file is too large.');
  let json: unknown;
  try {
    json = JSON.parse(input);
  } catch {
    throw new BackupError('That file is not valid JSON, so it cannot be a backup.');
  }
  if (!json || typeof json !== 'object' || Array.isArray(json) || (json as Obj).schema !== BACKUP_SCHEMA) {
    throw new BackupError('That file is not a Book Fair Companion backup.');
  }
  const root = json as Obj;
  const version = root.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new BackupError('Invalid backup: version is missing.');
  }
  if (version > BACKUP_VERSION) {
    throw new BackupError('This backup was made by a newer version of the app. Update the app and try again.');
  }

  const seenPurchases = new Set<string>();
  const fair = arr(root.fair, 'fair').map((p, i) => {
    const purchase = readPurchase(p, `fair[${i}]`);
    if (seenPurchases.has(purchase.id)) fail(`fair[${i}].id`, 'is a duplicate');
    seenPurchases.add(purchase.id);
    return purchase;
  });

  const ov = obj(root.overlay, 'overlay');
  const overlay = emptyOverlay();

  const seenRecords = new Set<string>();
  overlay.added = arr(ov.added, 'overlay.added').map((r, i) => {
    const rec = readRecord(r, `overlay.added[${i}]`);
    if (seenRecords.has(rec.id)) fail(`overlay.added[${i}].id`, 'is a duplicate');
    seenRecords.add(rec.id);
    return rec;
  });

  const overrides = obj(ov.overrides, 'overlay.overrides');
  for (const id of Object.keys(overrides)) {
    if (!ID_PATTERN.test(id)) fail(`overlay.overrides["${id.slice(0, 40)}"]`, 'has an invalid record id');
    overlay.overrides[id] = readOverride(overrides[id], `overlay.overrides["${id}"]`);
  }

  overlay.removed = arr(ov.removed, 'overlay.removed').map((id, i) => {
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) fail(`overlay.removed[${i}]`, 'must be a record id');
    return id;
  });

  const rep = obj(ov.replaced, 'overlay.replaced');
  if (typeof rep.owned !== 'boolean' || typeof rep.wishlist !== 'boolean') {
    fail('overlay.replaced', 'must have true/false owned and wishlist');
  }
  overlay.replaced = { owned: rep.owned, wishlist: rep.wishlist };

  return { fair: sortFair(fair), overlay };
}
