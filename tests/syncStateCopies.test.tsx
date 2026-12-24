// Google Sheet sync through the provider when a co-owner copies a row, id and all, to start a new book.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connect, FakeSheetServer, syncNow } from './helpers/fakeSheetServer';
import { call, freshIndexedDB, makeEnv, mountReady } from './helpers/storeHarness';

let server: FakeSheetServer;

beforeEach(() => {
  freshIndexedDB();
  server = new FakeSheetServer().install();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ID = 'owned:english:1';

async function connected() {
  const hook = await mountReady(makeEnv());
  await connect(hook.result);
  return hook.result;
}

const copied = { id: ID, title: 'The Circus Ship', kind: 'copied' };
const changedWhileEditing = /changed in the Google Sheet while you were editing/;

describe('a copied row', () => {
  it('gets no later edit when the answer of the sync that saw it was lost', async () => {
    const result = await connected();
    server.copyAbove(ID, { ageGroups: ['K'] });
    server.loseNextReply();
    await syncNow(result);
    await call(() => result.current.updateLibraryBook(ID, { copyCount: 3 }, result.current.byId.get(ID)));
    await syncNow(result);

    expect(server.books().filter((b) => b.title === 'The Circus Ship').map((b) => b.copyCount)).toEqual([2, 2]);
    expect(result.current.sheet).toMatchObject({ pending: 0, error: null });
    expect(result.current.sheet.notices).toMatchObject([copied]);
  });

  it('gets no save from an Edit sheet opened before the sync that gave it the id', async () => {
    const result = await connected();
    const seen = result.current.byId.get(ID)!;
    server.copyAbove(ID, { title: 'The Circus Ship, part two' });
    await syncNow(result);

    await expect(call(() => result.current.updateLibraryBook(ID, { copyCount: 3 }, seen))).rejects.toThrow(changedWhileEditing);
    await expect(call(() => result.current.removeLibraryBook(ID, seen))).rejects.toThrow(changedWhileEditing);
    expect(result.current.sheet).toMatchObject({ pending: 0, notices: [] });
  });

  it('gets no save even when the copy differs only in its age group', async () => {
    const result = await connected();
    const seen = result.current.byId.get(ID)!;
    server.copyAbove(ID, { ageGroups: ['K'] });
    await syncNow(result);

    await expect(call(() => result.current.updateLibraryBook(ID, { copyCount: 3 }, seen))).rejects.toThrow(changedWhileEditing);
    expect(server.books().map((b) => b.copyCount)).toEqual([1, 2, 2, 1]);
  });
});

describe('without a copy', () => {
  it('writes an unsent copies edit after the co-owner corrected the author', async () => {
    const result = await connected();
    await call(() => result.current.updateLibraryBook(ID, { copyCount: 3 }, result.current.byId.get(ID)));
    server.edit(ID, { author: 'Chris van Dusen' });
    await syncNow(result);

    expect(server.book(ID)).toMatchObject({ author: 'Chris van Dusen', copyCount: 3 });
    expect(result.current.byId.get(ID)).toMatchObject({ author: 'Chris van Dusen', copyCount: 3 });
    expect(result.current.sheet).toMatchObject({ pending: 0, notices: [] });
  });

  it('brings the same row back on Undo after an author edit and a delete', async () => {
    const result = await connected();
    await call(() => result.current.updateLibraryBook(ID, { author: 'C. Van Dusen' }, result.current.byId.get(ID)));
    const shown = result.current.byId.get(ID)!;
    await call(() => result.current.removeLibraryBook(ID, shown));
    await syncNow(result);
    await call(() => result.current.restoreLibraryBook(shown));
    await syncNow(result);

    expect(server.rows).toHaveLength(3);
    expect(server.book(ID)).toMatchObject({ author: 'C. Van Dusen', copyCount: 2 });
    expect(result.current.byId.get(ID)?.author).toBe('C. Van Dusen');
    expect(result.current.sheet).toMatchObject({ pending: 0, notices: [], removed: [] });
  });
});
