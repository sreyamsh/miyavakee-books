// Google Sheet sync and the rest of the app: imports, joining, backup, restore and reset.

import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openStore } from '../src/lib/db';
import { connect, FakeSheetServer, SECRET, syncNow } from './helpers/fakeSheetServer';
import { call, freshIndexedDB, importOf, makeEnv, mountReady, SEED } from './helpers/storeHarness';

let server: FakeSheetServer;

beforeEach(() => {
  freshIndexedDB();
  server = new FakeSheetServer().install();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function connected() {
  const hook = await mountReady(makeEnv());
  await connect(hook.result);
  return hook.result;
}

const titled = (title: string) => (r: { title: string }) => r.title === title;

describe('wishlist', () => {
  it('still shows the overlap with the library, hand-typed rows included', async () => {
    const result = await connected();
    expect(result.current.byId.get('wishlist:2')?.ownedMatches).toMatchObject([{ id: 'owned:english:1' }]);

    const typed = server.addByHand({ title: 'Pinocchio' });
    await syncNow(result);
    await call(() => result.current.applyImport(importOf('wishlist', [{ title: 'Pinocchio' }]), 'replace'));
    const wished = result.current.records.filter((r) => r.source === 'wishlist');
    expect(wished).toHaveLength(1);
    expect(wished[0].ownedMatches).toMatchObject([{ id: typed, kind: 'exact' }]);
    expect(result.current.sheet.pending).toBe(0);
  });
});

describe('library import', () => {
  it('gives new books fresh ids, so a later file cannot revive a deleted row', async () => {
    const result = await connected();
    const fileOf = (title: string) => importOf('library', [{ id: 'owned:import:2', title }]);
    await call(() => result.current.applyImport(fileOf('First Import'), 'merge'));
    await syncNow(result);
    const first = result.current.records.find(titled('First Import'))!;
    expect(first.id).toMatch(/^owned:user:/);
    await call(() => result.current.removeLibraryBook(first.id, first));
    await syncNow(result);

    const summary = await call(() => result.current.applyImport(fileOf('Second Import'), 'merge'));
    await syncNow(result);
    expect(summary).toMatchObject({ added: 1, updated: 0 });
    expect(server.books().some(titled('Second Import'))).toBe(true);
    expect(server.book(first.id)).toBeUndefined();
    expect(result.current.records.some(titled('First Import'))).toBe(false);
    expect(result.current.sheet.notices).toEqual([]);
  });

  it('merges into synced books, and refuses to replace them', async () => {
    const result = await connected();
    const file = importOf('library', [{ title: 'The Circus Ship', author: 'Chris Van Dusen', copyCount: 4 }]);
    await expect(call(() => result.current.applyImport(file, 'replace'))).rejects.toThrow(/Replace is off/);
    expect(result.current.sheet.pending).toBe(0);

    const summary = await call(() => result.current.applyImport(file, 'merge'));
    expect(summary).toMatchObject({ added: 0, updated: 1 });
    await syncNow(result);
    expect(server.book('owned:english:1')?.copyCount).toBe(4);
    expect(server.rows).toHaveLength(3);
  });
});

describe('joining', () => {
  it('sends only what was added or changed on a wiped phone', async () => {
    const env = makeEnv();
    const old = await mountReady(env);
    await connect(old.result);
    server.removeRow('owned:new:1');
    old.unmount();

    freshIndexedDB();
    const { result } = await mountReady(env);
    const mine = await call(() => result.current.addLibraryBook({ title: 'Added After The Wipe' }));
    const sent = server.requests.length;
    const plan = await connect(result);

    expect(plan.kind).toBe('join');
    const upload = server.requests.slice(sent).find((r) => r.batch?.ops.length);
    expect(upload?.batch?.ops.map((o) => o.id)).toEqual([mine.id]);
    expect(server.ids()).toEqual(['owned:telugu:1', 'owned:english:1', mine.id]);
    expect(result.current.sheet.removed).toEqual(['Grihabhangam']);
    expect(result.current.stats.owned).toBe(3);
  });
});

describe('backup and restore', () => {
  it('backs up the synced library without the passphrase or address', async () => {
    const env = makeEnv();
    const first = await mountReady(env);
    await connect(first.result);
    const typed = server.addByHand({ title: 'Typed Into The Sheet' });
    await syncNow(first.result);

    const json = first.result.current.exportBackupJson();
    expect(json).not.toContain(SECRET);
    expect(json).not.toContain('script.google.com');
    expect(json).not.toContain(server.sheetId);
    first.unmount();

    freshIndexedDB();
    const { result } = await mountReady(env);
    await call(() => result.current.restoreBackupJson(json));
    expect(result.current.sheet.mode).toBe('off');
    expect(result.current.byId.get(typed)?.title).toBe('Typed Into The Sheet');
    expect(result.current.stats.owned).toBe(4);
  });

  it('only adds back missing books while synced', async () => {
    const result = await connected();
    const keep = await call(() => result.current.addLibraryBook({ title: 'Keep Me' }));
    const lose = await call(() => result.current.addLibraryBook({ title: 'Lose Me' }));
    await syncNow(result);
    await call(() => result.current.markBought('wishlist:1'));
    const json = result.current.exportBackupJson();
    await call(() => result.current.markBought('wishlist:3'));
    await call(() => result.current.updateLibraryBook(keep.id, { note: 'newer' }));
    await call(() => result.current.removeLibraryBook(lose.id));
    await syncNow(result);

    const summary = await call(() => result.current.restoreBackupJson(json));

    expect(summary).toEqual({ added: 2, updated: 0, skipped: 0, warnings: [] });
    expect(result.current.fair.map((p) => p.recordId)).toEqual(['wishlist:1']);
    expect(result.current.sheet).toMatchObject({ mode: 'connected', pending: 1 });
    await syncNow(result);
    expect(server.book(lose.id)?.title).toBe('Lose Me');
    expect(server.book(keep.id)?.note).toBe('newer');
    expect(result.current.byId.get(keep.id)?.note).toBe('newer');
    expect(server.rows).toHaveLength(5);
  });
});

describe('restoring while a delete is not confirmed', () => {
  const id = 'owned:english:1';

  /** a book with two copies at the backup and five in the sheet now */
  async function changedSinceBackup() {
    const result = await connected();
    const json = result.current.exportBackupJson();
    await call(() => result.current.updateLibraryBook(id, { copyCount: 5 }));
    await syncNow(result);
    return { result, json };
  }

  it('brings the book back as it was deleted, not with the older values of the backup', async () => {
    const { result, json } = await changedSinceBackup();
    const offline = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await call(() => result.current.removeLibraryBook(id));
    await call(() => result.current.restoreBackupJson(json));
    offline.mockRestore();
    await syncNow(result);

    expect(server.book(id)?.copyCount).toBe(5);
    expect(result.current.byId.get(id)?.copyCount).toBe(5);
    expect(result.current.sheet).toMatchObject({ pending: 0, notices: [] });
  });

  it('does so too while the delete is on its way and the sheet then refuses it', async () => {
    const { result, json } = await changedSinceBackup();
    const release = server.hold();
    await call(() => result.current.removeLibraryBook(id));
    act(() => void result.current.sheet.syncNow());
    await waitFor(() => expect(server.requests.at(-1)?.batch?.ops[0]?.op).toBe('del'));
    await call(() => result.current.restoreBackupJson(json));
    server.edit(id, { genre: 'poetry' });
    release();
    await syncNow(result);

    expect(server.book(id)).toMatchObject({ copyCount: 5, genre: 'poetry' });
    expect(result.current.byId.get(id)?.copyCount).toBe(5);
    expect(result.current.sheet.pending).toBe(0);
  });
});

describe('restoring a backup made before connecting', () => {
  async function backedUp() {
    const hook = await mountReady(makeEnv());
    await call(() => hook.result.current.addLibraryBook({ title: 'Added Before' }));
    await call(() => hook.result.current.removeLibraryBook('owned:new:1'));
    const json = hook.result.current.exportBackupJson();
    await connect(hook.result);
    return { result: hook.result, json };
  }

  it('adds back a missing book that came with the app, and not one removed before it', async () => {
    const { result, json } = await backedUp();
    server.markDeleted('owned:english:1');
    await syncNow(result);
    await call(() => result.current.sheet.dismissRemoved());
    expect(result.current.byId.has('owned:english:1')).toBe(false);

    const summary = await call(() => result.current.restoreBackupJson(json));
    await syncNow(result);

    expect(summary).toEqual({ added: 1, updated: 0, skipped: 0, warnings: [] });
    expect(result.current.byId.get('owned:english:1')?.title).toBe('The Circus Ship');
    expect(server.book('owned:english:1')?.title).toBe('The Circus Ship');
    expect(result.current.byId.has('owned:new:1')).toBe(false);
    expect(result.current.stats.owned).toBe(3);
  });

  it('does not add a second copy of books whose ids changed in the sheet', async () => {
    const { result, json } = await backedUp();
    server.rows.forEach((row, i) => (row.book = { ...row.book, id: `owned:sheet:again-${i}`, note: 'edited since' }));
    await syncNow(result);
    expect(result.current.stats.owned).toBe(3);

    const summary = await call(() => result.current.restoreBackupJson(json));
    await syncNow(result);

    expect(summary).toMatchObject({ added: 0 });
    expect(summary.warnings).toEqual(['3 books are already in your library under a different ID, so they were not added again.']);
    expect(result.current.stats.owned).toBe(3);
    expect(server.rows).toHaveLength(3);
  });
});

describe('reset', () => {
  it('is refused while changes are waiting or held, and otherwise wipes the phone only', async () => {
    const result = await connected();
    const offline = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await call(() => result.current.addLibraryBook({ title: 'Not Sent Yet' }));
    await expect(call(() => result.current.resetToSeed())).rejects.toThrow(/not in the Google Sheet/);
    offline.mockRestore();
    await syncNow(result);

    const rows = server.rows;
    server.rows = [];
    await syncNow(result);
    await expect(call(() => result.current.resetToSeed())).rejects.toThrow(/not in the Google Sheet/);
    server.rows = rows;
    await syncNow(result);
    expect(result.current.sheet).toMatchObject({ held: [], atRisk: 0 });

    const sent = server.requests.length;
    await call(() => result.current.resetToSeed());
    expect(result.current.sheet).toMatchObject({ mode: 'off', error: null, lastSyncAt: null });
    expect(result.current.records).toHaveLength(SEED.records.length);
    expect(server.rows).toHaveLength(4);
    expect(server.requests).toHaveLength(sent);
    const { store, snapshot } = await openStore();
    store.close();
    expect(snapshot.sync).toBeUndefined();
    expect(snapshot.syncConfig).toBeUndefined();
  });

  it('is allowed while disconnected, changes waiting or not', async () => {
    const result = await connected();
    await call(() => result.current.sheet.disconnect());
    await call(() => result.current.addLibraryBook({ title: 'Never Sent' }));
    await call(() => result.current.resetToSeed());
    expect(result.current.sheet.mode).toBe('off');
    expect(result.current.records).toHaveLength(SEED.records.length);
    expect(server.rows).toHaveLength(3);
  });
});
