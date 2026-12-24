// Canonical books, the outbox, starting and sending batches, connect planning and the sanitizers.
// All books here are made up.

import { describe, expect, it } from 'vitest';
import seed from '../src/data/catalog.json';
import { applyOps, canonField, diffBooks, fieldsOf, sameBooks, toRecord, toSheetBook } from '../src/lib/sync/books';
import {
  atRiskCount,
  beginBatch,
  MAX_BATCH_OPS,
  planKind,
  queueOps,
  startSync,
  touch,
  unsentCount,
  viewBooks,
} from '../src/lib/sync/engine';
import { sanitizeConfig, sanitizeSyncDoc } from '../src/lib/sync/sanitize';
import { BOOK_FIELDS, type BookFields, type SheetBook, type SyncDoc, type SyncOp } from '../src/lib/sync/types';
import type { CatalogRecord } from '../src/types';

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

function doc(over: Partial<SyncDoc> = {}): SyncDoc {
  return { seq: 1, sheetId: 'sheet-1', base: [], inflight: null, outbox: [], held: [], removed: [], unread: [], notices: [], lastSyncAt: null, mark: 0, ...over };
}

describe('canonical form', () => {
  it.each([
    ['title', '  A\t\nmade   up ', 'A made up'],
    ['title', '   ', '(no title)'],
    ['title', 'x'.repeat(400), 'x'.repeat(300)],
    ['author', `${'a'.repeat(499)} b`, 'a'.repeat(499)],
    ['illustrator', null, ''],
    ['language', 'telugu', 'Telugu'],
    ['language', `ß${'x'.repeat(39)}`, `SS${'x'.repeat(38)}`],
    ['origin', undefined, 'sheet'],
    ['genre', 12, '12'],
    ['copyCount', 0, 1],
    ['copyCount', '2.9', 2],
    ['copyCount', 5000, 999],
    ['copyCount', 'two', 1],
    ['ageGroups', ['A', 'x', 'B', 'B'], ['B', 'A']],
    ['ageGroups', 'K,M', []],
  ] as const)('%s of %j', (field, input, expected) => {
    const once = canonField(field, input);
    expect(once).toEqual(expected);
    expect(canonField(field, once)).toEqual(once);
  });

  it('leaves every bundled owned book as it is', () => {
    const owned = (seed.records as unknown as CatalogRecord[]).filter((r) => r.source === 'owned');
    expect(owned.length).toBeGreaterThan(0);
    for (const r of owned) {
      expect(toSheetBook(r)).toEqual({ id: r.id, ...Object.fromEntries(BOOK_FIELDS.map((f) => [f, r[f]])) });
    }
  });

  it('round trips through a catalog record', () => {
    const b = book(1, { ageGroups: ['K', 'M'], copyCount: 3, author: 'Nobody', note: 'hard bound' });
    const record = toRecord(b);
    expect(record).toMatchObject({ source: 'owned', bookFormat: '', dupCount: 1, srNos: [], ownedMatches: [] });
    expect(toSheetBook(record)).toEqual(b);
    expect(Object.keys(toSheetBook(record))).toHaveLength(11);
  });
});

describe('lists of books', () => {
  it('applyOps upserts, merges when present and removes', () => {
    const before = [book(1), book(2)];
    const out = applyOps(before, [
      { op: 'set', id: 'owned:test:1', was: { note: '' }, to: { note: 'torn' } },
      { op: 'set', id: 'owned:test:9', was: { note: '' }, to: { note: 'lost' } },
      { op: 'del', id: 'owned:test:2', was: fieldsOf(book(2)) },
      { op: 'add', id: 'owned:test:3', book: fieldsOf(book(3)) },
      { op: 'add', id: 'owned:test:1', book: fieldsOf(book(1, { copyCount: 4 })) },
    ]);
    expect(out).toEqual([book(1, { copyCount: 4 }), book(3)]);
    expect(before).toEqual([book(1), book(2)]);
  });

  it('diffBooks describes the change with what was there before', () => {
    const before = [book(1, { ageGroups: ['K'] }), book(2), book(4, { ageGroups: ['M'] })];
    const after = [book(1, { ageGroups: ['K', 'M'], note: 'new' }), book(4, { ageGroups: ['M'] }), book(3)];
    const ops = diffBooks(before, after);
    expect(ops).toEqual([
      // `was` holds what changed and no more: the id says which book
      { op: 'set', id: 'owned:test:1', was: { ageGroups: ['K'], note: '' }, to: { ageGroups: ['K', 'M'], note: 'new' } },
      { op: 'add', id: 'owned:test:3', book: fieldsOf(book(3)) },
      { op: 'del', id: 'owned:test:2', was: fieldsOf(book(2)) },
    ]);
    expect(applyOps(before, ops)).toEqual(after);
  });

  it('sameBooks compares values, not identity', () => {
    const a = [book(1, { ageGroups: ['K'] }), book(2)];
    expect(sameBooks(a, [book(1, { ageGroups: ['K'] }), book(2)])).toBe(true);
    expect(sameBooks(a, [book(1, { ageGroups: ['M'] }), book(2)])).toBe(false);
    expect(sameBooks(a, [a[1], a[0]])).toBe(false);
    expect(sameBooks(a, [a[0]])).toBe(false);
  });
});

describe('queueOps keeps one op per book', () => {
  const ID = 'owned:test:1';
  const add = (over: Partial<BookFields> = {}): SyncOp => ({ op: 'add', id: ID, book: fieldsOf(book(1, over)) });
  const set = (was: Partial<BookFields>, to: Partial<BookFields>): SyncOp => ({ op: 'set', id: ID, was, to });
  const del = (over: Partial<BookFields> = {}, to?: Partial<BookFields>): SyncOp => ({
    op: 'del',
    id: ID,
    was: fieldsOf(book(1, over)),
    ...(to && { to }),
  });
  // a queued delete means the sheet still has the book
  const after = (queued: SyncOp | null, next: SyncOp) =>
    queueOps(doc({ base: queued?.op === 'del' ? [book(1)] : [], outbox: queued ? [queued] : [] }), [next]).outbox;

  it.each<[string, SyncOp | null, SyncOp, SyncOp[]]>([
    ['nothing + add', null, add(), [add()]],
    ['nothing + set', null, set({ note: '' }, { note: 'a' }), [set({ note: '' }, { note: 'a' })]],
    ['nothing + del', null, del(), [del()]],
    ['add + add', add(), add({ note: 'b' }), [add({ note: 'b' })]],
    ['add + set', add(), set({ note: '' }, { note: 'b' }), [add({ note: 'b' })]],
    ['add + del', add(), del(), []],
    ['set + add', set({ note: '' }, { note: 'a' }), add({ note: 'b' }), [add({ note: 'b' })]],
    [
      'set + set keeps the oldest was and the newest to',
      set({ note: '' }, { note: 'a' }),
      set({ note: 'a', copyCount: 1 }, { note: 'b', copyCount: 2 }),
      [set({ note: '', copyCount: 1 }, { note: 'b', copyCount: 2 })],
    ],
    [
      'set + set drops a field changed back',
      set({ note: '', copyCount: 1 }, { note: 'a', copyCount: 2 }),
      set({ note: 'a' }, { note: '' }),
      [set({ copyCount: 1 }, { copyCount: 2 })],
    ],
    ['set + set back to the start is nothing', set({ note: '' }, { note: 'a' }), set({ note: 'a' }, { note: '' }), []],
    ['set + del remembers the oldest values, and takes the edit along', set({ note: '' }, { note: 'a' }), del({ note: 'a', genre: 'x' }), [del({ genre: 'x' }, { note: 'a' })]],
    ['del + add is a set of what differs', del(), add({ note: 'b' }), [set({ note: '' }, { note: 'b' })]],
    ['del with an edit + add as the phone had it is that edit', del({}, { note: 'a' }), add({ note: 'a' }), [set({ note: '' }, { note: 'a' })]],
    ['del with an edit + add as it was before is nothing', del({}, { note: 'a' }), add(), []],
    [
      'set + set keeps the first title seen, through a change of title too',
      set({ title: 'Old', copyCount: 1 }, { copyCount: 2 }),
      set({ title: 'Old', note: '' }, { title: 'New', note: 'a' }),
      [set({ title: 'Old', copyCount: 1, note: '' }, { title: 'New', copyCount: 2, note: 'a' })],
    ],
    ['del + add of the same book is nothing', del({ ageGroups: ['K'] }), add({ ageGroups: ['K'] }), []],
    ['del + set keeps the delete', del(), set({ note: '' }, { note: 'a' }), [del()]],
    ['del + del keeps the delete', del(), del({ note: 'z' }), [del()]],
  ])('%s', (_name, queued, next, expected) => {
    expect(after(queued, next)).toEqual(expected);
  });

  it('bumps seq only when the outbox changes, and keeps the order', () => {
    const start = doc({ base: [book(1)], outbox: [del(), { op: 'add', id: 'owned:test:2', book: fieldsOf(book(2)) }] });
    expect(queueOps(start, [])).toBe(start);
    expect(queueOps(start, [del()])).toBe(start);
    const next = queueOps(start, [add({ note: 'back' })]);
    expect(next.seq).toBe(2);
    expect(next.outbox.map((o) => [o.id, o.op])).toEqual([[ID, 'set'], ['owned:test:2', 'add']]);
  });
});

describe('batches', () => {
  it('startSync sends everything as adds that may create the tab', () => {
    const started = startSync({ sheetId: 'sheet-1', batchId: 'b1', books: [book(1), book(2)] });
    expect(started).toEqual(
      doc({
        inflight: {
          id: 'b1',
          create: true,
          ops: [
            { op: 'add', id: 'owned:test:1', book: fieldsOf(book(1)) },
            { op: 'add', id: 'owned:test:2', book: fieldsOf(book(2)) },
          ],
        },
      }),
    );
    expect(viewBooks(started)).toEqual([book(1), book(2)]);
  });

  it('startSync keeps a given base, and splits a very large upload', () => {
    const joined = startSync({ sheetId: 'sheet-1', batchId: 'b1', books: [book(2)], base: [book(1)], seq: 7 });
    expect(joined).toMatchObject({ seq: 7, base: [book(1)], outbox: [] });
    expect(viewBooks(joined)).toEqual([book(1), book(2)]);

    const large = startSync({ sheetId: 'sheet-1', batchId: 'b1', books: many(MAX_BATCH_OPS + 2) });
    expect(large.inflight?.ops).toHaveLength(MAX_BATCH_OPS);
    expect(large.outbox).toHaveLength(2);
  });

  it('beginBatch moves the outbox into the one batch in flight', () => {
    let n = 0;
    const queued = queueOps(doc(), many(MAX_BATCH_OPS + 1).map((b) => ({ op: 'add', id: b.id, book: fieldsOf(b) })));
    const sending = beginBatch(queued, () => `b${++n}`);
    expect(sending.seq).toBe(queued.seq + 1);
    expect(sending.inflight).toMatchObject({ id: 'b1', create: false });
    expect(sending.inflight?.ops).toHaveLength(MAX_BATCH_OPS);
    expect(sending.outbox).toHaveLength(1);
    expect(beginBatch(sending, () => 'b2')).toBe(sending); // one at a time
  });

  it('beginBatch does nothing when held or empty', () => {
    const held = doc({ base: [book(1)], held: ['owned:test:1'], outbox: [{ op: 'add', id: 'owned:test:2', book: fieldsOf(book(2)) }] });
    expect(beginBatch(held, () => 'b')).toBe(held);
    const idle = doc();
    expect(beginBatch(idle, () => 'b')).toBe(idle);
  });

  it('counts each book once', () => {
    const d = doc({
      inflight: { id: 'b', create: false, ops: [{ op: 'add', id: 'owned:test:1', book: fieldsOf(book(1)) }] },
      outbox: [
        { op: 'set', id: 'owned:test:1', was: { note: '' }, to: { note: 'a' } },
        { op: 'del', id: 'owned:test:2', was: fieldsOf(book(2)) },
      ],
      held: ['owned:test:2', 'owned:test:3'],
    });
    expect(unsentCount(d)).toBe(2);
    expect(atRiskCount(d)).toBe(3);
    expect(touch(d)).toEqual({ ...d, seq: 2 });
  });
});

describe('planKind', () => {
  const ping = { sheetId: 'sheet-1', spreadsheet: 'Test Books', hasTab: true, rows: 50 };

  it('resumes the same sheet, joins a filled tab, otherwise uploads', () => {
    expect(planKind(doc(), ping, 800)).toBe('resume');
    expect(planKind(null, ping, 100)).toBe('join');
    expect(planKind(null, ping, 101)).toBe('upload');
    expect(planKind(doc({ sheetId: 'other' }), ping, 60)).toBe('join');
    expect(planKind(doc(), { ...ping, rows: 0 }, 0)).toBe('upload');
    expect(planKind(doc(), { ...ping, hasTab: false }, 0)).toBe('upload');
  });

  it('resumes a first upload that was never answered, though the tab is still empty', () => {
    const uploading = doc({ inflight: { id: 'b1', create: true, ops: [] } });
    expect(planKind(uploading, { ...ping, rows: 0 }, 0)).toBe('resume');
    expect(planKind(uploading, { ...ping, hasTab: false, rows: 0 }, 0)).toBe('resume');
    expect(planKind(uploading, { ...ping, sheetId: 'other', rows: 0 }, 0)).toBe('upload');
    expect(planKind(doc({ inflight: { id: 'b1', create: false, ops: [] } }), { ...ping, rows: 0 }, 0)).toBe('upload');
  });
});

describe('sanitizers', () => {
  it('refuses what is not a sync document or a connection', () => {
    for (const raw of [undefined, null, 'x', 5, [], {}, { sheetId: '' }, { sheetId: 4 }]) {
      expect(sanitizeSyncDoc(raw)).toBeUndefined();
    }
    for (const raw of [undefined, null, 'x', {}, { url: 'u' }, { url: '', secret: 's' }, { url: 'u', secret: 9 }]) {
      expect(sanitizeConfig(raw)).toBeUndefined();
    }
    expect(sanitizeConfig({ url: 'u', secret: 's', extra: 1 })).toEqual({ url: 'u', secret: 's' });
  });

  it('defaults missing parts', () => {
    expect(sanitizeSyncDoc({ sheetId: 'sheet-1' })).toEqual(doc({ seq: 0 }));
  });

  it('keeps a complete document unchanged', () => {
    const full = doc({
      seq: 9,
      base: [book(1, { ageGroups: ['K'] })],
      inflight: { id: 'b1', create: true, ops: [{ op: 'add', id: 'owned:test:2', book: fieldsOf(book(2)) }] },
      outbox: [
        { op: 'set', id: 'owned:test:1', was: { copyCount: 1 }, to: { copyCount: 2 } },
        { op: 'del', id: 'owned:test:3', was: fieldsOf(book(3)) },
      ],
      held: ['owned:test:4'],
      removed: [book(5)],
      unread: [{ id: 'owned:test:1', field: 'ageGroups', text: '10+' }],
      notices: [
        { id: 'owned:test:1', title: 'Made Up 1', kind: 'field', field: 'note', mine: 'a', sheet: 'b' },
        { id: '', title: '', kind: 'field', sheet: 'and 3 more differences' },
      ],
      lastSyncAt: 1_700_000_000_000,
    });
    expect(sanitizeSyncDoc(structuredClone(full))).toEqual(full);
  });

  it('drops bad books, ops and entries without failing', () => {
    const clean = sanitizeSyncDoc({
      sheetId: 'sheet-1',
      base: [book(1), { ...book(2), id: 'fair:2' }, { ...book(3), title: 7 }, { id: 'owned:test:4' }, null],
      inflight: { id: '', create: true, ops: [] },
      outbox: [
        { op: 'move', id: 'owned:test:1' },
        { op: 'add', id: 'owned:test:1' },
        { op: 'set', id: 'owned:test:1', was: {}, to: { note: 'a' } },
        { op: 'set', id: 'owned:test:1', was: {}, to: {} },
        { op: 'set', id: 'owned:test:1', was: { note: '' }, to: { note: 'a', junk: 1 } },
        { op: 'del', id: 'owned:test:5', was: { title: 'part' } },
      ],
      held: ['owned:test:1', 3, 'x'],
      removed: 'no',
      unread: [{ id: 'owned:test:1', field: 'title2', text: '' }],
      notices: [{ id: 'owned:test:1', title: '', kind: 'other' }],
      lastSyncAt: 'yesterday',
    });
    expect(clean).toEqual(
      doc({
        seq: 0,
        base: [book(1)],
        outbox: [{ op: 'set', id: 'owned:test:1', was: { note: '' }, to: { note: 'a' } }],
        held: ['owned:test:1'],
      }),
    );
  });
});
