// Reducers for the Google Sheet sync: connect and disconnect, the two halves of one request, and the
// user's answers to what a reply turned up. Same shape as reducers.ts.

import { sameBooks, toSheetBook } from '../lib/sync/books';
import * as engine from '../lib/sync/engine';
import type { PingInfo, SheetBook, SyncBatch, SyncConfig, SyncDoc, SyncReply } from '../lib/sync/types';
import type { Env } from './env';
import { effectiveRecords, libraryOverlay, type PersistedState } from './overlay';
import type { Out } from './reducers';

/** One request to the sheet script. */
export interface SyncRequest {
  config: SyncConfig;
  sheetId: string;
  /** null pulls only */
  batch: SyncBatch | null;
  /** the script's copied-row mark this phone has taken in */
  mark: number;
}

/** What connecting would do, worked out before the user confirms it. */
export interface ConnectPlan {
  kind: 'resume' | 'join' | 'upload';
  config: SyncConfig;
  ping: PingInfo;
  /** owned books on this phone */
  books: number;
}

/** The owned library as the phone shows it now, in the sheet's shape. */
function libraryNow(s: PersistedState, env: Env): SheetBook[] {
  const records = effectiveRecords(env.seed, libraryOverlay(s), []);
  return records.filter((r) => r.source === 'owned').map(toSheetBook);
}

export function planConnect(s: PersistedState, env: Env, config: SyncConfig, ping: PingInfo): ConnectPlan {
  const books = libraryNow(s, env).length;
  return { kind: engine.planKind(s.sync, ping, books), config, ping, books };
}

export function connectSheet(s: PersistedState, env: Env, plan: ConnectPlan): Out<void> {
  const all = libraryNow(s, env);
  // decided again: the library may have changed since the plan was made
  const kind = engine.planKind(s.sync, plan.ping, all.length);
  let sync: SyncDoc;
  if (kind === 'resume') {
    sync = engine.touch(s.sync!);
  } else {
    // join: the tab already holds a library, so books exactly as they came with the app are taken to
    // be there; one that has no row is then reported as missing instead of being added again
    const bundled = new Map(
      env.seed.records.filter((r) => r.source === 'owned').map((r) => [r.id, toSheetBook(r)]),
    );
    const asBundled = (b: SheetBook) => {
      const seeded = bundled.get(b.id);
      return kind === 'join' && !!seeded && sameBooks([seeded], [b]);
    };
    sync = engine.startSync({
      sheetId: plan.ping.sheetId,
      batchId: env.newId(),
      books: all.filter((b) => !asBundled(b)),
      base: all.filter(asBundled),
      seq: (s.sync?.seq ?? 0) + 1,
    });
  }
  return { next: { ...s, sync, config: plan.config }, result: undefined };
}

/** Forgets the address and passphrase. The books and the queue stay for a later connect. */
export function disconnectSheet(s: PersistedState): Out<void> {
  if (!s.config) return { next: s, result: undefined };
  return { next: { ...s, config: null, sync: s.sync && engine.touch(s.sync) }, result: undefined };
}

/** The request to send now, its batch saved first; null when not connected. */
export function beginSync(s: PersistedState, env: Env): Out<SyncRequest | null> {
  const { config, sync } = s;
  if (!config || !sync) return { next: s, result: null };
  const doc = engine.beginBatch(sync, env.newId);
  return {
    next: doc === sync ? s : { ...s, sync: doc },
    result: { config, sheetId: doc.sheetId, batch: doc.inflight, mark: doc.mark },
  };
}

/** Applies a reply. The result says whether there is more to send straight away. */
export function finishSync(
  s: PersistedState,
  env: Env,
  sentBatchId: string | null,
  reply: SyncReply,
): Out<boolean> {
  if (!s.sync) return { next: s, result: false };
  const sync = engine.applyReply(s.sync, sentBatchId, reply, env.now());
  const next = sync === s.sync ? s : { ...s, sync };
  return { next, result: sync.outbox.length > 0 && sync.held.length === 0 };
}

// ---------- the user's answers ----------

function onSync(s: PersistedState, change: (doc: SyncDoc) => SyncDoc): Out<void> {
  const sync = s.sync && change(s.sync);
  return { next: sync === s.sync ? s : { ...s, sync }, result: undefined };
}

export const keepHeld = (s: PersistedState): Out<void> => onSync(s, engine.restoreHeld);
export const removeHeld = (s: PersistedState): Out<void> => onSync(s, engine.acceptHeld);
export const putBackRemoved = (s: PersistedState): Out<void> => onSync(s, engine.restoreRemoved);
export const dismissRemoved = (s: PersistedState): Out<void> => onSync(s, engine.dismissRemoved);
export const dismissSyncNotices = (s: PersistedState): Out<void> => onSync(s, engine.dismissNotices);
