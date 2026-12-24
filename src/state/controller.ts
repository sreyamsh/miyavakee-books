// The write path. Every action goes through run():
//   1. actions run strictly one after another (a promise queue), so each reducer sees the result of
//      the previous one and a rollback can never clobber a newer change (a copy of the app open
//      elsewhere is caught up with first);
//   2. the reducer's result is committed to React state immediately (optimistic);
//   3. the matching IndexedDB transaction is awaited; if it fails the previous state is restored,
//      the error is surfaced and the action's promise rejects.

import { requestPersistentStorage, storageFailure, type BookStore } from '../lib/db';
import type { PingInfo, SyncConfig, SyncReply } from '../lib/sync/types';
import type {
  CatalogRecord,
  CatalogSeed,
  FairPurchase,
  ImportResult,
  ImportSummary,
  LibraryDraft,
  UnlistedDraft,
} from '../types';
import { defaultNewId, type Env } from './env';
import type { ImportMode } from './importMerge';
import { diffState, emptyState, isEmptyChange, stateFromSnapshot, type PersistedState } from './overlay';
import * as reducers from './reducers';
import type { Out, PurchasePatch } from './reducers';
import * as syncReducers from './syncReducers';
import type { ConnectPlan, SyncRequest } from './syncReducers';

export interface ControllerHooks {
  /** called with every committed state (including rollbacks) */
  onState: (state: PersistedState) => void;
  /** message of the last failed write, or null to clear it */
  onWriteError: (message: string | null) => void;
  now?: () => number;
  newId?: () => string;
}

const NOT_READY = 'The catalog is still loading. Try again in a moment.';

export class CatalogController {
  private state: PersistedState = emptyState();
  private store: BookStore | null = null;
  private env: Env | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private persistAsked = false;
  private readonly now: () => number;
  private readonly newId: () => string;

  constructor(private readonly hooks: ControllerHooks) {
    this.now = hooks.now ?? Date.now;
    this.newId = hooks.newId ?? defaultNewId;
  }

  /** Called once the seed and the stored snapshot are both loaded. */
  attach(store: BookStore, seed: CatalogSeed, state: PersistedState): void {
    this.store = store;
    this.env = {
      seed,
      seedById: new Map(seed.records.map((r) => [r.id, r])),
      now: this.now,
      newId: this.newId,
    };
    this.state = state;
  }

  /** Closes the store; pending and later actions reject with "still loading". */
  detach(): void {
    this.store?.close();
    this.store = null;
    this.env = null;
  }

  private async run<T>(reduce: (s: PersistedState, env: Env) => Out<T>): Promise<T> {
    const task = async (): Promise<T> => {
      const store = this.store;
      const env = this.env;
      if (!store || !env) throw new Error(NOT_READY);
      await this.catchUp(store);
      const prev = this.state;
      const { next, result } = reduce(prev, env); // may throw: nothing has changed yet
      if (next === prev) return result;

      this.commit(next);
      const change = diffState(prev, next);
      if (isEmptyChange(change)) return result;
      try {
        await store.apply(change);
      } catch (e) {
        const failure = storageFailure(e);
        this.commit(prev);
        this.hooks.onWriteError(failure.message);
        throw failure;
      }
      this.hooks.onWriteError(null);
      if (store.persistent && !this.persistAsked) {
        this.persistAsked = true;
        void requestPersistentStorage();
      }
      return result;
    };
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /**
   * Another open copy of the app (a Chrome tab beside the installed app) may have synced or queued
   * changes since this one read the store; writing from the old state would lose them, or miss the
   * synced library altogether. Every change to the sync document raises its `seq`.
   */
  private async catchUp(store: BookStore): Promise<void> {
    if (!store.persistent) return;
    try {
      const snap = await store.load();
      if (snap.sync?.seq !== this.state.sync?.seq) this.commit(stateFromSnapshot(snap));
    } catch {
      // a store that cannot be read will not take the write either, which reports it
    }
  }

  private commit(next: PersistedState): void {
    this.state = next;
    this.hooks.onState(next);
  }

  // ---------- actions (arrow properties: stable identity, safe to destructure) ----------

  markBought = (recordId: string, extra?: { stall?: string; price?: string }): Promise<FairPurchase> =>
    this.run((s, env) => reducers.markBought(s, env, recordId, extra));

  logUnlisted = (draft: UnlistedDraft): Promise<FairPurchase> =>
    this.run((s, env) => reducers.logUnlisted(s, env, draft));

  undoPurchase = (id: string): Promise<void> => this.run((s) => reducers.undoPurchase(s, id));

  updatePurchase = (id: string, patch: PurchasePatch): Promise<void> =>
    this.run((s) => reducers.updatePurchase(s, id, patch));

  addLibraryBook = (draft: LibraryDraft): Promise<CatalogRecord> =>
    this.run((s, env) => reducers.addLibraryBook(s, env, draft));

  updateLibraryBook = (id: string, patch: Partial<LibraryDraft>, seen?: CatalogRecord): Promise<void> =>
    this.run((s, env) => reducers.updateLibraryBook(s, env, id, patch, seen));

  removeLibraryBook = (id: string, seen?: CatalogRecord): Promise<void> =>
    this.run((s, env) => reducers.removeLibraryBook(s, env, id, seen));

  restoreLibraryBook = (book: CatalogRecord): Promise<CatalogRecord> =>
    this.run((s, env) => reducers.restoreLibraryBook(s, env, book));

  applyImport = (result: ImportResult, mode: ImportMode): Promise<ImportSummary> =>
    this.run((s, env) => reducers.applyImport(s, env, result, mode));

  clearFair = (): Promise<void> => this.run((s) => reducers.clearFair(s));

  restoreBackupJson = (text: string): Promise<ImportSummary> =>
    this.run((s, env) => reducers.restoreBackup(s, env, text));

  resetToSeed = (): Promise<void> => this.run((s) => reducers.resetToSeed(s));

  /** Synchronous snapshot of the current purchases + overlay as a JSON string. */
  exportBackupJson = (): string => {
    if (!this.env) throw new Error(NOT_READY);
    return reducers.exportBackup(this.state, this.env);
  };

  // ---------- Google Sheet sync ----------

  /** What connecting to the pinged sheet would do, given the library as it is now. */
  planConnect = (config: SyncConfig, ping: PingInfo): ConnectPlan => {
    if (!this.env) throw new Error(NOT_READY);
    return syncReducers.planConnect(this.state, this.env, config, ping);
  };

  connectSheet = (plan: ConnectPlan): Promise<void> =>
    this.run((s, env) => {
      if (!this.store?.persistent) throw new Error('This browser cannot save data, so sync is off.');
      return syncReducers.connectSheet(s, env, plan);
    });

  disconnectSheet = (): Promise<void> => this.run(syncReducers.disconnectSheet);

  beginSync = (): Promise<SyncRequest | null> => this.run(syncReducers.beginSync);

  finishSync = (sentBatchId: string | null, reply: SyncReply): Promise<boolean> =>
    this.run((s, env) => syncReducers.finishSync(s, env, sentBatchId, reply));

  keepHeld = (): Promise<void> => this.run(syncReducers.keepHeld);

  removeHeld = (): Promise<void> => this.run(syncReducers.removeHeld);

  putBackRemoved = (): Promise<void> => this.run(syncReducers.putBackRemoved);

  dismissRemoved = (): Promise<void> => this.run(syncReducers.dismissRemoved);

  dismissSyncNotices = (): Promise<void> => this.run(syncReducers.dismissSyncNotices);
}
