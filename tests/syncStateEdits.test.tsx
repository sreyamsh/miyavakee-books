// Google Sheet sync through the provider: edits against a moving sheet, undo, and what comes back.

import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connect, FakeSheetServer, syncNow } from './helpers/fakeSheetServer';
import { call, freshIndexedDB, makeEnv, mountReady } from './helpers/storeHarness';

let server: FakeSheetServer;

beforeEach(() => {
  freshIndexedDB();
  server = new FakeSheetServer().install();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A real tick for IndexedDB and React, usable while setTimeout is faked. */
const tick = () =>
  act(
    () =>
      new Promise<void>((resolve) => {
        const id = setInterval(() => {
          clearInterval(id);
          resolve();
        }, 1);
      }),
  );

async function connected() {
  const hook = await mountReady(makeEnv());
  await connect(hook.result);
  return hook.result;
}

const overlayOf = (json: string) => JSON.parse(json).overlay;

const changedWhileEditing = /changed in the Google Sheet while you were editing, so your change was not saved/;

describe('a sync landing while a sheet is open', () => {
  it.each([
    ['the same field', { copyCount: 5 }],
    ['another field', { publisher: 'Made Up Press' }],
    ['the title', { title: 'The Circus Ship, Again' }],
  ])('refuses a save when the sheet changed %s meanwhile', async (_what, patch) => {
    const result = await connected();
    const seen = result.current.byId.get('owned:english:1')!;
    server.edit(seen.id, patch);
    await syncNow(result);

    await expect(call(() => result.current.updateLibraryBook(seen.id, { copyCount: 3 }, seen))).rejects.toThrow(changedWhileEditing);
    expect(result.current.sheet).toMatchObject({ pending: 0, notices: [] });
    expect(server.book(seen.id)).toMatchObject(patch);

    // opened again, on the book as it is now, the same change goes through
    const fresh = result.current.byId.get(seen.id)!;
    await call(() => result.current.updateLibraryBook(seen.id, { note: 'signed' }, fresh));
    await syncNow(result);
    expect(server.book(seen.id)).toMatchObject({ ...patch, note: 'signed' });
    expect(result.current.sheet).toMatchObject({ pending: 0, notices: [] });
  });

  it('refuses a delete of a book that changed since the delete was asked for', async () => {
    const result = await connected();
    const seen = result.current.byId.get('owned:telugu:1')!;
    server.edit(seen.id, { note: 'just typed' });
    await syncNow(result);

    await expect(call(() => result.current.removeLibraryBook(seen.id, seen))).rejects.toThrow(changedWhileEditing);
    expect(result.current.byId.get(seen.id)?.note).toBe('just typed');
    expect(result.current.sheet).toMatchObject({ pending: 0, notices: [] });
  });
});

describe('a change the sheet made before the phone heard of it', () => {
  it('turns a change to the same field into a conflict instead of overwriting', async () => {
    const result = await connected();
    const seen = result.current.byId.get('owned:english:1')!;
    server.edit(seen.id, { copyCount: 5 });
    await call(() => result.current.updateLibraryBook(seen.id, { copyCount: 3 }, seen));
    await syncNow(result);

    expect(server.book(seen.id)?.copyCount).toBe(5);
    expect(result.current.byId.get(seen.id)?.copyCount).toBe(5);
    expect(result.current.sheet.notices).toEqual([
      { id: seen.id, title: 'The Circus Ship', kind: 'field', field: 'copyCount', mine: '3', sheet: '5' },
    ]);
    await call(() => result.current.sheet.dismissNotices());
    expect(result.current.sheet.notices).toEqual([]);
  });

  it('keeps both sides of changes to different fields, a corrected title among them', async () => {
    const result = await connected();
    const seen = result.current.byId.get('owned:english:1')!;
    server.edit(seen.id, { title: 'The Circus Ship.', publisher: 'Made Up Press' });
    await call(() => result.current.updateLibraryBook(seen.id, { note: 'signed' }, seen));
    await syncNow(result);

    expect(server.book(seen.id)).toMatchObject({ title: 'The Circus Ship.', publisher: 'Made Up Press', note: 'signed' });
    expect(result.current.sheet).toMatchObject({ notices: [], pending: 0 });
  });

  it('does not delete a book that changed', async () => {
    const result = await connected();
    const seen = result.current.byId.get('owned:telugu:1')!;
    server.edit(seen.id, { note: 'just typed' });
    await call(() => result.current.removeLibraryBook(seen.id, seen));
    expect(result.current.byId.has(seen.id)).toBe(false);
    await syncNow(result);

    expect(server.book(seen.id)?.note).toBe('just typed');
    expect(result.current.byId.get(seen.id)?.note).toBe('just typed');
    expect(result.current.sheet.notices).toMatchObject([{ id: seen.id, kind: 'kept' }]);
  });
});

describe('rows that change under a queued change', () => {
  const ID = 'owned:english:1';
  /** the co-owner clears the id of a row and edits a cell; the script gives the row a new one */
  const clearId = (patch: { note: string }) => {
    server.edit(ID, patch);
    const row = server.rows.find((r) => r.book.id === ID)!;
    row.book = { ...row.book, id: 'owned:sheet:again' };
  };

  it('takes an edit and then a delete to the row under its new id', async () => {
    const result = await connected();
    const book = result.current.byId.get(ID)!;
    clearId({ note: 'torn' });
    await call(() => result.current.updateLibraryBook(ID, { copyCount: 3 }, book));
    await syncNow(result);
    await syncNow(result);

    expect(server.book('owned:sheet:again')).toMatchObject({ copyCount: 3, note: 'torn' });
    expect(result.current.sheet).toMatchObject({ pending: 0, notices: [], removed: [] });
    expect(result.current.stats.owned).toBe(3);
  });

  it('says that a delete did not happen, instead of the book quietly coming back', async () => {
    const result = await connected();
    const book = result.current.byId.get(ID)!;
    clearId({ note: 'torn' });
    await call(() => result.current.removeLibraryBook(ID, book));
    await syncNow(result);
    await syncNow(result);

    expect(server.books()).toHaveLength(3);
    expect(result.current.byId.get('owned:sheet:again')?.note).toBe('torn');
    expect(result.current.sheet).toMatchObject({ notices: [{ kind: 'kept', title: 'The Circus Ship' }], removed: [] });
  });

  it('deletes the one row, not a copy of it made meanwhile', async () => {
    const result = await connected();
    const book = result.current.byId.get(ID)!;
    server.rows.push({ book: { ...server.book(ID)!, id: 'owned:sheet:copy' }, deleted: false });
    await call(() => result.current.removeLibraryBook(ID, book));
    await syncNow(result);
    await syncNow(result);

    expect(server.ids()).toContain('owned:sheet:copy');
    expect(server.ids()).not.toContain(ID);
    expect(result.current.byId.has('owned:sheet:copy')).toBe(true);
    expect(result.current.sheet).toMatchObject({ pending: 0, notices: [] });
  });
});

describe('a book that leaves while its edit sheet is open', () => {
  it('says that the change was not saved, and where to put the book back', async () => {
    const result = await connected();
    const seen = result.current.byId.get('owned:english:1')!;
    server.markDeleted(seen.id);
    await syncNow(result);

    await expect(call(() => result.current.updateLibraryBook(seen.id, { note: 'signed' }, seen))).rejects.toThrow(
      /your change was not saved.*put it back on the Backup tab/,
    );
    expect(result.current.sheet).toMatchObject({ pending: 0, removed: ['The Circus Ship'] });
  });
});

describe('undo', () => {
  it('cancels an unsent delete, and revives a sent one under the same id', async () => {
    const result = await connected();
    const book = result.current.byId.get('owned:english:1')!;
    await call(() => result.current.removeLibraryBook(book.id, book));
    const back = await call(() => result.current.restoreLibraryBook(book));
    expect(back.id).toBe(book.id);
    expect(result.current.sheet.pending).toBe(0);
    expect(result.current.byId.has(book.id)).toBe(true);

    await call(() => result.current.removeLibraryBook(book.id, book));
    await syncNow(result);
    expect(server.book(book.id)).toBeUndefined();
    await call(() => result.current.restoreLibraryBook(book));
    await syncNow(result);
    expect(server.book(book.id)).toMatchObject({ title: book.title, copyCount: 2 });
    expect(server.rows).toHaveLength(3);
    expect(result.current.sheet).toMatchObject({ pending: 0, notices: [] });
  });

  it('brings back an edited bundled book and an added one without a sheet', async () => {
    const { result } = await mountReady(makeEnv());
    await call(() => result.current.updateLibraryBook('owned:english:1', { note: 'edited' }));
    const bundled = result.current.byId.get('owned:english:1')!;
    const mine = await call(() => result.current.addLibraryBook({ title: 'Mine' }));
    await call(() => result.current.removeLibraryBook(bundled.id, bundled));
    await call(() => result.current.removeLibraryBook(mine.id, mine));

    await call(() => result.current.restoreLibraryBook(bundled));
    await call(() => result.current.restoreLibraryBook(mine));
    expect(result.current.byId.get(bundled.id)).toEqual(bundled);
    expect(result.current.byId.get(mine.id)).toEqual(mine);
    const overlay = overlayOf(result.current.exportBackupJson());
    expect(overlay.removed).toEqual([]);
    expect(overlay.overrides).toEqual({ 'owned:english:1': { note: 'edited' } });
    expect(overlay.added.map((r: { id: string }) => r.id)).toEqual([mine.id]);

    const records = result.current.records;
    await call(() => result.current.restoreLibraryBook(mine)); // already there
    expect(result.current.records).toBe(records);
    expect(server.fetch).not.toHaveBeenCalled();
  });
});

describe('what comes back from the sheet', () => {
  it('shows hand edits, hand-typed rows and deletions', async () => {
    const result = await connected();
    server.edit('owned:telugu:1', { title: 'A New Title' });
    const typed = server.addByHand({ title: 'Typed Into The Sheet', author: 'Someone', ageGroups: ['K'] });
    server.markDeleted('owned:new:1');
    await syncNow(result);

    expect(result.current.byId.get('owned:telugu:1')?.title).toBe('A New Title');
    expect(result.current.byId.get(typed)).toMatchObject({ source: 'owned', author: 'Someone', origin: 'sheet' });
    expect(result.current.byId.has('owned:new:1')).toBe(false);
    expect(result.current.stats.owned).toBe(3);
    expect(result.current.index.records).toBe(result.current.records);
    expect(result.current.sheet.removed).toEqual(['Grihabhangam']);
  });

  it('lists a vanished book and puts it back', async () => {
    const result = await connected();
    server.removeRow('owned:new:1');
    await syncNow(result);
    expect(result.current.sheet.removed).toEqual(['Grihabhangam']);
    expect(result.current.byId.has('owned:new:1')).toBe(false);

    await call(() => result.current.sheet.putBackRemoved());
    await syncNow(result);
    expect(server.book('owned:new:1')?.title).toBe('Grihabhangam');
    expect(result.current.byId.has('owned:new:1')).toBe(true);
    expect(result.current.sheet).toMatchObject({ removed: [], pending: 0 });

    server.markDeleted('owned:new:1');
    await syncNow(result);
    await call(() => result.current.sheet.dismissRemoved());
    expect(result.current.sheet.removed).toEqual([]);
    expect(result.current.byId.has('owned:new:1')).toBe(false);
  });
});

describe('safety stop', () => {
  async function emptied() {
    const result = await connected();
    server.rows = [];
    await syncNow(result);
    expect(result.current.sheet.held).toEqual(['Nene Buddigane Unta', 'The Circus Ship', 'Grihabhangam']);
    expect(result.current.sheet).toMatchObject({ atRisk: 3, pending: 0, removed: [] });
    expect(result.current.stats.owned).toBe(3);
    return result;
  }

  it('puts the held books back in the sheet', async () => {
    const result = await emptied();
    await call(() => result.current.sheet.keepHeld());
    await syncNow(result);
    expect(server.ids()).toEqual(['owned:telugu:1', 'owned:english:1', 'owned:new:1']);
    expect(result.current.sheet).toMatchObject({ held: [], pending: 0, atRisk: 0 });
    expect(result.current.stats.owned).toBe(3);
  });

  it('removes the held books from the phone', async () => {
    const result = await emptied();
    await call(() => result.current.sheet.removeHeld());
    await syncNow(result);
    expect(server.rows).toEqual([]);
    expect(result.current.sheet).toMatchObject({ held: [], atRisk: 0 });
    expect(result.current.stats.owned).toBe(0);
  });

  it('does not keep asking the sheet because an edit is waiting', async () => {
    const result = await emptied();
    const sent = server.requests.length;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await call(() => result.current.updateLibraryBook('owned:english:1', { note: 'held edit' }));
    await act(() => vi.advanceTimersByTimeAsync(3000));
    // waitFor() needs real timeouts, so wait for the storage and the request by hand
    for (let i = 0; i < 1000 && (server.requests.length === sent || result.current.sheet.syncing); i++) {
      await tick();
    }
    expect(server.requests).toHaveLength(sent + 1);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    for (let i = 0; i < 50; i++) await tick();
    expect(server.requests).toHaveLength(sent + 1);
    expect(server.requests.at(-1)?.batch).toBeNull();
    expect(result.current.sheet).toMatchObject({ pending: 1, atRisk: 3 });
  });
});
