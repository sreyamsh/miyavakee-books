// The Google Sheet sync as the UI sees it, and the one runner that talks to the script. Every change
// goes through the controller's queue; the network call happens outside it, so editing never waits
// for Google.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { atRiskCount, unsentCount, viewBooks } from '../lib/sync/engine';
import { pingScript, sendSync, type Result, type SyncFailure } from '../lib/sync/transport';
import type { BookField, SyncConfig, SyncConflict, SyncDoc } from '../lib/sync/types';
import type { CatalogController } from './controller';
import type { ConnectPlan } from './syncReducers';

/** wait this long after the last edit before sending it */
const DEBOUNCE_MS = 3000;
/** requests in one run, so replies that keep leaving work behind cannot loop for ever */
const MAX_PASSES = 3;

export interface SheetSyncApi {
  /** off: never connected. paused: disconnected, the synced library and queue are kept. */
  mode: 'off' | 'connected' | 'paused';
  syncing: boolean;
  /** why the last sync failed; not saved, so null again after a reload */
  error: { reason: SyncFailure; detail?: string } | null;
  /** books with changes the sheet has not confirmed */
  pending: number;
  /** pending plus held: what wiping the phone could lose */
  atRisk: number;
  /** titles the safety stop is protecting */
  held: string[];
  /** titles that left the sheet and can be put back */
  removed: string[];
  unread: { title: string; field: BookField; text: string }[];
  notices: SyncConflict[];
  lastSyncAt: number | null;
  /** pings the script and says what connect() would do; changes nothing */
  check(url: string, secret: string): Promise<Result<ConnectPlan>>;
  /** resolves once the connection is saved; the first sync then runs by itself */
  connect(plan: ConnectPlan): Promise<void>;
  disconnect(): Promise<void>;
  syncNow(): Promise<void>;
  keepHeld(): Promise<void>;
  removeHeld(): Promise<void>;
  putBackRemoved(): Promise<void>;
  dismissRemoved(): Promise<void>;
  dismissNotices(): Promise<void>;
}

type Shown = Pick<SheetSyncApi, 'pending' | 'atRisk' | 'held' | 'removed' | 'unread' | 'notices' | 'lastSyncAt'>;

const NOTHING: Shown = { pending: 0, atRisk: 0, held: [], removed: [], unread: [], notices: [], lastSyncAt: null };

function shownOf(sync: SyncDoc | null): Shown {
  if (!sync) return NOTHING;
  // base too: a held book the user has since deleted is only there
  const titles = new Map([...sync.base, ...viewBooks(sync)].map((b) => [b.id, b.title]));
  const titleOf = (id: string) => titles.get(id) ?? id;
  return {
    pending: unsentCount(sync),
    atRisk: atRiskCount(sync),
    held: sync.held.map(titleOf),
    removed: sync.removed.map((b) => b.title),
    unread: sync.unread.map((u) => ({ title: titleOf(u.id), field: u.field, text: u.text })),
    notices: sync.notices,
    lastSyncAt: sync.lastSyncAt,
  };
}

export function useSheetSync(
  controller: CatalogController,
  sync: SyncDoc | null,
  config: SyncConfig | null,
  ready: boolean,
): SheetSyncApi {
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<SheetSyncApi['error']>(null);
  const running = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  /** the next run, when one stopped at the pass limit with work left */
  const later = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(later.current), []);

  const syncNow = useCallback((): Promise<void> => {
    if (running.current) {
      again.current = true;
      return running.current;
    }
    const passes = async () => {
      setSyncing(true);
      clearTimeout(later.current);
      let left = false;
      try {
        for (let pass = 0; pass < MAX_PASSES; pass++) {
          again.current = false;
          left = false;
          // checked before a batch is made, so that offline edits keep folding into one op per book
          if (navigator.onLine === false) {
            setError({ reason: 'offline' });
            break;
          }
          const request = await controller.beginSync();
          if (!request) break;
          const { sheetId, batch, mark } = request;
          const reply = await sendSync(request.config, { sheetId, batch, mark });
          if (!reply.ok) {
            setError({ reason: reply.reason, detail: reply.detail }); // the batch stays and is resent
            // asked again meanwhile (the network came back, say): that must not be lost
            left = again.current;
            if (left) continue;
            break;
          }
          const more = await controller.finishSync(batch?.id ?? null, reply.value);
          setError(null);
          left = more || again.current;
          if (!left) break;
        }
        // the pass limit ended the run, not the work: the edit timer has already fired, so set another
        if (left) later.current = setTimeout(() => void syncNow(), DEBOUNCE_MS);
      } catch {
        // a failed save already shows writeError; "still loading" means the app has been closed
      } finally {
        running.current = null;
        setSyncing(false);
      }
    };
    // started on a later tick, so `running` is set before anything in there can finish
    running.current = Promise.resolve().then(passes);
    return running.current;
  }, [controller]);

  // Every automatic trigger hangs off this, so nothing calls the network unless connected. A plain
  // boolean: catching up with another copy of the app must not start a sync of its own.
  const connected = ready && !!sync && !!config;

  // app open and connect (both turn `connected` on), return to the app, network back
  useEffect(() => {
    if (!connected) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') void syncNow();
    };
    const onOnline = () => void syncNow();
    void syncNow();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [connected, syncNow]);

  // Compared by content: a reply rebuilds the array even when nothing in it changed, and edits held
  // back by the safety stop must not set the timer again and again.
  const outbox = sync?.outbox;
  const queued = useMemo(() => (outbox?.length ? JSON.stringify(outbox) : ''), [outbox]);
  useEffect(() => {
    if (!connected || !queued) return;
    const timer = setTimeout(() => void syncNow(), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [connected, queued, syncNow]);

  const actions = useMemo(() => {
    /** a change the sheet needs: save it, then sync without keeping the button waiting */
    const thenSync = async (save: () => Promise<void>) => {
      await save();
      void syncNow();
    };
    return {
      async check(url: string, secret: string): Promise<Result<ConnectPlan>> {
        const asked = { url: url.trim(), secret: secret.trim() };
        const ping = await pingScript(asked);
        return ping.ok ? { ok: true, value: controller.planConnect(asked, ping.value) } : ping;
      },
      async connect(plan: ConnectPlan) {
        setError(null);
        await controller.connectSheet(plan);
      },
      disconnect: () => controller.disconnectSheet(),
      syncNow,
      keepHeld: () => thenSync(controller.keepHeld),
      removeHeld: () => thenSync(controller.removeHeld),
      putBackRemoved: () => thenSync(controller.putBackRemoved),
      dismissRemoved: () => controller.dismissRemoved(),
      dismissNotices: () => controller.dismissSyncNotices(),
    };
  }, [controller, syncNow]);

  const shown = useMemo(() => shownOf(sync), [sync]);
  const mode = !sync ? 'off' : config ? 'connected' : 'paused';
  const failure = sync ? error : null;
  return useMemo(
    () => ({ mode, syncing, error: failure, ...shown, ...actions }),
    [mode, syncing, failure, shown, actions],
  );
}
