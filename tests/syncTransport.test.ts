// The calls to the sheet script, against a stubbed fetch. The address, passphrase and books are made up.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { pingScript, sendSync, SYNC_MESSAGES } from '../src/lib/sync/transport';
import type { SheetBook, SyncBatch } from '../src/lib/sync/types';

const URL_OK = 'https://script.google.com/macros/s/made_up-Deployment123/exec';
const CONFIG = { url: URL_OK, secret: 'made-up-passphrase' };

const BOOK: SheetBook = {
  id: 'owned:test:1',
  title: 'Made Up 1',
  author: '',
  illustrator: '',
  publisher: '',
  language: 'English',
  ageGroups: ['K'],
  genre: '',
  copyCount: 2,
  note: '',
  origin: 'user',
};

const PING = { ok: true, v: 1, sheetId: 'sheet-1', spreadsheet: 'Test Books', hasTab: false, rows: 0 };
const SYNC = { ok: true, v: 1, sheetId: 'sheet-1', books: [BOOK], unread: [], conflicts: [], more: 0 };
const BATCH: SyncBatch = { id: 'b1', create: true, ops: [] };
const BODY = { sheetId: 'sheet-1', batch: BATCH, mark: 0 };

function answer(reply: unknown) {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(typeof reply === 'string' ? reply : JSON.stringify(reply)));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the request', () => {
  it('is a CORS-simple POST with the passphrase in the body only and no cookies', async () => {
    const fetchMock = answer(SYNC);
    const extra = { ...BODY, config: CONFIG };
    await sendSync({ url: `  ${URL_OK} `, secret: ' made-up-passphrase ' }, extra);
    const [address, init] = fetchMock.mock.calls[0];
    expect(address).toBe(URL_OK);
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'follow' });
    expect(init.headers).toEqual({ 'Content-Type': 'text/plain;charset=utf-8' });
    expect(JSON.parse(init.body as string)).toEqual({ v: 1, action: 'sync', secret: 'made-up-passphrase', sheetId: 'sheet-1', batch: BATCH, mark: 0 });
  });

  it('pings with nothing but the passphrase', async () => {
    const fetchMock = answer(PING);
    expect(await pingScript(CONFIG)).toEqual({ ok: true, value: { sheetId: 'sheet-1', spreadsheet: 'Test Books', hasTab: false, rows: 0 } });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({ v: 1, action: 'ping', secret: 'made-up-passphrase' });
  });

  it.each([
    'http://script.google.com/macros/s/abc/exec',
    'https://script.google.com.evil.example/macros/s/abc/exec',
    'https://evil.example/?https://script.google.com/macros/s/abc/exec',
    'https://script.google.com/macros/s/abc/dev',
    'https://script.google.com/macros/s/abc/exec?x=1',
    '',
  ])('never sends the passphrase to %j', async (url) => {
    const fetchMock = answer(PING);
    expect(await pingScript({ ...CONFIG, url })).toEqual({ ok: false, reason: 'bad-url' });
    expect(await sendSync({ ...CONFIG, url }, BODY)).toEqual({ ok: false, reason: 'bad-url' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not call out without a passphrase or without a network', async () => {
    const fetchMock = answer(PING);
    expect(await pingScript({ ...CONFIG, secret: '  ' })).toEqual({ ok: false, reason: 'no-passphrase' });
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(await sendSync(CONFIG, BODY)).toEqual({ ok: false, reason: 'offline' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('the answer', () => {
  it('reads a snapshot with its unread cells and conflicts', async () => {
    const unread = [{ id: BOOK.id, field: 'ageGroups', text: '10+' }];
    const conflicts = [
      { id: BOOK.id, title: 'Made Up 1', kind: 'field', field: 'note', mine: 'x', sheet: 'y' },
      { id: 'owned:test:2', title: '', kind: 'gone', mine: '', sheet: '' },
    ];
    answer({ ...SYNC, unread, conflicts, more: 3 });
    expect(await sendSync(CONFIG, { sheetId: 'sheet-1', batch: null, mark: 0 })).toEqual({
      ok: true,
      value: { sheetId: 'sheet-1', books: [BOOK], unread, conflicts, more: 3 },
    });
  });

  it('reads the ids of the rows marked deleted', async () => {
    answer({ ...SYNC, deleted: ['owned:test:2'] });
    expect(await sendSync(CONFIG, BODY)).toMatchObject({ ok: true, value: { deleted: ['owned:test:2'] } });
  });

  it('reads the mark and the ids found on two rows', async () => {
    answer({ ...SYNC, mark: 3, disputed: ['owned:test:2'] });
    expect(await sendSync(CONFIG, BODY)).toMatchObject({ ok: true, value: { mark: 3, disputed: ['owned:test:2'] } });
    answer({ ...SYNC, mark: 3, disputedAll: true, conflicts: [{ id: 'owned:test:2', title: '', kind: 'copied' }] });
    expect(await sendSync(CONFIG, BODY)).toMatchObject({ ok: true, value: { disputedAll: true, conflicts: [{ kind: 'copied' }] } });
  });

  it.each([
    ['a list of deleted rows that is not one', { ...SYNC, deleted: 'owned:test:1' }],
    ['a book with a missing field', { ...SYNC, books: [BOOK, { ...BOOK, note: undefined }] }],
    ['a book with a foreign id', { ...SYNC, books: [{ ...BOOK, id: 'fair:1' }] }],
    ['a book with text for copies', { ...SYNC, books: [{ ...BOOK, copyCount: '2' }] }],
    ['no list of books', { ...SYNC, books: undefined }],
    ['a bad unread entry', { ...SYNC, unread: [{ id: BOOK.id, field: 'price', text: '' }] }],
    ['a bad conflict', { ...SYNC, conflicts: [{ id: BOOK.id, title: '', kind: 'lost' }] }],
    ['another protocol version', { ...SYNC, v: 2 }],
    ['a sign-in page', '<!doctype html><title>Sign in</title>'],
    ['null', 'null'],
    ['the reply to a browser visit', { ok: false, v: 1, error: 'post-only' }],
  ])('rejects %s', async (_name, reply) => {
    answer(reply);
    expect(await sendSync(CONFIG, BODY)).toEqual({ ok: false, reason: 'not-the-script' });
  });

  it('recognises the old test script by either of its answers', async () => {
    answer({ ok: true, spreadsheet: 'Test Books', tabs: ['One'] });
    expect(await pingScript(CONFIG)).toEqual({ ok: false, reason: 'old-script' });
    answer({ ok: false, error: 'unknown-action' });
    expect(await sendSync(CONFIG, BODY)).toEqual({ ok: false, reason: 'old-script' });
  });

  it.each([
    ['wrong-passphrase', 'wrong-passphrase'],
    ['no-passphrase-set', 'no-passphrase-set'],
    ['no-spreadsheet', 'no-spreadsheet'],
    ['wrong-sheet', 'wrong-sheet'],
    ['no-tab', 'no-tab'],
    ['bad-headers', 'bad-headers'],
    ['busy', 'busy'],
    ['too-big', 'too-big'],
    ['bad-request', 'script-error'],
    ['script-failed', 'script-error'],
    ['bad-version', 'script-error'],
    ['something-new', 'script-error'],
    ['offline', 'script-error'],
  ])('maps the error %s', async (error, reason) => {
    answer({ ok: false, v: 1, error, detail: 'more words' });
    expect(await sendSync(CONFIG, BODY)).toEqual({ ok: false, reason, detail: 'more words' });
    answer({ ok: false, v: 1, error });
    expect(await pingScript(CONFIG)).toStrictEqual({ ok: false, reason });
  });

  it('reports a blocked or failed call', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    expect(await sendSync(CONFIG, BODY)).toEqual({ ok: false, reason: 'unreachable' });
  });

  it('gives up after the timeout', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))),
    );
    expect(await pingScript(CONFIG, 5)).toEqual({ ok: false, reason: 'timeout' });
    expect(await sendSync(CONFIG, BODY, 5)).toEqual({ ok: false, reason: 'timeout' });
  });

  it('has a message for every reason', () => {
    for (const message of Object.values(SYNC_MESSAGES)) expect(message.length).toBeGreaterThan(0);
    expect(SYNC_MESSAGES['old-script']).toMatch(/New version/);
    expect(SYNC_MESSAGES['no-tab']).toMatch(/Do not use Restore this version/);
  });
});
