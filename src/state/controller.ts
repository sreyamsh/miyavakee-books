// The write path. Every action goes through run():
//   1. actions run strictly one after another (a promise queue), so each reducer sees the result of
//      the previous one and a rollback can never clobber a newer change;
//   2. the reducer's result is committed to React state immediately (optimistic);
//   3. the matching IndexedDB transaction is awaited; if it fails the previous state is restored,
//      the error is surfaced and the action's promise rejects.

import { requestPersistentStorage, storageFailure, type BookStore } from '../lib/db';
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
import { diffState, emptyState, isEmptyChange, type PersistedState } from './overlay';
import * as reducers from './reducers';
import type { Out, PurchasePatch } from './reducers';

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

  updateLibraryBook = (id: string, patch: Partial<LibraryDraft>): Promise<void> =>
    this.run((s, env) => reducers.updateLibraryBook(s, env, id, patch));

  removeLibraryBook = (id: string): Promise<void> => this.run((s, env) => reducers.removeLibraryBook(s, env, id));

  applyImport = (result: ImportResult, mode: ImportMode): Promise<ImportSummary> =>
    this.run((s, env) => reducers.applyImport(s, env, result, mode));

  clearFair = (): Promise<void> => this.run((s) => reducers.clearFair(s));

  restoreBackupJson = (text: string): Promise<ImportSummary> =>
    this.run((_s, env) => reducers.restoreBackup(env, text));

  resetToSeed = (): Promise<void> => this.run(() => reducers.resetToSeed());

  /** Synchronous snapshot of the current purchases + overlay as a JSON string. */
  exportBackupJson = (): string => {
    if (!this.env) throw new Error(NOT_READY);
    return reducers.exportBackup(this.state, this.env);
  };
}
