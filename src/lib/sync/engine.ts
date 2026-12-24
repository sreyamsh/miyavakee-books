// The sync engine. While a SyncDoc exists the owned library is base + inflight + outbox: base is
// what the sheet last confirmed, inflight is the one batch being sent (resent unchanged until
// answered) and outbox holds later edits, at most one per book. The sheet script is the only judge of
// conflicts. Every function is pure and returns the same object when nothing changes, otherwise one
// with seq + 1.

import { addOp, applyOps, NAMING_FIELDS, pickFields, sameValue } from './books';
import {
  BOOK_FIELDS,
  type BookFields,
  type PingInfo,
  type SheetBook,
  type SyncConflict,
  type SyncDoc,
  type SyncOp,
  type SyncReply,
} from './types';

export const MAX_BATCH_OPS = 5000;
/** safety stop: more books than both of these vanishing at once is not applied without asking */
export const HOLD_MIN = 20;
export const HOLD_SHARE = 0.05;
export const MAX_REMOVED = 200;
export const MAX_NOTICES = 100;

/** The library as the phone shows it. */
export function viewBooks(doc: SyncDoc): SheetBook[] {
  return applyOps(doc.base, [...(doc.inflight?.ops ?? []), ...doc.outbox]);
}

/** A first connect: `books` are sent as adds, `base` is taken to be in the sheet already. */
export function startSync(start: {
  sheetId: string;
  batchId: string;
  books: readonly SheetBook[];
  base?: readonly SheetBook[];
  seq?: number;
}): SyncDoc {
  const ops = start.books.map(addOp);
  return {
    seq: start.seq ?? 1,
    sheetId: start.sheetId,
    base: [...(start.base ?? [])],
    inflight: { id: start.batchId, create: true, ops: ops.slice(0, MAX_BATCH_OPS) },
    outbox: ops.slice(MAX_BATCH_OPS),
    held: [],
    removed: [],
    unread: [],
    notices: [],
    lastSyncAt: null,
    mark: 0,
  };
}

function setOp(id: string, was: Partial<BookFields>, to: Partial<BookFields>): SyncOp | null {
  const keys = BOOK_FIELDS.filter((f) => f in to && !sameValue(was[f], to[f]));
  return keys.length ? { op: 'set', id, was: pickFields(was, keys), to: pickFields(to, keys) } : null;
}

/** Folds a new op into the queued one for the same book; null drops both. */
function coalesce(queued: SyncOp, next: SyncOp): SyncOp | null {
  if (queued.op === 'add') {
    if (next.op === 'del') return null;
    return next.op === 'set' ? { ...queued, book: { ...queued.book, ...next.to } } : next;
  }
  if (queued.op === 'set') {
    if (next.op === 'add') return next;
    // the older `was` wins: it is the value the sheet still has
    const was = { ...next.was, ...queued.was };
    if (next.op === 'set') return setOp(queued.id, was, { ...queued.to, ...next.to });
    // the edits go with the delete, so that an Undo after it finds them in the row
    return { op: 'del', id: queued.id, was: was as BookFields, to: { ...queued.to, ...next.to } };
  }
  // a queued delete: adding the book again (Undo) leaves only what differs, anything else is moot
  return next.op === 'add' ? setOp(queued.id, queued.was, next.book) : queued;
}

/** Queues ops, at most one per book. Cancelling is safe because outbox ops were never sent. */
export function queueOps(doc: SyncDoc, ops: readonly SyncOp[]): SyncDoc {
  const queue = new Map(doc.outbox.map((o) => [o.id, o]));
  const sheet = new Set(applyOps(doc.base, doc.inflight?.ops ?? []).map((b) => b.id));
  let changed = false;
  for (const next of ops) {
    const queued = queue.get(next.id);
    let merged = queued ? coalesce(queued, next) : next;
    // Undo of a delete still waiting, for a row the sheet has meanwhile lost: the book has to be added
    if (queued?.op === 'del' && next.op === 'add' && !sheet.has(next.id)) merged = next;
    if (merged === queued) continue;
    if (merged) queue.set(next.id, merged);
    else queue.delete(next.id);
    changed = true;
  }
  return changed ? { ...doc, seq: doc.seq + 1, outbox: [...queue.values()] } : doc;
}

/** Marks the document as changed without changing it, so another open copy of the app reloads. */
export function touch(doc: SyncDoc): SyncDoc {
  return { ...doc, seq: doc.seq + 1 };
}

/** Moves queued ops into the batch to send. Nothing is sent while the safety stop is waiting. */
export function beginBatch(doc: SyncDoc, newId: () => string): SyncDoc {
  if (doc.inflight || doc.held.length || !doc.outbox.length) return doc;
  return {
    ...doc,
    seq: doc.seq + 1,
    inflight: { id: newId(), create: false, ops: doc.outbox.slice(0, MAX_BATCH_OPS) },
    outbox: doc.outbox.slice(MAX_BATCH_OPS),
  };
}

// ---------- the reply ----------

const sameName = (a: BookFields, b: BookFields) => NAMING_FIELDS.every((f) => a[f] === b[f]);

/** Says whether a row of this reply is that book, as far as its readable cells tell. */
function matcher(reply: SyncReply) {
  const unread = new Set(reply.unread.map((u) => `${u.id}\n${u.field}`));
  return (row: SheetBook, book: BookFields) => BOOK_FIELDS.every((f) => unread.has(`${row.id}\n${f}`) || sameValue(row[f], book[f]));
}

/**
 * Rows whose id cell was cleared or re-created come back under a new id: match them by content. A row
 * the sheet still has under the old id, marked deleted, has not moved: a change or delete for it is
 * never taken to a row that only looks like it.
 *
 * A change or delete the script found no row for ("gone") was not made: when its book is matched the
 * op is listed in `refused`, to go again. If another cell was edited too, only the name can match: the
 * one new row with it is taken, unless another book the phone knows has that name, as the row could
 * then be a copy of that one. `unsure` lists the books of deletes left with such rows and no match.
 *
 * An add for an id found on two rows may have gone to a row of its own: `followed` lists the added
 * books found on such a row, and `newRows` the rows nothing was matched with.
 */
function changedIds(
  base: readonly SheetBook[],
  sent: readonly SyncOp[],
  queued: readonly SyncOp[],
  reply: SyncReply,
  disputed: (id: string) => boolean,
) {
  const expected = applyOps(base, sent);
  const known = new Map([...base, ...expected].map((b) => [b.id, b]));
  const present = new Set(reply.books.map((b) => b.id));
  const deleted = new Set(reply.deleted);
  const writing = new Set([...sent, ...queued].filter((o) => o.op !== 'add').map((o) => o.id));
  // an add that was sent is in the sheet, if need be as a new row under a new id
  for (const o of sent) if (o.op === 'add') writing.delete(o.id);
  const holds = matcher(reply);
  // added under an id that another book turns out to hold
  const inReply = new Map(reply.books.map((b) => [b.id, b]));
  const elsewhere = new Set<string>();
  for (const o of sent) {
    const row = inReply.get(o.id);
    if (o.op === 'add' && row && disputed(o.id) && !holds(row, o.book)) elsewhere.add(o.id);
  }
  const newcomers = reply.books.filter((b) => !known.has(b.id));
  const renames = new Map<string, string>();
  const lost = (id: string) => !present.has(id) && !renames.has(id) && !(deleted.has(id) && writing.has(id));
  const take = (id: string, row: SheetBook) => renames.set(id, newcomers.splice(newcomers.indexOf(row), 1)[0].id);
  const claim = (old: SheetBook) => {
    if (!lost(old.id) && !elsewhere.has(old.id)) return;
    const row = newcomers.find((n) => holds(n, old));
    if (row) take(old.id, row);
  };
  // books with nothing on the way first, so an edit cannot make one book claim another's row
  const changing = new Set(sent.map((o) => o.id));
  for (const b of expected) if (!changing.has(b.id)) claim(b);
  for (const b of expected) if (changing.has(b.id)) claim(b);
  const followed = new Set(sent.filter((o) => o.op === 'add' && renames.has(o.id)).map((o) => o.id));
  // a list of conflicts that was cut short may have lost the "gone" of a change
  const gone = new Set(reply.conflicts.filter((c) => c.kind === 'gone').map((c) => c.id));
  const notMade = sent.filter((o) => o.op !== 'add' && (gone.has(o.id) || (o.op === 'set' && reply.more > 0)));
  const before = new Map(base.map((b) => [b.id, b]));
  const unmade = new Set(notMade.map((o) => o.id));
  for (const id of unmade) {
    const old = before.get(id);
    if (old) claim(old);
  }
  const unsure: SheetBook[] = [];
  for (const [id, op] of new Map([...notMade, ...queued].map((o) => [o.id, o.op]))) {
    const old = unmade.has(id) ? before.get(id) : known.get(id);
    if (!old || !lost(id)) continue;
    const named = newcomers.filter((n) => sameName(old, n));
    if (!named.length) continue;
    if (named.length === 1 && ![...known.values()].some((b) => b.id !== id && sameName(b, named[0]))) take(id, named[0]);
    else if (op === 'del') unsure.push(old);
  }
  return { renames, refused: sent.filter((o) => unmade.has(o.id) && renames.has(o.id)), unsure, followed, newRows: newcomers };
}

/** An unreadable cell is not an edit: the phone keeps the value it had. */
function keepUnread(reply: SyncReply, base: readonly SheetBook[], expected: readonly SheetBook[]): SheetBook[] {
  if (!reply.unread.length) return reply.books;
  const had = new Map([...expected, ...base].map((b) => [b.id, b])); // base wins: it was confirmed
  const books = new Map(reply.books.map((b) => [b.id, b]));
  for (const { id, field } of reply.unread) {
    const book = books.get(id);
    const old = had.get(id);
    if (book && old) books.set(id, { ...book, [field]: old[field] });
  }
  return [...books.values()];
}

/** The "Put back" list: books that left the sheet, newest first, as the phone showed them. */
function vanished(
  before: readonly SheetBook[],
  missing: readonly string[],
  expected: readonly SheetBook[],
  books: readonly SheetBook[],
  outbox: readonly SyncOp[],
): SheetBook[] {
  const shown = new Map(applyOps(expected, outbox).map((b) => [b.id, b]));
  const stays = new Set(applyOps(books, outbox).map((b) => b.id));
  const gone = missing.flatMap((id) => (stays.has(id) ? [] : (shown.get(id) ?? [])));
  const inSheet = new Set(books.map((b) => b.id));
  const out = new Map<string, SheetBook>();
  for (const b of [...gone, ...before]) if (!inSheet.has(b.id) && !out.has(b.id)) out.set(b.id, b);
  return [...out.values()].slice(0, MAX_REMOVED);
}

/** The reply's conflicts, with a title wherever the script had none to give. */
function noticesOf(reply: SyncReply, known: readonly SheetBook[]): SyncConflict[] {
  const titles = new Map(known.map((b) => [b.id, b.title]));
  const out = reply.conflicts.map((c) => (c.title ? c : { ...c, title: titles.get(c.id) ?? '' }));
  if (reply.more > 0) out.push({ id: '', title: '', kind: 'field', sheet: `and ${reply.more} more differences` });
  return out;
}

export function applyReply(doc: SyncDoc, sentBatchId: string | null, reply: SyncReply, now: number): SyncDoc {
  // a reply to another request, or from another spreadsheet, is stale
  if ((doc.inflight?.id ?? null) !== sentBatchId || reply.sheetId !== doc.sheetId) return doc;

  const sent = doc.inflight?.ops ?? [];
  // ids found on two rows since the mark that went with this request
  const listed = new Set(reply.disputed);
  const disputed = (id: string) => reply.disputedAll === true || listed.has(id);
  // the script wrote nothing for these
  const unwritten = new Set(reply.conflicts.filter((c) => c.kind === 'copied').map((c) => c.id));
  const written = sent.filter((o) => !unwritten.has(o.id));
  const { renames, refused, unsure, followed, newRows } = changedIds(doc.base, written, doc.outbox, reply, disputed);
  const rename = <T extends { id: string }>(x: T): T => {
    const id = renames.get(x.id);
    return id ? { ...x, id } : x;
  };
  const base = doc.base.map(rename);
  // a refused op did not happen in the sheet
  const expected = applyOps(base, written.filter((o) => !refused.includes(o)).map(rename));
  // it is older than anything queued since, so the later ops fold into it
  const later = doc.outbox.map(rename);
  const books = keepUnread(reply, base, expected);
  // A delete the sheet would not make ('kept', 'copied') is not sent again, but an Undo queued since
  // folds into it as into one still waiting: sent as an add, it could double a book copied meanwhile.
  const stayed = new Set(reply.conflicts.filter((c) => c.kind === 'kept' || c.kind === 'copied').map((c) => c.id));
  const added = new Set(later.filter((o) => o.op === 'add').map((o) => o.id));
  const undone = sent.filter((o) => o.op === 'del' && stayed.has(o.id)).map(rename).filter((o) => added.has(o.id));
  const older = [...refused.map(rename), ...undone];
  const folded = older.length ? queueOps({ ...doc, base: books, inflight: null, outbox: older }, later).outbox : later;

  // What was queued for an id now found on two rows was made before the phone knew of it. A change or
  // delete is dropped and said, to be made again with both books in view. An add overwrites nothing and
  // may be the only way back to a book, so it goes on: under a new id where another book holds its own.
  const before = new Map([...renames].map(([from, to]) => [to, from]));
  const inReply = new Map(reply.books.map((b) => [b.id, b]));
  const holds = matcher(reply);
  const dropped: string[] = [];
  const outbox = folded.flatMap((o, i): SyncOp[] => {
    const id = before.get(o.id) ?? o.id;
    // queued for a book this request added: it has gone along to the row that book is on
    if (!disputed(id) || followed.has(id)) return [o];
    if (o.op !== 'add') {
      dropped.push(id);
      return [];
    }
    const row = inReply.get(o.id);
    if (!row || holds(row, o.book)) return [o];
    // not needed where the book is on a row under another id
    if (newRows.some((n) => holds(n, o.book))) return [];
    return [{ ...o, id: `owned:again:${now}:${i}` }];
  });
  // "gone" is no news for an op about to be sent again, nor for a delete
  const settled = new Set([...refused, ...sent.filter((o) => o.op === 'del')].map((o) => o.id));
  const conflicts = reply.conflicts.filter((c) => c.kind !== 'gone' || !settled.has(c.id));
  // but a delete that could not follow its book must not look as if it had happened
  conflicts.push(...unsure.filter((b) => !disputed(b.id)).map((b) => ({ id: b.id, title: b.title, kind: 'kept' as const })));
  // a dropped change is said once, where the script has not said it already
  conflicts.push(...dropped.filter((id) => !unwritten.has(id)).map((id) => ({ id, title: '', kind: 'copied' as const })));

  const present = new Set(books.map((b) => b.id));
  const missing = expected.filter((b) => !present.has(b.id)).map((b) => b.id);
  const limit = Math.max(HOLD_MIN, Math.floor(expected.length * HOLD_SHARE));
  // safety stop: keep the books and ask; once stopped, it lasts until none are missing
  const hold = missing.length > 0 && (doc.held.length > 0 || books.length === 0 || missing.length > limit);

  return {
    ...doc,
    seq: doc.seq + 1,
    base: hold ? expected : books,
    inflight: null,
    outbox,
    held: hold ? missing : [],
    removed: hold ? doc.removed : vanished(doc.removed, missing, expected, books, outbox),
    unread: reply.unread,
    // a book already on the "Put back" list can still get a conflict for an edit queued before it left
    notices: [...doc.notices, ...noticesOf({ ...reply, conflicts }, [...doc.removed, ...doc.base, ...expected])].slice(-MAX_NOTICES),
    lastSyncAt: now,
    // a held snapshot was not taken in: the next request must still be judged against the old one
    mark: hold ? doc.mark : (reply.mark ?? doc.mark),
  };
}

// ---------- the user's answers ----------

/** "Remove them from this phone": forgets the held books and whatever was queued for them. */
export function acceptHeld(doc: SyncDoc): SyncDoc {
  if (!doc.held.length) return doc;
  const held = new Set(doc.held);
  return {
    ...doc,
    seq: doc.seq + 1,
    base: doc.base.filter((b) => !held.has(b.id)),
    outbox: doc.outbox.filter((o) => !held.has(o.id)),
    held: [],
  };
}

/** "Put them back in the sheet": the held books are queued as adds, as the phone shows them now. */
export function restoreHeld(doc: SyncDoc): SyncDoc {
  if (!doc.held.length) return doc;
  const held = new Set(doc.held);
  const adds = viewBooks(doc).filter((b) => held.has(b.id)).map(addOp);
  const cleared = acceptHeld(doc);
  return { ...cleared, outbox: [...cleared.outbox, ...adds] };
}

export function restoreRemoved(doc: SyncDoc): SyncDoc {
  if (!doc.removed.length) return doc;
  return { ...queueOps(doc, doc.removed.map(addOp)), seq: doc.seq + 1, removed: [] };
}

export function dismissRemoved(doc: SyncDoc): SyncDoc {
  return doc.removed.length ? { ...doc, seq: doc.seq + 1, removed: [] } : doc;
}

export function dismissNotices(doc: SyncDoc): SyncDoc {
  return doc.notices.length ? { ...doc, seq: doc.seq + 1, notices: [] } : doc;
}

// ---------- counts and connect ----------

function queuedIds(doc: SyncDoc): string[] {
  return [...(doc.inflight?.ops ?? []), ...doc.outbox].map((o) => o.id);
}

/** Books with a change the sheet has not confirmed. */
export function unsentCount(doc: SyncDoc): number {
  return new Set(queuedIds(doc)).size;
}

/** Books that could be lost by wiping the phone: unsent, or held by the safety stop. */
export function atRiskCount(doc: SyncDoc): number {
  return new Set([...queuedIds(doc), ...doc.held]).size;
}

/** How to connect: carry on with this sheet, join a library already in the tab, or upload ours. */
export function planKind(doc: SyncDoc | null, ping: PingInfo, phoneBooks: number): 'resume' | 'join' | 'upload' {
  const filled = ping.hasTab && ping.rows > 0;
  // An unanswered first batch is sent again even to a tab still empty: it may be on its way there, and a
  // new upload beside it would bring back what was deleted since and lose the later edits.
  if (doc && doc.sheetId === ping.sheetId && (filled || doc.inflight?.create)) return 'resume';
  return filled && ping.rows * 2 >= phoneBooks ? 'join' : 'upload';
}
