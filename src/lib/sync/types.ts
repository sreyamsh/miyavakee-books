// Shapes shared by the Google Sheet sync: the books, the queued changes, the stored sync document
// and what the sheet script answers.

import type { CatalogRecord } from '../../types';

/** The ten non-id fields of a book, in the order the sheet script uses. */
export const BOOK_FIELDS = ['title', 'author', 'illustrator', 'publisher', 'language', 'ageGroups', 'genre', 'copyCount', 'note', 'origin'] as const;

export type BookField = (typeof BOOK_FIELDS)[number];
export type BookFields = Pick<CatalogRecord, BookField>;
export type SheetBook = BookFields & { id: string };

/**
 * One change to one book; the id is the book. `was` is what the phone saw of the fields it changes (of
 * all of them for a delete), so the script can tell when the sheet moved on. A delete's `to` holds the
 * edits queued before it: they are written with it, so that an Undo finds them.
 */
export type SyncOp =
  | { op: 'add'; id: string; book: BookFields }
  | { op: 'set'; id: string; was: Partial<BookFields>; to: Partial<BookFields> }
  | { op: 'del'; id: string; was: BookFields; to?: Partial<BookFields> };

export interface SyncBatch {
  id: string;
  /** the script may create the tab (first upload only) */
  create: boolean;
  ops: SyncOp[];
}

export interface SyncConflict {
  id: string;
  title: string;
  /** field: sheet value kept. gone: deleted in the sheet. kept: changed there, so not deleted.
   *  copied: the id was found on two rows, so nothing was written. */
  kind: 'field' | 'gone' | 'kept' | 'copied';
  field?: BookField;
  mine?: string;
  sheet?: string;
}

/** A cell the script could not understand. */
export interface UnreadCell {
  id: string;
  field: BookField;
  text: string;
}

export interface SyncDoc {
  /** +1 on every change */
  seq: number;
  sheetId: string;
  /** the books as the sheet last confirmed them */
  base: SheetBook[];
  /** the one batch being sent, resent unchanged until answered */
  inflight: SyncBatch | null;
  /** later edits, at most one op per book */
  outbox: SyncOp[];
  /** ids the safety stop is protecting */
  held: string[];
  /** vanished from the sheet, kept for "Put back"; newest first */
  removed: SheetBook[];
  /** from the last reply */
  unread: UnreadCell[];
  /** newest last */
  notices: SyncConflict[];
  lastSyncAt: number | null;
  /** how far the script's record of copied rows is reflected in `base`; sent with every request */
  mark: number;
}

export interface SyncConfig {
  url: string;
  secret: string;
}

export interface SyncReply {
  sheetId: string;
  books: SheetBook[];
  unread: UnreadCell[];
  conflicts: SyncConflict[];
  /** conflicts not listed */
  more: number;
  /** ids of the rows the sheet keeps, marked deleted: those books have not moved to a new id */
  deleted?: string[];
  /** the script's newest mark */
  mark?: number;
  /** ids found on two rows since the mark that was sent */
  disputed?: string[];
  /** the script no longer has the list that far back: every id may be one of them */
  disputedAll?: boolean;
}

export interface PingInfo {
  sheetId: string;
  spreadsheet: string;
  hasTab: boolean;
  rows: number;
}
