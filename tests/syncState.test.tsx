// Google Sheet sync through the provider: connecting, the runner and its triggers.

import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openStore } from '../src/lib/db';
import { connect, FakeSheetServer, SCRIPT_URL, SECRET, syncNow } from './helpers/fakeSheetServer';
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

async function stored() {
  const { store, snapshot } = await openStore();
  store.close();
  return snapshot;
}

const goOffline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
const comeBack = () => act(() => void document.dispatchEvent(new Event('visibilitychange')));
const networkBack = () => act(() => void window.dispatchEvent(new Event('online')));

describe('connecting', () => {
  it('uploads the library as it is on the phone, ids kept', async () => {
    const env = makeEnv();
    const { result } = await mountReady(env);
    expect(result.current.sheet.mode).toBe('off');
    await call(() => result.current.addLibraryBook({ title: 'My Own Book' }));
    await call(() => result.current.updateLibraryBook('owned:english:1', { copyCount: 3 }));
    await call(() => result.current.removeLibraryBook('owned:new:1'));
    const before = result.current.records;

    const plan = await connect(result);

    expect(plan).toMatchObject({ kind: 'upload', books: 3, config: { url: SCRIPT_URL, secret: SECRET } });
    expect(server.ids()).toEqual(['owned:telugu:1', 'owned:english:1', 'owned:user:id1']);
    expect(server.book('owned:english:1')?.copyCount).toBe(3);
    expect(result.current.sheet).toMatchObject({ mode: 'connected', error: null, pending: 0, lastSyncAt: env.now() });
    expect(result.current.records.map((r) => r.id).sort()).toEqual(before.map((r) => r.id).sort());
    expect(result.current.stats.owned).toBe(3);
    const snap = await stored();
    expect(snap.sync?.base).toHaveLength(3);
    expect(snap.syncConfig).toEqual({ url: SCRIPT_URL, secret: SECRET });
  });

  it('does not rebuild the catalog for a sync that changed nothing', async () => {
    const { result } = await mountReady(makeEnv());
    await connect(result);
    const { records, index } = result.current;
    await syncNow(result);
    expect(result.current.records).toBe(records);
    expect(result.current.index).toBe(index);
  });

  it('changes nothing on a wrong passphrase, and refuses when nothing can be saved', async () => {
    const first = await mountReady(makeEnv());
    const wrong = await call(() => first.result.current.sheet.check(SCRIPT_URL, 'not it'));
    expect(wrong).toEqual({ ok: false, reason: 'wrong-passphrase' });
    expect(first.result.current.sheet.mode).toBe('off');
    first.unmount();

    vi.stubGlobal('indexedDB', undefined);
    const { result } = await mountReady(makeEnv());
    const checked = await call(() => result.current.sheet.check(`  ${SCRIPT_URL} `, ` ${SECRET} `));
    if (!checked.ok) throw new Error(checked.reason);
    await expect(call(() => result.current.sheet.connect(checked.value))).rejects.toThrow(/cannot save/);
    expect(result.current.sheet.mode).toBe('off');
    expect(server.requests.every((r) => r.action === 'ping')).toBe(true);
  });
});

describe('the runner', () => {
  it('resends the same batch after a lost reply, without duplicates', async () => {
    const { result } = await mountReady(makeEnv());
    await connect(result);
    await call(() => result.current.addLibraryBook({ title: 'Once Only' }));
    server.loseNextReply();
    await syncNow(result);
    expect(result.current.sheet).toMatchObject({ error: { reason: 'unreachable' }, pending: 1, syncing: false });

    await syncNow(result);
    expect(result.current.sheet).toMatchObject({ error: null, pending: 0 });
    expect(server.books().filter((b) => b.title === 'Once Only')).toHaveLength(1);
    const batches = server.requests.flatMap((r) => (r.batch?.ops[0]?.id === 'owned:user:id2' ? [r.batch.id] : []));
    expect(batches).toHaveLength(2);
    expect(batches[0]).toBe(batches[1]);
    expect(result.current.records.filter((r) => r.title === 'Once Only')).toHaveLength(1);
  });

  it('keeps an edit made while a batch is in flight and sends it next', async () => {
    const { result } = await mountReady(makeEnv());
    await connect(result);
    await call(() => result.current.updateLibraryBook('owned:english:1', { copyCount: 3 }));
    const release = server.hold();
    act(() => void result.current.sheet.syncNow());
    await waitFor(() => expect(server.requests.at(-1)?.batch?.ops).toHaveLength(1));
    expect(result.current.sheet.syncing).toBe(true);
    await call(() => result.current.updateLibraryBook('owned:english:1', { copyCount: 4 }));

    release();
    await syncNow(result);
    expect(server.book('owned:english:1')?.copyCount).toBe(4);
    expect(result.current.byId.get('owned:english:1')?.copyCount).toBe(4);
    expect(result.current.sheet).toMatchObject({ pending: 0, notices: [], syncing: false });
  });

  it('keeps offline changes across a reload and sends them when the network returns', async () => {
    const env = makeEnv();
    const first = await mountReady(env);
    await connect(first.result);
    const offline = goOffline();
    await call(() => first.result.current.updateLibraryBook('owned:telugu:1', { note: 'signed' }));
    const sent = server.requests.length;
    await syncNow(first.result);
    expect(first.result.current.sheet).toMatchObject({ error: { reason: 'offline' }, pending: 1 });
    first.unmount();

    const { result } = await mountReady(env);
    expect(result.current.sheet).toMatchObject({ mode: 'connected', pending: 1 });
    expect(result.current.byId.get('owned:telugu:1')?.note).toBe('signed');
    expect(server.requests).toHaveLength(sent);

    offline.mockRestore();
    networkBack();
    await waitFor(() => expect(result.current.sheet.pending).toBe(0));
    expect(server.book('owned:telugu:1')?.note).toBe('signed');
    expect(result.current.sheet.error).toBeNull();
  });

  it('syncs on open, on return to the app and 3 seconds after an edit', async () => {
    const env = makeEnv();
    const first = await mountReady(env);
    await connect(first.result);
    first.unmount();
    let sent = server.requests.length;

    const { result } = await mountReady(env);
    await waitFor(() => expect(server.requests).toHaveLength(sent + 1));
    await waitFor(() => expect(result.current.sheet.syncing).toBe(false));
    comeBack();
    await waitFor(() => expect(server.requests).toHaveLength(sent + 2));
    await waitFor(() => expect(result.current.sheet.syncing).toBe(false));
    sent += 2;

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await call(() => result.current.updateLibraryBook('owned:telugu:1', { copyCount: 2 }));
    await act(() => vi.advanceTimersByTimeAsync(2999));
    expect(server.requests).toHaveLength(sent);
    expect(result.current.sheet.syncing).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(1));
    vi.useRealTimers();
    await waitFor(() => expect(result.current.sheet.pending).toBe(0));
    expect(server.book('owned:telugu:1')?.copyCount).toBe(2);
  });
});

describe('on a slow connection', () => {
  it('still sends a change made during the last request of a run', async () => {
    const { result } = await mountReady(makeEnv());
    await connect(result);
    const syncRequests = () => server.requests.filter((r) => r.action === 'sync').length;
    const sent = syncRequests();

    let release = server.hold();
    await call(() => result.current.updateLibraryBook('owned:english:1', { copyCount: 2 }));
    let run = Promise.resolve();
    act(() => {
      run = result.current.sheet.syncNow();
    });
    // a change during each of the three requests one run may make
    for (let pass = 1; pass <= 3; pass++) {
      await waitFor(() => expect(syncRequests()).toBe(sent + pass));
      if (pass === 3) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      await call(() => result.current.updateLibraryBook('owned:english:1', { copyCount: 2 + pass }));
      // the edit timer fires while the last request is still out, as on a slow connection
      if (pass === 3) await act(() => vi.advanceTimersByTimeAsync(3000));
      release();
      release = server.hold();
    }
    release();
    await act(() => run);
    expect(result.current.sheet.pending).toBe(1);

    await act(() => vi.advanceTimersByTimeAsync(3000));
    vi.useRealTimers();
    await waitFor(() => expect(result.current.sheet.pending).toBe(0));
    expect(server.book('owned:english:1')?.copyCount).toBe(5);
  });
});

describe('disconnected and never connected', () => {
  it('erases the passphrase on disconnect and sends the queue on connecting again', async () => {
    const { result } = await mountReady(makeEnv());
    await connect(result);
    await call(() => result.current.sheet.disconnect());
    expect(result.current.sheet.mode).toBe('paused');
    const snap = await stored();
    expect(snap.syncConfig).toBeUndefined();
    expect(JSON.stringify(snap)).not.toContain(SECRET);
    expect(snap.sync?.base).toHaveLength(3);

    const sent = server.requests.length;
    await call(() => result.current.updateLibraryBook('owned:english:1', { note: 'while away' }));
    comeBack();
    networkBack();
    await syncNow(result);
    expect(server.requests).toHaveLength(sent);
    expect(result.current.sheet).toMatchObject({ mode: 'paused', pending: 1 });
    expect(result.current.byId.get('owned:english:1')?.note).toBe('while away');

    const plan = await connect(result);
    expect(plan.kind).toBe('resume');
    expect(server.book('owned:english:1')?.note).toBe('while away');
    expect(server.rows).toHaveLength(3);
    expect(result.current.sheet).toMatchObject({ mode: 'connected', pending: 0 });
  });

  it('finishes a first upload still on its way when connected again, undoing nothing', async () => {
    const { result } = await mountReady(makeEnv());
    const release = server.hold();
    const connectNow = async () => {
      const checked = await call(() => result.current.sheet.check(SCRIPT_URL, SECRET));
      if (!checked.ok) throw new Error(checked.reason);
      await call(() => result.current.sheet.connect(checked.value));
      return checked.value.kind;
    };
    expect(await connectNow()).toBe('upload');
    await waitFor(() => expect(server.requests.at(-1)?.batch?.ops).toHaveLength(3));

    await call(() => result.current.removeLibraryBook('owned:english:1'));
    await call(() => result.current.updateLibraryBook('owned:telugu:1', { copyCount: 5 }));
    await call(() => result.current.sheet.disconnect());
    const again = await connectNow();

    release();
    await syncNow(result);
    expect(server.ids()).toEqual(['owned:telugu:1', 'owned:new:1']);
    expect(server.book('owned:telugu:1')?.copyCount).toBe(5);
    expect(result.current.byId.has('owned:english:1')).toBe(false);
    expect(result.current.sheet).toMatchObject({ pending: 0, notices: [], removed: [] });
    expect(again).toBe('resume');
  });

  it('behaves as before when never connected, and makes no network call', async () => {
    const { result } = await mountReady(makeEnv());
    await call(() => result.current.updateLibraryBook('owned:english:1', { note: 'mine' }));
    await call(() => result.current.removeLibraryBook('owned:new:1'));
    comeBack();
    networkBack();
    await syncNow(result);
    expect(server.fetch).not.toHaveBeenCalled();
    expect(result.current.sheet).toMatchObject({ mode: 'off', error: null, pending: 0, atRisk: 0 });
    const { overlay } = JSON.parse(result.current.exportBackupJson());
    expect(overlay).toEqual({
      added: [],
      overrides: { 'owned:english:1': { note: 'mine' } },
      removed: ['owned:new:1'],
      replaced: { owned: false, wishlist: false },
    });
    const snap = await stored();
    expect(snap.sync).toBeUndefined();
    expect(snap.syncConfig).toBeUndefined();
  });
});

describe('two open copies of the app', () => {
  it('does not let the second one write over what the first one queued', async () => {
    const env = makeEnv();
    const a = await mountReady(env);
    await connect(a.result);
    const offline = goOffline();
    const b = await mountReady(env);

    await call(() => a.result.current.updateLibraryBook('owned:telugu:1', { note: 'from A' }));
    await call(() => b.result.current.updateLibraryBook('owned:english:1', { note: 'from B' }));
    expect(b.result.current.byId.get('owned:telugu:1')?.note).toBe('from A');
    expect(b.result.current.sheet.pending).toBe(2);

    offline.mockRestore();
    await syncNow(b.result);
    expect(server.book('owned:telugu:1')?.note).toBe('from A');
    expect(server.book('owned:english:1')?.note).toBe('from B');
  });

  it('catches up without starting a sync of its own', async () => {
    const env = makeEnv();
    const a = await mountReady(env);
    await connect(a.result);
    const b = await mountReady(env);
    await syncNow(b.result);
    await syncNow(a.result);
    const sent = server.requests.length;

    await call(() => b.result.current.markBought('wishlist:1'));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(server.requests).toHaveLength(sent);
    expect(b.result.current.sheet.syncing).toBe(false);
  });
});
