import { afterEach, describe, expect, it, vi } from 'vitest';
import { pingSheet } from '../src/lib/sheetPing';

const URL_OK = 'https://script.google.com/macros/s/AKfycbx_abc-123/exec';

function answer(body: string) {
  const fetchMock = vi.fn().mockResolvedValue(new Response(body));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('pingSheet request', () => {
  it('is a CORS-simple POST with the passphrase in the body only and no cookies', async () => {
    const fetchMock = answer(JSON.stringify({ ok: true, spreadsheet: 'Books', tabs: ['Telugu'] }));
    expect(await pingSheet(`  ${URL_OK}  `, ' s3cret ')).toEqual({ ok: true, spreadsheet: 'Books', tabs: ['Telugu'] });
    const [address, init] = fetchMock.mock.calls[0];
    expect(address).toBe(URL_OK);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'text/plain;charset=utf-8' });
    expect(init.credentials).toBe('omit');
    expect(JSON.parse(init.body)).toEqual({ action: 'ping', secret: 's3cret' });
  });

  it.each([
    'http://script.google.com/macros/s/abc/exec',
    'https://script.google.com.evil.example/macros/s/abc/exec',
    'https://evil.example/?https://script.google.com/macros/s/abc/exec',
    'https://script.google.com/macros/s/abc/dev',
    'https://script.google.com/macros/s/abc/exec?x=1',
    '',
  ])('never sends the passphrase to %j', async (bad) => {
    const fetchMock = answer('{}');
    expect(await pingSheet(bad, 's3cret')).toEqual({ ok: false, reason: 'bad-url' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not call out without a passphrase or without a network', async () => {
    const fetchMock = answer('{}');
    expect(await pingSheet(URL_OK, '  ')).toEqual({ ok: false, reason: 'no-passphrase' });
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(await pingSheet(URL_OK, 's3cret')).toEqual({ ok: false, reason: 'offline' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('pingSheet answers', () => {
  it.each([
    [JSON.stringify({ ok: false, error: 'wrong-passphrase' }), 'wrong-passphrase'],
    [JSON.stringify({ ok: false, error: 'no-passphrase-set' }), 'no-passphrase-set'],
    [JSON.stringify({ ok: false, error: 'bad-request' }), 'script-error'],
    [JSON.stringify({ ok: false, error: 'script-failed' }), 'script-error'],
    [JSON.stringify({ ok: false, error: 'no-spreadsheet' }), 'no-spreadsheet'],
    ['<!doctype html><title>Sign in</title>', 'not-the-script'],
    ['null', 'not-the-script'],
  ])('reads %s', async (body, reason) => {
    answer(body);
    expect(await pingSheet(URL_OK, 's3cret')).toEqual({ ok: false, reason });
  });

  it('reports a blocked or failed call', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    expect(await pingSheet(URL_OK, 's3cret')).toEqual({ ok: false, reason: 'unreachable' });
  });

  it('gives up after the timeout', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))),
    );
    expect(await pingSheet(URL_OK, 's3cret', 5)).toEqual({ ok: false, reason: 'timeout' });
  });
});
