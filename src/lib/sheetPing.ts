// Proof step for Google Sheet sync: ask the owner's Apps Script web app for the spreadsheet's
// name. The script is kept outside this repository. Temporary; the real sync client will replace it.

/** Only a deployed Apps Script web app is accepted, so the passphrase cannot be sent elsewhere by a bad paste. */
export const SCRIPT_URL_PATTERN = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;

export type PingFailure =
  | 'bad-url'
  | 'no-passphrase'
  | 'offline'
  | 'timeout'
  | 'unreachable'
  | 'not-the-script'
  | 'wrong-passphrase'
  | 'no-passphrase-set'
  | 'no-spreadsheet'
  | 'script-error';

export type PingResult = { ok: true; spreadsheet: string; tabs: string[] } | { ok: false; reason: PingFailure; detail?: string };

export const PING_MESSAGES: Record<PingFailure, string> = {
  'bad-url': 'That is not a script address. It starts with https://script.google.com/macros/s/ and ends with /exec.',
  'no-passphrase': 'Enter the passphrase.',
  offline: 'The phone is offline. Connect to the internet and try again.',
  timeout: 'Google did not answer in time. Try again.',
  unreachable: 'The app could not read an answer. Open the script address in a Chrome Incognito tab on this phone: it should show "post-only". A Google sign-in or error page means the deployment needs fixing ("Who has access: Anyone"). If it shows "post-only" there, test again, and report it if it still fails.',
  'not-the-script': 'Something answered, but not the sync script. Check the address and that the deployment says "Who has access: Anyone".',
  'wrong-passphrase': 'The script answered, but the passphrase does not match.',
  'no-passphrase-set': 'The script answered, but it has no passphrase yet. Run createPassphrase once in the Apps Script editor.',
  'no-spreadsheet': 'The call reached the script, but the script could not open the spreadsheet.',
  'script-error': 'The script answered with an error. Check that you pasted the whole file and deployed a new version.',
};

export async function pingSheet(url: string, secret: string, timeoutMs = 30_000): Promise<PingResult> {
  const address = url.trim();
  const passphrase = secret.trim();
  if (!SCRIPT_URL_PATTERN.test(address)) return { ok: false, reason: 'bad-url' };
  if (!passphrase) return { ok: false, reason: 'no-passphrase' };
  if (navigator.onLine === false) return { ok: false, reason: 'offline' };

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  let text: string;
  try {
    // text/plain and no custom headers keep this a "simple" request: Apps Script cannot answer a
    // CORS preflight. No cookies are sent, so the call does not depend on who is signed in.
    const response = await fetch(address, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'ping', secret: passphrase }),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'follow',
      signal: abort.signal,
    });
    text = await response.text();
  } catch {
    return { ok: false, reason: abort.signal.aborted ? 'timeout' : 'unreachable' };
  } finally {
    clearTimeout(timer);
  }
  return readReply(text);
}

function readReply(text: string): PingResult {
  let reply: unknown;
  try {
    reply = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'not-the-script' };
  }
  if (typeof reply !== 'object' || reply === null) return { ok: false, reason: 'not-the-script' };
  const { ok, spreadsheet, tabs, error, detail } = reply as Record<string, unknown>;
  if (ok === true && typeof spreadsheet === 'string' && Array.isArray(tabs)) {
    return { ok: true, spreadsheet, tabs: tabs.filter((t): t is string => typeof t === 'string') };
  }
  if (error === 'wrong-passphrase' || error === 'no-passphrase-set') return { ok: false, reason: error };
  if (error === 'no-spreadsheet') return { ok: false, reason: error, detail: typeof detail === 'string' ? detail : undefined };
  return { ok: false, reason: 'script-error' };
}
