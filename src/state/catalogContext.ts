import { createContext } from 'react';
import type {
  CatalogRecord,
  FairPurchase,
  ImportResult,
  ImportSummary,
  LibraryDraft,
  SearchIndex,
  UnlistedDraft,
} from '../types';
import type { ImportMode } from './importMerge';
import type { CatalogStats } from './overlay';
import type { PurchasePatch } from './reducers';

export type { CatalogStats, ImportMode, PurchasePatch };

export interface CatalogApi {
  status: 'loading' | 'ready' | 'error';
  /** set when status === 'error' (the seed catalog could not be loaded) */
  error?: string;
  /** false when IndexedDB is unavailable: everything works but is lost on reload */
  persistent: boolean;
  /** message of the last failed save (the action also rejected); null when the last save worked */
  writeError: string | null;
  dismissWriteError: () => void;

  /** effective catalog: owned + wishlist + fair_addition records */
  records: CatalogRecord[];
  /** rebuilt only when `records` changes, never because a book was marked bought */
  index: SearchIndex;
  byId: Map<string, CatalogRecord>;
  /** purchases, newest first */
  fair: FairPurchase[];
  /** record ids that have a purchase */
  boughtIds: Set<string>;
  stats: CatalogStats;

  markBought: (recordId: string, extra?: { stall?: string; price?: string }) => Promise<FairPurchase>;
  logUnlisted: (draft: UnlistedDraft) => Promise<FairPurchase>;
  undoPurchase: (id: string) => Promise<void>;
  updatePurchase: (id: string, patch: PurchasePatch) => Promise<void>;
  addLibraryBook: (draft: LibraryDraft) => Promise<CatalogRecord>;
  updateLibraryBook: (id: string, patch: Partial<LibraryDraft>) => Promise<void>;
  removeLibraryBook: (id: string) => Promise<void>;
  applyImport: (result: ImportResult, mode: ImportMode) => Promise<ImportSummary>;
  clearFair: () => Promise<void>;
  exportBackupJson: () => string;
  restoreBackupJson: (text: string) => Promise<ImportSummary>;
  resetToSeed: () => Promise<void>;
}

export const CatalogContext = createContext<CatalogApi | null>(null);
