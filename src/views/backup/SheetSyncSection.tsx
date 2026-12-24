// Google Sheet sync: connect the library to the tab app_books of the owner's sheet, watch the sync,
// and answer what it turned up. The passphrase is typed here and nowhere else.

import { RefreshCw, Sheet } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { TextField } from '../../components/TextField';
import { formatCount, formatDate, formatTime, plural } from '../../lib/format';
import { usePwaStatus } from '../../lib/pwa';
import { PASSING_FAILURES, SYNC_MESSAGES, type SyncFailure } from '../../lib/sync/transport';
import type { BookField, SyncConflict } from '../../lib/sync/types';
import { useCatalog, type ConnectPlan, type SheetSyncApi } from '../../state';
import { ConfirmSheet } from './ConfirmSheet';
import { Section } from './Section';

const FIELD_LABELS: Record<BookField, string> = {
  title: 'title',
  author: 'author',
  illustrator: 'illustrator',
  publisher: 'publisher',
  language: 'language',
  ageGroups: 'age group',
  genre: 'genre',
  copyCount: 'copies',
  note: 'note',
  origin: 'source',
};

const CARD = 'flex flex-col gap-2 rounded-lg border border-hairline-strong bg-paper px-3 py-3 text-base leading-snug';

function messageOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.';
}

function failureText({ reason, detail }: NonNullable<SheetSyncApi['error']>): string {
  return detail ? `${SYNC_MESSAGES[reason]} Google said: ${detail}` : SYNC_MESSAGES[reason];
}

/** A routine sync that did not get through, in a few words: the long help is for connecting. */
const PASSING_TEXT: Partial<Record<SyncFailure, string>> = {
  unreachable: 'Could not reach the sheet.',
  timeout: 'Google did not answer in time.',
  busy: 'The sheet is busy or being edited.',
};

/** What to add when connecting again is the cure: there is no field to change while connected. */
const NEEDS_BOTH = 'You will need the script address and passphrase again.';
const RECONNECT: Partial<Record<SyncFailure, string>> = {
  'wrong-sheet': NEEDS_BOTH,
  'no-tab': NEEDS_BOTH,
  'wrong-passphrase': 'Tap Disconnect, then connect again. Your unsent changes are kept. You will need the script address and passphrase again.',
  'no-passphrase-set': 'Tap Disconnect, then connect again. Your unsent changes are kept. You will need the script address and passphrase again.',
  'not-the-script':
    'Then tap Sync now. As a last resort, tap Disconnect, then connect again: you will need the script address and passphrase again. Your unsent changes are kept.',
};

/** The one line that says how a connected sync stands. */
function statusText({ syncing, pending, error, lastSyncAt, held }: SheetSyncApi, online: boolean): string {
  if (syncing) return 'Syncing…';
  const waiting = `${plural(pending, 'change')} waiting.`;
  const offline = !online || error?.reason === 'offline';
  if (pending > 0 && offline) return `${waiting} They will be sent when you are online.`;
  const saved = pending > 0 ? `${plural(pending, 'change')} ${pending === 1 ? 'is' : 'are'} saved on this phone` : '';
  if (error && !PASSING_FAILURES.includes(error.reason)) {
    // first, so that the long help under it cannot hide that nothing was lost
    return [saved && `${saved}.`, failureText(error), RECONNECT[error.reason]].filter(Boolean).join(' ');
  }
  const last = lastSyncAt === null ? 'Not synced yet.' : `Last synced ${formatDate(lastSyncAt)}, ${formatTime(lastSyncAt)}.`;
  if (offline) return `Offline. Changes are saved on this phone and sent when you are online. ${last}`;
  const passing = error && PASSING_TEXT[error.reason];
  if (passing) {
    const later = saved ? ` ${saved} and will be sent later.` : '';
    const check = error.reason === 'unreachable' ? ' If this keeps happening with a good signal, check the script deployment.' : '';
    return `${passing}${later} Tap Sync now to try again.${check}`;
  }
  if (pending > 0) return waiting;
  // not "up to date" while books are being held back, or before the first sync
  return held.length > 0 || lastSyncAt === null ? last : `Up to date. ${last}`;
}

/** The script lists a refused change by field name: show the names the rest of the card uses. */
function labelled(mine: string): string {
  return mine.replace(/(^|; )(ageGroups|copyCount|origin): /g, (_, before: string, field: BookField) => `${before}${FIELD_LABELS[field]}: `);
}

function noticeText({ id, title, kind, field, mine, sheet: theirs }: SyncConflict): string {
  if (!id) return theirs ?? ''; // the "and N more differences" line
  const book = title || 'A book';
  if (kind === 'gone') return `${book}: deleted in the sheet, so your change was not applied${mine ? ` (${labelled(mine)})` : ''}`;
  if (kind === 'kept') return `${book}: changed in the sheet, so it was not deleted`;
  if (kind === 'copied') return `${book}: its row was copied in the sheet, so your change was not made. Check the book and make the change again.`;
  return `${book}: ${field ? FIELD_LABELS[field] : 'a value'} is "${theirs ?? ''}" (phone had "${mine ?? ''}")`;
}

/** a failed save is already reported by the app's "not saved" banner */
const quietly = (action: Promise<void>) => void action.catch(() => undefined);

/** The first `max` lines, then how many more there are. */
function Lines({ items, max }: { items: readonly string[]; max: number }) {
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5 [overflow-wrap:anywhere]">
      {items.slice(0, max).map((text, i) => (
        <li key={i}>{text}</li>
      ))}
      {items.length > max ? <li className="list-none">and {formatCount(items.length - max)} more</li> : null}
    </ul>
  );
}

/** Address and passphrase, for a phone that was never connected or has disconnected. */
function ConnectForm({ sheet, persistent }: { sheet: SheetSyncApi; persistent: boolean }) {
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [plan, setPlan] = useState<ConnectPlan | null>(null);
  const answer = useRef<HTMLParagraphElement>(null);

  // the answer appears under the button, which on a small phone is behind the tab bar
  useEffect(() => {
    if (problem) answer.current?.scrollIntoView?.({ block: 'nearest' });
  }, [problem]);

  // hidden rather than unmounted while connected: a connect that could not be saved still says why
  if (sheet.mode === 'connected') return null;

  async function connect(chosen: ConnectPlan) {
    await sheet.connect(chosen);
    // so that neither is still on screen after a later disconnect, which says both are erased
    setUrl('');
    setSecret('');
    setShowSecret(false);
  }

  /** one step of connecting: the buttons wait, and a failure is shown */
  async function attempt(step: () => Promise<void>) {
    setBusy(true);
    setProblem(null);
    try {
      await step();
    } catch (e) {
      setProblem(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void attempt(async () => {
      const checked = await sheet.check(url, secret);
      if (!checked.ok) setProblem(failureText(checked));
      else if (checked.value.kind === 'resume') await connect(checked.value);
      else setPlan(checked.value);
    });
  };

  const confirm = () =>
    void attempt(async () => {
      if (!plan) return;
      try {
        await connect(plan);
      } finally {
        setPlan(null);
      }
    });

  const join = plan?.kind === 'join';

  return (
    <>
      {sheet.mode === 'paused' ? (
        <p className="text-base font-semibold leading-snug">
          Not syncing.{sheet.pending > 0 ? ` ${plural(sheet.pending, 'change')} waiting.` : ''}
        </p>
      ) : null}
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <TextField label="Script address" value={url} onChange={setUrl} type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" hint="Ends with /exec" disabled={!persistent} />
        {/* not type="password": Chrome would offer to save it to the Google account, so CSS masks it */}
        <TextField
          label="Passphrase"
          value={secret}
          onChange={setSecret}
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={showSecret ? '' : '[&_input]:[-webkit-text-security:disc]'}
          disabled={!persistent}
        />
        <Button variant="quiet" className="self-start" onClick={() => setShowSecret(!showSecret)} disabled={!persistent}>
          {showSecret ? 'Hide passphrase' : 'Show passphrase'}
        </Button>
        <Button type="submit" size="lg" disabled={busy || !persistent}>
          {busy ? 'Connecting…' : 'Connect'}
        </Button>
      </form>
      {!persistent ? <p className="text-base leading-snug text-sepia">This browser cannot save data, so sync is off.</p> : null}
      {problem ? (
        <p ref={answer} role="alert" className="scroll-mb-24 rounded-lg bg-crimson-tint px-3 py-2.5 text-base font-semibold leading-snug text-crimson [overflow-wrap:anywhere]">
          {problem}
        </p>
      ) : null}

      <ConfirmSheet
        open={plan !== null}
        title={join ? 'Join your synced library?' : 'Upload your library?'}
        confirmLabel={join ? 'Join and sync' : 'Upload and sync'}
        tone="primary"
        busy={busy}
        onConfirm={confirm}
        onCancel={() => setPlan(null)}
      >
        {plan && join ? (
          <p>
            app_books already has {plural(plan.ping.rows, 'row')}. Books you added or changed on this phone are sent; everything else is taken from
            the sheet. Nothing in the sheet is deleted, and where they differ the sheet wins.
          </p>
        ) : plan ? (
          <p className="[overflow-wrap:anywhere]">
            {plural(plan.books, 'book')} will be copied to app_books in "{plan.ping.spreadsheet}". Rows already there are matched by ID; nothing is
            deleted, and where they differ the sheet wins.
          </p>
        ) : null}
        <p className="text-sepia">Tip: download a full backup first.</p>
      </ConfirmSheet>
    </>
  );
}

/** How the sync stands, and whatever it needs the owner to look at. */
function Connected({ sheet }: { sheet: SheetSyncApi }) {
  const { online } = usePwaStatus();
  const [asking, setAsking] = useState<'disconnect' | 'remove' | 'forget' | null>(null);
  // a question about a list that has since emptied must not come back when the list fills again
  const stale = (asking === 'remove' && sheet.held.length === 0) || (asking === 'forget' && sheet.removed.length === 0);
  useEffect(() => {
    if (stale) setAsking(null);
  }, [stale]);
  if (sheet.mode !== 'connected') return null;

  const { syncing, error, pending, held, removed, notices, unread } = sheet;
  const failed = !syncing && !!error && !PASSING_FAILURES.includes(error.reason);
  const close = () => setAsking(null);
  const confirmed = (action: () => Promise<void>) => {
    close();
    quietly(action());
  };

  return (
    <>
      <div role="status" className={`${CARD} font-semibold [overflow-wrap:anywhere] ${failed ? 'text-crimson' : 'text-ink'}`}>
        {statusText(sheet, online)}
      </div>
      <Button size="lg" icon={<RefreshCw size={20} />} onClick={() => quietly(sheet.syncNow())} disabled={syncing}>
        Sync now
      </Button>
      <Button variant="secondary" onClick={() => setAsking('disconnect')}>
        Disconnect
      </Button>

      {held.length > 0 ? (
        <div role="alert" className="flex flex-col gap-2 rounded-lg bg-crimson-tint px-3 py-3 text-base leading-snug">
          <p className="font-bold text-crimson">
            Sync paused to protect your books: {plural(held.length, 'book')} {held.length === 1 ? 'is' : 'are'} missing from the sheet.
          </p>
          <Lines items={held} max={5} />
          <p>
            If the tab was changed by mistake, on a computer open File &gt; Version history, open the older version, use Make a copy, and copy only
            the app_books rows back. Do not use Restore this version: it rolls back every tab. Then tap Check again.
          </p>
          <Button onClick={() => quietly(sheet.syncNow())} disabled={syncing}>
            Check again
          </Button>
          <Button variant="secondary" onClick={() => quietly(sheet.keepHeld())}>
            Put them back in the sheet
          </Button>
          <Button variant="danger" onClick={() => setAsking('remove')}>
            Remove them from this phone
          </Button>
        </div>
      ) : null}

      {removed.length > 0 ? (
        <div role="group" aria-label="Deleted in the sheet" className={CARD}>
          <p className="font-bold">
            Deleted in the sheet: {plural(removed.length, 'book')} {removed.length === 1 ? 'was' : 'were'} removed from this phone.
          </p>
          <Lines items={removed} max={10} />
          <Button variant="secondary" onClick={() => quietly(sheet.putBackRemoved())}>
            Put them back in the sheet
          </Button>
          <Button variant="quiet" className="self-start" onClick={() => setAsking('forget')}>
            Leave them deleted
          </Button>
        </div>
      ) : null}

      {notices.length > 0 ? (
        <div role="group" aria-labelledby="sheet-notices-title" className={CARD}>
          <h3 id="sheet-notices-title" className="font-bold">
            Kept the sheet's version
          </h3>
          <Lines items={notices.map(noticeText)} max={notices.length} />
          <Button variant="secondary" onClick={() => quietly(sheet.dismissNotices())}>
            OK
          </Button>
        </div>
      ) : null}

      {unread.length > 0 ? (
        <div role="group" aria-label="Cells that could not be read" className={CARD}>
          <p className="font-bold">Some cells in app_books could not be read, so the phone kept its own value:</p>
          <Lines items={unread.map((u) => `${u.title}: ${FIELD_LABELS[u.field]} "${u.text}"`)} max={10} />
        </div>
      ) : null}

      <ConfirmSheet open={asking === 'disconnect'} title="Stop syncing?" confirmLabel="Yes, stop syncing" tone="primary" onConfirm={() => confirmed(sheet.disconnect)} onCancel={close}>
        <p>The script address and passphrase are erased from this phone and your books stay here.</p>
        {pending > 0 ? (
          <p>
            {plural(pending, 'unsent change')} {pending === 1 ? 'is' : 'are'} sent if you connect to the same sheet again.
          </p>
        ) : null}
      </ConfirmSheet>

      <ConfirmSheet
        open={asking === 'remove' && held.length > 0}
        title="Remove these books from this phone?"
        confirmLabel="Yes, remove them"
        onConfirm={() => confirmed(sheet.removeHeld)}
        onCancel={close}
      >
        <p>
          {plural(held.length, 'book')} will be removed from this phone, with any unsent changes to them. The sheet is not changed.
        </p>
        <p className="text-sepia">Tip: download a full backup first.</p>
      </ConfirmSheet>

      <ConfirmSheet
        open={asking === 'forget' && removed.length > 0}
        title="Leave these books deleted?"
        confirmLabel="Yes, leave them deleted"
        onConfirm={() => confirmed(sheet.dismissRemoved)}
        onCancel={close}
      >
        <p>The list of {plural(removed.length, 'book')} to put back is cleared. The sheet is not changed.</p>
      </ConfirmSheet>
    </>
  );
}

export function SheetSyncSection({ className = '' }: { className?: string }) {
  const { sheet, persistent } = useCatalog();
  return (
    <Section
      id="sheet-sync"
      title="Google Sheet sync"
      icon={<Sheet size={22} />}
      intro={sheet.mode === 'connected' ? undefined : 'Keeps your library in the tab app_books of your Google Sheet. Your other tabs are not touched.'}
      className={className}
    >
      <ConnectForm sheet={sheet} persistent={persistent} />
      <Connected sheet={sheet} />
    </Section>
  );
}
