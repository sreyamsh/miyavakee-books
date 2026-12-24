// Which row a change goes to when rows are copied, cleared, removed or retitled in the sheet: what
// the phone makes of a reply, and what it sends so that the script can tell books apart. All books here
// are made up.

import { describe, expect, it } from 'vitest';
import { fieldsOf } from '../src/lib/sync/books';
import { applyReply, viewBooks } from '../src/lib/sync/engine';
import { sanitizeSyncDoc } from '../src/lib/sync/sanitize';
import type { BookFields, SheetBook, SyncDoc, SyncOp, SyncReply } from '../src/lib/sync/types';

function book(n: string | number, over: Partial<BookFields> = {}): SheetBook {
  return {
    id: `owned:test:${n}`,
    title: `Made Up ${n}`,
    author: 'Made Up Author',
    illustrator: '',
    publisher: '',
    language: 'English',
    ageGroups: [],
    genre: '',
    copyCount: 1,
    note: '',
    origin: 'user',
    ...over,
  };
}

const one = book(1);
const two = book(2);
/** book one as its row is after the id was cleared and another cell edited */
const moved = { ...one, id: 'owned:sheet:new', note: 'torn' };

const del = (b: SheetBook): SyncOp => ({ op: 'del', id: b.id, was: fieldsOf(b) });
const copies = (b: SheetBook, to: number): SyncOp => ({
  op: 'set',
  id: b.id,
  was: { copyCount: b.copyCount },
  to: { copyCount: to },
});
const gone = (b: SheetBook): Partial<SyncReply> => ({ conflicts: [{ id: b.id, title: '', kind: 'gone' }] });

function doc(base: SheetBook[], over: Partial<SyncDoc> = {}): SyncDoc {
  return { seq: 1, sheetId: 'sheet-1', base, inflight: null, outbox: [], held: [], removed: [], unread: [], notices: [], lastSyncAt: null, mark: 0, ...over };
}

const sending = (base: SheetBook[], ops: SyncOp[], over: Partial<SyncDoc> = {}) =>
  doc(base, { inflight: { id: 'b1', create: false, ops }, ...over });

function answer(d: SyncDoc, books: SheetBook[], over: Partial<SyncReply> = {}) {
  return applyReply(d, d.inflight?.id ?? null, { sheetId: 'sheet-1', books, unread: [], conflicts: [], more: 0, ...over }, 500);
}

describe('a delete the script did not report as "gone"', () => {
  const copy = { ...one, id: 'owned:sheet:copy' };

  it('was made: it is not sent again to a row like the deleted one', () => {
    const next = answer(sending([one, two], [del(one)]), [two, copy]);
    expect(next.outbox).toEqual([]);
    expect(viewBooks(next)).toEqual([two, copy]);
  });

  it('is not sent again when the list of conflicts was cut either', () => {
    expect(answer(sending([one, two], [del(one)]), [two, copy], { more: 3 }).outbox).toEqual([]);
  });

  it('says nothing when there was no row at all', () => {
    const next = answer(sending([one, two], [del(one)]), [two], gone(one));
    expect(next).toMatchObject({ notices: [], removed: [], outbox: [], held: [] });
  });
});

describe('an Undo queued behind a delete the script refused', () => {
  const add: SyncOp = { op: 'add', id: one.id, book: fieldsOf(one) };
  const poetry = { ...one, genre: 'poetry' };
  const refused = (kind: 'kept' | 'copied') => ({ conflicts: [{ id: one.id, title: '', kind }] });
  const undone = (op: SyncOp = add) => sending([one, two], [del(one)], { outbox: [op] });

  it.each(['kept', 'copied'] as const)('is not sent while the book is still there ("%s")', (kind) => {
    const next = answer(undone(), [poetry, two], { ...refused(kind), disputed: [one.id] });
    expect(next.outbox).toEqual([]);
    expect(viewBooks(next)).toEqual([poetry, two]);
    expect(next.notices).toEqual([{ id: one.id, title: 'Made Up 1', kind }]);
  });

  it('leaves what was typed after it, as a change of those fields only', () => {
    const next = answer(undone({ ...add, book: { ...fieldsOf(one), copyCount: 2 } }), [poetry, two], refused('kept'));
    expect(next.outbox).toEqual([copies(one, 2)]);
  });

  it('adds the book when its row has since left the sheet', () => {
    expect(answer(undone(), [two], refused('kept')).outbox).toEqual([add]);
  });

  it('is sent as it is where the delete was made', () => {
    expect(answer(undone(), [two]).outbox).toEqual([add]);
  });
});

describe('a row the sheet keeps, marked deleted', () => {
  const copy = { ...one, id: 'owned:sheet:copy' };
  const deleted = [one.id];

  it('has not moved: a queued change does not go to a row like it', () => {
    const next = answer(doc([one, two], { outbox: [copies(one, 2)] }), [two, copy], { deleted });
    expect(next.outbox).toEqual([copies(one, 2)]);
    expect(next.removed.map((b) => b.id)).toEqual([one.id]);
  });

  it('is still taken for the one row just like it when nothing is to be written', () => {
    const next = answer(doc([one, two]), [two, copy], { deleted });
    expect(next).toMatchObject({ removed: [], held: [] });
  });

  it('gives way to the new row of a book that was added again', () => {
    const again = sending([two], [{ op: 'add', id: one.id, book: fieldsOf(one) }], { outbox: [copies(one, 2)] });
    const next = answer(again, [two, copy], { deleted });
    expect(next.outbox).toEqual([{ ...copies(one, 2), id: copy.id }]);
    expect(next.removed).toEqual([]);
  });

  it('nor does one the script refused', () => {
    const next = answer(sending([one, two], [copies(one, 2)]), [two, copy], { deleted, ...gone(one) });
    expect(next.outbox).toEqual([]);
    expect(next.notices).toMatchObject([{ kind: 'gone' }]);
  });
});

describe('a cleared id with another cell edited', () => {
  const there = { ...copies(one, 2), id: moved.id };

  it('moves a refused change to the one new row with that name', () => {
    const next = answer(sending([one, two], [copies(one, 2)]), [moved, two], gone(one));
    expect(next.outbox).toEqual([there]);
    expect(viewBooks(next)).toEqual([{ ...moved, copyCount: 2 }, two]);
    expect(next).toMatchObject({ notices: [], removed: [] });
  });

  it('moves a refused delete too, for the script to judge', () => {
    const next = answer(sending([one, two], [del(one)]), [moved, two], gone(one));
    expect(next.outbox).toEqual([{ ...del(one), id: moved.id }]);
  });

  it('moves a change still waiting', () => {
    expect(answer(doc([one, two], { outbox: [copies(one, 2)] }), [moved, two]).outbox).toEqual([there]);
  });

  it('moves nothing the script did not call gone', () => {
    expect(answer(sending([one, two], [copies(one, 2)]), [moved, two]).outbox).toEqual([]);
  });

  it('moves nothing when the book has no change on the way', () => {
    const next = answer(doc([one, two]), [moved, two]);
    expect(next.removed).toEqual([one]);
  });

  it.each([
    ['is retitled', [{ ...moved, title: 'Made Up 1, part two' }, two]],
    ['has another author', [{ ...moved, author: 'Somebody Else' }, two]],
    ['is one of two', [moved, two, { ...moved, id: 'owned:sheet:other', note: 'new' }]],
  ])('never takes a row that %s', (_what, books) => {
    const next = answer(sending([one, two], [copies(one, 2)]), books, gone(one));
    expect(next.outbox).toEqual([]);
    expect(next.notices).toMatchObject([{ kind: 'gone' }]);
    expect(next.removed.map((b) => b.id)).toEqual([one.id]);
  });

  it('never takes a row that may be a copy of another book still there', () => {
    const twin = book('twin', { title: one.title, note: 'second print' });
    const copy = { ...twin, id: 'owned:sheet:copy' };
    expect(answer(sending([one, twin], [copies(one, 2)]), [twin, copy], gone(one)).outbox).toEqual([]);
  });

  it('says a delete did not happen when it cannot tell which row it was', () => {
    const books = [moved, two, { ...moved, id: 'owned:sheet:other', note: 'new' }];
    const next = answer(sending([one, two], [del(one)]), books, gone(one));
    expect(next.outbox).toEqual([]);
    expect(next.notices).toEqual([{ id: one.id, title: 'Made Up 1', kind: 'kept' }]);
  });
});

it('keeps what a stored change carries: the edits a delete takes along, and the mark', () => {
  const outbox = [copies(one, 2), { ...del(two), to: { note: 'torn' } }];
  expect(sanitizeSyncDoc({ sheetId: 'sheet-1', outbox, mark: 7 })).toMatchObject({ outbox, mark: 7 });
  const extra = { ...copies(one, 2), was: { title: one.title, copyCount: 1 } };
  expect(sanitizeSyncDoc({ sheetId: 'sheet-1', outbox: [extra] })?.outbox).toEqual([copies(one, 2)]);
});
