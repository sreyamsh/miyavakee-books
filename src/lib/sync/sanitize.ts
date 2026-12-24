// Never trust what is on disk or comes over the network. These readers check shape and type, put
// every value in canonical form and never throw.

import { canonField } from './books';
import { MAX_NOTICES, MAX_REMOVED } from './engine';
import {
  BOOK_FIELDS,
  type BookField,
  type BookFields,
  type SheetBook,
  type SyncBatch,
  type SyncConfig,
  type SyncConflict,
  type SyncDoc,
  type SyncOp,
  type UnreadCell,
} from './types';

/** The script refuses a whole request over one id outside this pattern. */
const BOOK_ID_PATTERN = /^owned:[^\r\n]{1,200}$/;

type Obj = Record<string, unknown>;

export function isObject(v: unknown): v is Obj {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isBookId(v: unknown): v is string {
  return typeof v === 'string' && BOOK_ID_PATTERN.test(v);
}

function isBookField(v: unknown): v is BookField {
  return (BOOK_FIELDS as readonly unknown[]).includes(v);
}

/** The given fields of a book; null when one is missing or of the wrong type. */
function readFields(raw: unknown, keys: readonly BookField[]): Partial<BookFields> | null {
  if (!isObject(raw)) return null;
  const out: Obj = {};
  for (const f of keys) {
    const v = raw[f];
    const typed = f === 'ageGroups' ? Array.isArray(v) : f === 'copyCount' ? isNumber(v) : typeof v === 'string';
    if (!typed) return null;
    out[f] = canonField(f, v);
  }
  return out as Partial<BookFields>;
}

export function readBook(raw: unknown): SheetBook | null {
  if (!isObject(raw) || !isBookId(raw.id)) return null;
  const fields = readFields(raw, BOOK_FIELDS) as BookFields | null;
  return fields && { id: raw.id, ...fields };
}

export function readUnread(raw: unknown): UnreadCell | null {
  if (!isObject(raw)) return null;
  const { id, field, text } = raw;
  return isBookId(id) && isBookField(field) && typeof text === 'string' ? { id, field, text } : null;
}

export function readConflict(raw: unknown): SyncConflict | null {
  if (!isObject(raw)) return null;
  const { id, title, kind, field, mine, sheet } = raw;
  if (typeof id !== 'string' || (kind !== 'field' && kind !== 'gone' && kind !== 'kept' && kind !== 'copied')) return null;
  if (![title, mine, sheet].every((v) => v == null || typeof v === 'string')) return null;
  if (!(field == null || field === '' || isBookField(field))) return null;
  const out: SyncConflict = { id, title: typeof title === 'string' ? title : '', kind };
  if (isBookField(field)) out.field = field;
  if (typeof mine === 'string') out.mine = mine;
  if (typeof sheet === 'string') out.sheet = sheet;
  return out;
}

function readOp(raw: unknown): SyncOp | null {
  if (!isObject(raw) || !isBookId(raw.id)) return null;
  const op = raw.op;
  const id = raw.id;
  if (op === 'add') {
    const book = readFields(raw.book, BOOK_FIELDS) as BookFields | null;
    return book && { op, id, book };
  }
  const changes = isObject(raw.to) ? raw.to : null;
  const keys = changes ? BOOK_FIELDS.filter((f) => f in changes) : [];
  const to = readFields(changes, keys);
  if (op === 'del') {
    const was = readFields(raw.was, BOOK_FIELDS) as BookFields | null;
    if (!was || (raw.to !== undefined && !to)) return null;
    return to && keys.length ? { op, id, was, to } : { op, id, was };
  }
  if (op !== 'set') return null;
  const was = readFields(raw.was, keys);
  return keys.length && was && to ? { op, id, was, to } : null;
}

/** Every entry of a list, or null when it is not a list or any entry is unusable. */
export function readAll<T>(raw: unknown, read: (v: unknown) => T | null): T[] | null {
  if (!Array.isArray(raw)) return null;
  const out = raw.map(read);
  return out.includes(null) ? null : (out as T[]);
}

/** The usable entries of a list; [] when it is not a list. */
function readSome<T>(raw: unknown, read: (v: unknown) => T | null): T[] {
  return Array.isArray(raw) ? raw.map(read).filter((x): x is T => x !== null) : [];
}

function readBatch(raw: unknown): SyncBatch | null {
  if (!isObject(raw)) return null;
  const { id, create, ops } = raw;
  if (typeof id !== 'string' || id.length < 1 || id.length > 80) return null;
  return { id, create: create === true, ops: readSome(ops, readOp) };
}

export function sanitizeSyncDoc(raw: unknown): SyncDoc | undefined {
  if (!isObject(raw) || typeof raw.sheetId !== 'string' || !raw.sheetId) return undefined;
  return {
    seq: isNumber(raw.seq) ? raw.seq : 0,
    sheetId: raw.sheetId,
    base: readSome(raw.base, readBook),
    inflight: readBatch(raw.inflight),
    outbox: readSome(raw.outbox, readOp),
    held: readSome(raw.held, (v) => (isBookId(v) ? v : null)),
    removed: readSome(raw.removed, readBook).slice(0, MAX_REMOVED),
    unread: readSome(raw.unread, readUnread),
    notices: readSome(raw.notices, readConflict).slice(-MAX_NOTICES),
    lastSyncAt: isNumber(raw.lastSyncAt) ? raw.lastSyncAt : null,
    mark: isNumber(raw.mark) ? raw.mark : 0,
  };
}

export function sanitizeConfig(raw: unknown): SyncConfig | undefined {
  if (!isObject(raw)) return undefined;
  const { url, secret } = raw;
  return typeof url === 'string' && url && typeof secret === 'string' && secret ? { url, secret } : undefined;
}
