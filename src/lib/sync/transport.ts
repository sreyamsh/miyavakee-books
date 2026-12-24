// Talks to the owner's Apps Script web app (kept outside this repository). The passphrase travels in
// the request body only, and nothing here throws: every failure is a reason the UI can explain.

import { isObject, readAll, readBook, readConflict, readUnread } from './sanitize';
import type { PingInfo, SyncBatch, SyncConfig, SyncReply } from './types';

/** Only a deployed Apps Script web app is accepted, so the passphrase cannot be sent elsewhere by a bad paste. */
export const SCRIPT_URL_PATTERN = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;

export type SyncFailure =
  | 'bad-url'
  | 'no-passphrase'
  | 'offline'
  | 'timeout'
  | 'unreachable'
  | 'not-the-script'
  | 'old-script'
  | 'wrong-passphrase'
  | 'no-passphrase-set'
  | 'no-spreadsheet'
  | 'wrong-sheet'
  | 'no-tab'
  | 'bad-headers'
  | 'busy'
  | 'too-big'
  | 'script-error';

export type Result<T> = { ok: true; value: T } | { ok: false; reason: SyncFailure; detail?: string };

/** Failures that pass on their own, in a hall with a weak signal say; anything else waits for the owner. */
export const PASSING_FAILURES: readonly SyncFailure[] = ['offline', 'timeout', 'unreachable', 'busy'];

export const SYNC_MESSAGES: Record<SyncFailure, string> = {
  'bad-url': 'That is not a script address. It starts with https://script.google.com/macros/s/ and ends with /exec.',
  'no-passphrase': 'Enter the passphrase.',
  offline: 'The phone is offline. Connect to the internet and try again.',
  timeout: 'Google did not answer in time. Try again.',
  unreachable: 'The app could not read an answer. Open the script address in a Chrome Incognito tab on this phone: it should show "post-only". A Google sign-in or error page means the deployment needs fixing ("Who has access: Anyone"). If it shows "post-only" there, test again, and report it if it still fails.',
  'not-the-script': 'Something answered, but not the sync script. Check the address and that the deployment says "Who has access: Anyone".',
  'old-script': 'The sheet script is the old test version. Update the script (paste the new code, then Deploy > Manage deployments > Edit > New version).',
  'wrong-passphrase': 'The script answered, but the passphrase does not match.',
  'no-passphrase-set': 'The script answered, but it has no passphrase yet. Run createPassphrase once in the Apps Script editor.',
  'no-spreadsheet': 'The call reached the script, but the script could not open the spreadsheet.',
  'wrong-sheet': 'This address now belongs to a different spreadsheet. Disconnect and connect again.',
  'no-tab': 'The tab app_books is missing. To get it back, on a computer open File > Version history, open an older version, use Make a copy, and copy only the app_books tab from that copy into this sheet, named app_books. Do not use Restore this version: it rolls back every tab. Or disconnect and connect again to upload your library.',
  'bad-headers': 'The first row of app_books was changed. Put the column names back.',
  busy: 'The sheet is busy or being edited. Try Sync now in a moment.',
  'too-big': 'There is too much to send at once.',
  'script-error': 'The script answered with an error. Check that you pasted the whole file and deployed a new version.',
};

/** script error codes that are failure reasons of the same name; any other is a script-error */
const SAME_NAME: readonly SyncFailure[] = [
  'too-big',
  'wrong-passphrase',
  'no-passphrase-set',
  'no-spreadsheet',
  'wrong-sheet',
  'no-tab',
  'bad-headers',
  'busy',
];

function fail(reason: SyncFailure, detail?: string): { ok: false; reason: SyncFailure; detail?: string } {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
}

function reasonFor(code: string): SyncFailure {
  if (code === 'unknown-action') return 'old-script';
  if (code === 'post-only') return 'not-the-script';
  return SAME_NAME.find((r) => r === code) ?? 'script-error';
}

function readPing(r: Record<string, unknown>): PingInfo | null {
  const { sheetId, spreadsheet, hasTab, rows } = r;
  if (typeof sheetId !== 'string' || !sheetId || typeof spreadsheet !== 'string') return null;
  if (typeof hasTab !== 'boolean' || typeof rows !== 'number') return null;
  return { sheetId, spreadsheet, hasTab, rows };
}

/** One bad entry spoils the reply: applying part of a snapshot would drop or overwrite books. */
function readSync(r: Record<string, unknown>): SyncReply | null {
  const books = readAll(r.books, readBook);
  const unread = readAll(r.unread, readUnread);
  const conflicts = readAll(r.conflicts, readConflict);
  const ids = (v: unknown) => (v === undefined ? undefined : readAll(v, (id) => (typeof id === 'string' ? id : null)));
  const deleted = ids(r.deleted);
  const disputed = ids(r.disputed);
  const { sheetId, more, mark, disputedAll } = r;
  if (typeof sheetId !== 'string' || typeof more !== 'number' || !books || !unread || !conflicts || deleted === null || disputed === null) return null;
  if ((mark !== undefined && typeof mark !== 'number') || (disputedAll !== undefined && typeof disputedAll !== 'boolean')) return null;
  const copies = { ...(mark !== undefined && { mark }), ...(disputed && { disputed }), ...(disputedAll !== undefined && { disputedAll }) };
  return { sheetId, books, unread, conflicts, more, ...(deleted && { deleted }), ...copies };
}

function readReply<T>(text: string, read: (r: Record<string, unknown>) => T | null): Result<T> {
  let reply: unknown;
  try {
    reply = JSON.parse(text);
  } catch {
    return fail('not-the-script');
  }
  if (!isObject(reply)) return fail('not-the-script');
  const { ok, v, error, detail } = reply;
  if (ok === true) {
    // the ping-only test script answers without a protocol version
    if (v === undefined) return fail('old-script');
    const value = v === 1 ? read(reply) : null;
    return value ? { ok: true, value } : fail('not-the-script');
  }
  if (ok !== false || typeof error !== 'string') return fail('not-the-script');
  return fail(reasonFor(error), typeof detail === 'string' ? detail : undefined);
}

async function call<T>(
  config: SyncConfig,
  action: 'ping' | 'sync',
  fields: { sheetId?: string; batch?: SyncBatch | null; mark?: number },
  read: (r: Record<string, unknown>) => T | null,
  timeoutMs: number,
): Promise<Result<T>> {
  const address = config.url.trim();
  const secret = config.secret.trim();
  if (!SCRIPT_URL_PATTERN.test(address)) return fail('bad-url');
  if (!secret) return fail('no-passphrase');
  if (navigator.onLine === false) return fail('offline');

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  let text: string;
  try {
    // text/plain and no custom headers keep this a "simple" request: Apps Script cannot answer a
    // CORS preflight. No cookies are sent, so the call does not depend on who is signed in.
    const response = await fetch(address, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ v: 1, action, secret, ...fields }),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'follow',
      signal: abort.signal,
    });
    text = await response.text();
  } catch {
    return fail(abort.signal.aborted ? 'timeout' : 'unreachable');
  } finally {
    clearTimeout(timer);
  }
  return readReply(text, read);
}

export function pingScript(config: SyncConfig, timeoutMs = 30_000): Promise<Result<PingInfo>> {
  return call(config, 'ping', {}, readPing, timeoutMs);
}

export function sendSync(
  config: SyncConfig,
  body: { sheetId: string; batch: SyncBatch | null; mark: number },
  timeoutMs = 90_000,
): Promise<Result<SyncReply>> {
  // only these three are copied, so nothing else a caller holds can end up in the request
  return call(config, 'sync', { sheetId: body.sheetId, batch: body.batch, mark: body.mark }, readSync, timeoutMs);
}
