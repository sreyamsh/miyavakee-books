// What a reply does to the sync document: the safety stop, changed ids, unreadable cells, the
// "Put back" list and the user's answers. All books here are made up.

import { describe, expect, it } from 'vitest';
import { fieldsOf } from '../src/lib/sync/books';
import {
  acceptHeld,
  applyReply,
  dismissNotices,
  dismissRemoved,
  MAX_NOTICES,
  MAX_REMOVED,
  restoreHeld,
  restoreRemoved,
  viewBooks,
} from '../src/lib/sync/engine';
import type { BookFields, SheetBook, SyncDoc, SyncOp, SyncReply } from '../src/lib/sync/types';

function book(n: string | number, over: Partial<BookFields> = {}): SheetBook {
  return {
    id: `owned:test:${n}`,
    title: `Made Up ${n}`,
    author: '',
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

const many = (n: number) => Array.from({ length: n }, (_, i) => book(i));
const renumbered = (b: SheetBook): SheetBook => ({ ...b, id: `${b.id}:again` });
const ids = (books: readonly SheetBook[]) => books.map((b) => b.id);
const add = (b: SheetBook): SyncOp => ({ op: 'add', id: b.id, book: fieldsOf(b) });
const del = (b: SheetBook): SyncOp => ({ op: 'del', id: b.id, was: fieldsOf(b) });
const note = (b: SheetBook, to: string): SyncOp => ({ op: 'set', id: b.id, was: { note: b.note }, to: { note: to } });
/** what the script answers to a change or delete it finds no row for */
const gone = (...books: SheetBook[]): Partial<SyncReply> => ({ conflicts: books.map((b) => ({ id: b.id, title: '', kind: 'gone' })) });

function doc(base: SheetBook[], over: Partial<SyncDoc> = {}): SyncDoc {
  return { seq: 1, sheetId: 'sheet-1', base, inflight: null, outbox: [], held: [], removed: [], unread: [], notices: [], lastSyncAt: null, mark: 0, ...over };
}

function reply(books: SheetBook[], over: Partial<SyncReply> = {}): SyncReply {
  return { sheetId: 'sheet-1', books, unread: [], conflicts: [], more: 0, ...over };
}

const pull = (d: SyncDoc, books: SheetBook[], over: Partial<SyncReply> = {}) => applyReply(d, null, reply(books, over), 500);

describe('applyReply', () => {
  it('makes the snapshot the new base and leaves later edits on top', () => {
    const start = doc([book(1)], {
      inflight: { id: 'b1', create: false, ops: [add(book(2))] },
      outbox: [note(book(2), 'later')],
    });
    const next = applyReply(start, 'b1', reply([book(1, { note: 'hand edit' }), book(2), book(3)]), 500);
    expect(next).toMatchObject({ seq: 2, inflight: null, held: [], removed: [], lastSyncAt: 500 });
    expect(next.base).toEqual([book(1, { note: 'hand edit' }), book(2), book(3)]);
    expect(viewBooks(next)).toEqual([book(1, { note: 'hand edit' }), book(2, { note: 'later' }), book(3)]);
  });

  it('ignores a stale reply', () => {
    const sending = doc([book(1)], { inflight: { id: 'b1', create: false, ops: [] } });
    expect(applyReply(sending, 'b0', reply([]), 500)).toBe(sending);
    expect(applyReply(sending, null, reply([]), 500)).toBe(sending);
    const idle = doc([book(1)]);
    expect(applyReply(idle, 'b1', reply([]), 500)).toBe(idle);
    expect(applyReply(idle, null, reply([], { sheetId: 'other' }), 500)).toBe(idle);
  });

  it.each([
    [100, 20, false],
    [100, 21, true],
    [1000, 50, false],
    [1000, 51, true],
  ])('of %i books, %i missing: held %s', (size, gone, held) => {
    const books = many(size);
    const next = pull(doc(books), books.slice(gone));
    expect(next.held).toEqual(held ? ids(books.slice(0, gone)) : []);
    expect(next.base).toHaveLength(held ? size : size - gone);
    expect(next.removed).toHaveLength(held ? 0 : gone);
  });

  it('holds on an empty snapshot and stays held until nothing is missing', () => {
    const books = [book(1), book(2)];
    const emptied = pull(doc(books), []);
    expect(emptied.held).toEqual(ids(books));
    expect(viewBooks(emptied)).toEqual(books);

    const half = pull(emptied, [book(1, { note: 'not applied' })]);
    expect(half.held).toEqual(['owned:test:2']);
    expect(half.base).toEqual(books);

    const back = pull(half, [book(1, { note: 'applied' }), book(2)]);
    expect(back.held).toEqual([]);
    expect(back.base).toEqual([book(1, { note: 'applied' }), book(2)]);
  });

  it('takes the copied-row mark only with a snapshot it takes in', () => {
    const start = doc(many(30), { mark: 2 });
    expect(pull(start, [], { mark: 3, disputed: [book(1).id] }).mark).toBe(2);
    expect(pull(start, many(30), { mark: 3 }).mark).toBe(3);
    expect(pull(start, many(30)).mark).toBe(2);
  });

  it('counts the batch that was sent as part of the library when holding', () => {
    const start = doc([book(1)], { inflight: { id: 'b1', create: true, ops: [add(book(2))] } });
    const next = applyReply(start, 'b1', reply([]), 500);
    expect(next.base).toEqual([book(1), book(2)]);
    expect(next.held).toEqual(['owned:test:1', 'owned:test:2']);
  });

  it('adopts a new id for the same book and moves queued edits to it', () => {
    const start = doc([book(1), book(2)], {
      inflight: { id: 'b1', create: false, ops: [add(book(3))] },
      outbox: [note(book(1), 'mine'), del(book(3))],
    });
    const next = applyReply(start, 'b1', reply([renumbered(book(1)), book(2), renumbered(book(3))]), 500);
    expect(next.base).toEqual([renumbered(book(1)), book(2), renumbered(book(3))]);
    expect(next.outbox.map((o) => o.id)).toEqual(['owned:test:1:again', 'owned:test:3:again']);
    expect(next.removed).toEqual([]);
    expect(viewBooks(next)).toEqual([{ ...renumbered(book(1)), note: 'mine' }, book(2)]);
  });

  it('does not hold when every id changed, and matches twins one to one', () => {
    const books = many(60);
    const all = pull(doc(books), books.map(renumbered));
    expect(all.held).toEqual([]);
    expect(all.removed).toEqual([]);
    expect(all.base).toEqual(books.map(renumbered));

    const twins = [book('a', { title: 'Twin' }), book('b', { title: 'Twin' })];
    const one = pull(doc(twins), [renumbered(twins[0])]);
    expect(ids(one.base)).toEqual(['owned:test:a:again']);
    expect(ids(one.removed)).toEqual(['owned:test:b']);
  });

  it('matches past a cell it cannot read, and keeps the phone value there', () => {
    const start = doc([book(1, { copyCount: 3 })]);
    const next = pull(start, [renumbered(book(1))], {
      unread: [{ id: 'owned:test:1:again', field: 'copyCount', text: 'two' }],
    });
    expect(next.base).toEqual([renumbered(book(1, { copyCount: 3 }))]);
    expect(next.unread).toEqual([{ id: 'owned:test:1:again', field: 'copyCount', text: 'two' }]);
  });

  it('keeps the confirmed value for an unreadable cell, not the refused edit', () => {
    const start = doc([book(1, { copyCount: 3 })], {
      inflight: {
        id: 'b1',
        create: false,
        ops: [{ op: 'set', id: 'owned:test:1', was: { copyCount: 3 }, to: { copyCount: 4 } }, add(book(2, { ageGroups: ['K'] }))],
      },
    });
    const next = applyReply(
      start,
      'b1',
      reply([book(1), book(2), book(3)], {
        unread: [
          { id: 'owned:test:1', field: 'copyCount', text: 'two' },
          { id: 'owned:test:2', field: 'ageGroups', text: '10+' },
          { id: 'owned:test:3', field: 'ageGroups', text: '10+' },
        ],
      }),
      500,
    );
    // confirmed value, then the phone's new book, then a row the phone never had
    expect(next.base).toEqual([book(1, { copyCount: 3 }), book(2, { ageGroups: ['K'] }), book(3)]);
  });
});

describe('the "Put back" list', () => {
  it('lists vanished books newest first, as the phone showed them', () => {
    const start = doc([book(1), book(2), book(3)], { removed: [book(9)], outbox: [note(book(2), 'queued')] });
    const next = pull(start, [book(1)]);
    expect(next.removed).toEqual([book(2, { note: 'queued' }), book(3), book(9)]);
    expect(next.outbox).toEqual(start.outbox);
    expect(viewBooks(next)).toEqual([book(1)]);
  });

  it('skips a book the phone deleted or is about to add again', () => {
    const start = doc([book(1), book(2), book(3)], { outbox: [del(book(2)), add(book(3))] });
    expect(pull(start, [book(1)]).removed).toEqual([]);
  });

  it('forgets a book that is back, lists none twice and is capped', () => {
    const old = many(MAX_REMOVED).map(renumbered);
    const start = doc([book('a'), book('b')], { removed: [book('b', { note: 'old' }), book('c'), ...old] });
    const next = pull(start, [book('a'), book('c')]);
    expect(next.removed).toHaveLength(MAX_REMOVED);
    expect(next.removed[0]).toEqual(book('b'));
    expect(ids(next.removed).filter((id) => id === 'owned:test:b')).toHaveLength(1);
    expect(ids(next.removed)).not.toContain('owned:test:c');
  });

  it('restoreRemoved queues them as adds; dismissRemoved only forgets them', () => {
    const start = doc([book(1)], { removed: [book(2)], outbox: [note(book(2), 'queued')] });
    const restored = restoreRemoved(start);
    expect(restored).toMatchObject({ seq: 2, removed: [], outbox: [add(book(2))] });
    expect(viewBooks(restored)).toEqual([book(1), book(2)]);
    expect(dismissRemoved(start)).toMatchObject({ seq: 2, removed: [], outbox: start.outbox });
    const none = doc([book(1)]);
    expect(restoreRemoved(none)).toBe(none);
    expect(dismissRemoved(none)).toBe(none);
  });
});

describe('notices', () => {
  it('fills missing titles, counts the rest and keeps the newest', () => {
    const start = doc([book(1)], {
      inflight: { id: 'b1', create: false, ops: [note(book(1), 'x'), note(book(2), 'y')] },
      removed: [book(2)],
    });
    const next = applyReply(
      start,
      'b1',
      reply([book(1)], {
        conflicts: [
          { id: 'owned:test:1', title: '', kind: 'field', field: 'note', mine: 'x', sheet: 'z' },
          { id: 'owned:test:2', title: '', kind: 'gone', mine: 'note: y' },
          { id: 'owned:test:3', title: 'From the sheet', kind: 'kept' },
        ],
        more: 4,
      }),
      500,
    );
    expect(next.notices.map((n) => n.title)).toEqual(['Made Up 1', 'Made Up 2', 'From the sheet', '']);
    expect(next.notices.at(-1)).toEqual({ id: '', title: '', kind: 'field', sheet: 'and 4 more differences' });

    const full = pull({ ...next, notices: Array.from({ length: MAX_NOTICES }, () => next.notices[0]) }, [book(1)], {
      conflicts: [{ id: 'owned:test:9', title: 'Newest', kind: 'kept' }],
    });
    expect(full.notices).toHaveLength(MAX_NOTICES);
    expect(full.notices.at(-1)?.title).toBe('Newest');
    expect(dismissNotices(full)).toMatchObject({ seq: full.seq + 1, notices: [] });
    const none = doc([]);
    expect(dismissNotices(none)).toBe(none);
  });
});

describe('answering the safety stop', () => {
  const held = () =>
    doc([book(1), book(2), book(3)], {
      held: ['owned:test:2', 'owned:test:3'],
      outbox: [note(book(2), 'queued'), del(book(3)), note(book(1), 'kept')],
    });

  it('acceptHeld removes them and their queued changes', () => {
    const next = acceptHeld(held());
    expect(next).toMatchObject({ seq: 2, held: [], base: [book(1)], outbox: [note(book(1), 'kept')] });
  });

  it('restoreHeld sends them back without changing what the phone shows', () => {
    const start = held();
    const next = restoreHeld(start);
    expect(next).toMatchObject({ seq: 2, held: [], base: [book(1)] });
    // book 3 was deleted on the phone meanwhile, so it is not sent back
    expect(next.outbox).toEqual([note(book(1), 'kept'), add(book(2, { note: 'queued' }))]);
    expect(viewBooks(next)).toEqual(viewBooks(start));
  });

  it('does nothing when nothing is held', () => {
    const none = doc([book(1)]);
    expect(acceptHeld(none)).toBe(none);
    expect(restoreHeld(none)).toBe(none);
  });
});

// A cleared id cell while a change is on its way: the script finds no row under the old id, so it
// refuses the change, and the row comes back under a new id with the values it had before.
describe('a cleared id with a change on its way', () => {
  const sending = (base: SheetBook[], ops: SyncOp[], over: Partial<SyncDoc> = {}) =>
    doc(base, { inflight: { id: 'b1', create: false, ops }, ...over });
  const answer = (d: SyncDoc, books: SheetBook[], over: Partial<SyncReply> = {}) => applyReply(d, 'b1', reply(books, over), 500);

  it('sends a refused edit again under the new id, without a "gone" notice', () => {
    const start = sending([book(1), book(2)], [note(book(1), 'mine')]);
    const next = answer(start, [renumbered(book(1)), book(2)], {
      conflicts: [{ id: 'owned:test:1', title: '', kind: 'gone', mine: 'note: mine' }],
    });
    expect(next.base).toEqual([renumbered(book(1)), book(2)]);
    expect(next.outbox).toEqual([note(renumbered(book(1)), 'mine')]);
    expect(viewBooks(next)).toEqual([{ ...renumbered(book(1)), note: 'mine' }, book(2)]);
    expect(next).toMatchObject({ held: [], removed: [], notices: [] });
  });

  it('sends a delete again under the new id instead of bringing the book back', () => {
    const next = answer(sending([book(1), book(2)], [del(book(1))]), [renumbered(book(1)), book(2)], gone(book(1)));
    expect(next.outbox).toEqual([del(renumbered(book(1)))]);
    expect(viewBooks(next)).toEqual([book(2)]);
    expect(next).toMatchObject({ held: [], removed: [], notices: [] });
  });

  it('folds what was queued since into the refused change', () => {
    const start = sending([book(1), book(2)], [note(book(1), 'first'), del(book(2))], {
      outbox: [note(book(1, { note: 'first' }), 'second'), add(book(2))],
    });
    const next = answer(start, [renumbered(book(1)), renumbered(book(2))], gone(book(1), book(2)));
    expect(next.outbox).toEqual([note(renumbered(book(1)), 'second')]);
    expect(viewBooks(next)).toEqual([{ ...renumbered(book(1)), note: 'second' }, renumbered(book(2))]);
    expect(next.removed).toEqual([]);
  });

  it('does not hold, or add anything twice, when the whole column was cleared', () => {
    const books = many(60);
    const next = answer(sending(books, books.map((b) => note(b, 'mine'))), books.map(renumbered), gone(...books));
    expect(next).toMatchObject({ held: [], removed: [] });
    expect(next.outbox).toEqual(books.map((b) => note(renumbered(b), 'mine')));
    expect(viewBooks(next)).toHaveLength(60);
  });

  it('lets untouched books claim their own rows first', () => {
    const one = book('a', { title: 'Twin' });
    const two = book('b', { title: 'Twin', copyCount: 2 });
    const start = sending([one, two], [{ op: 'set', id: one.id, was: { copyCount: 1 }, to: { copyCount: 2 } }]);
    const next = answer(start, [renumbered(one), renumbered(two)], gone(one));
    expect(next.removed).toEqual([]);
    expect(next.outbox).toEqual([{ op: 'set', id: renumbered(one).id, was: { copyCount: 1 }, to: { copyCount: 2 } }]);
    expect(viewBooks(next).map((b) => b.copyCount)).toEqual([2, 2]);
  });
});

describe('ids found on two rows', () => {
  const copy = book(1, { title: 'Made Up Other' });
  const split = renumbered(book(1));

  it('drops what was queued for one and says so once, naming the book as the phone had it', () => {
    const start = doc([book(1), book(2)], { outbox: [note(book(1), 'later'), note(book(2), 'kept')] });
    for (const over of [{ disputed: [book(1).id] }, { disputedAll: true }]) {
      const next = pull(start, [copy, split, book(2)], { mark: 1, ...over });
      expect(next.outbox.map((o) => o.id)).toEqual(over.disputedAll ? [] : [book(2).id]);
      expect(next.notices[0]).toEqual({ id: book(1).id, title: 'Made Up 1', kind: 'copied' });
    }
  });

  it('lets a queued add go on, under a new id where another book holds its own', () => {
    const start = doc([], { outbox: [add(book(1))] });
    const next = pull(start, [copy], { mark: 1, disputed: [book(1).id] });
    expect(next.outbox).toEqual([{ ...add(book(1)), id: 'owned:again:500:0' }]);
    expect(next.notices).toEqual([]);
    // not where the book is in the sheet already, on a row the phone had not seen
    expect(pull(start, [copy, split], { mark: 1, disputed: [book(1).id] }).outbox).toEqual([]);
    expect(pull(start, [], { mark: 1, disputed: [book(1).id] }).outbox).toEqual([add(book(1))]);
  });
});
