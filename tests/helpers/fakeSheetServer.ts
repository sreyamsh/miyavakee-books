// A stand-in for the sheet script: the app_books rows in memory behind a fake fetch. It follows the
// protocol's ops table, conflicts, copied ids and replay, and lets a test edit the sheet by hand, lose a
// reply or hold one back. All names and addresses are made up.

import { vi } from 'vitest';
import { canonField, sameValue } from '../../src/lib/sync/books';
import { BOOK_FIELDS, type BookFields, type SheetBook, type SyncBatch, type SyncConflict, type SyncOp } from '../../src/lib/sync/types';
import type { CatalogApi } from '../../src/state/catalogContext';
import type { ConnectPlan } from '../../src/state/syncReducers';
import { call } from './storeHarness';

export const SCRIPT_URL = 'https://script.google.com/macros/s/made-up-test-deployment/exec';
export const SECRET = 'made-up-passphrase';

interface Row {
  book: SheetBook;
  deleted: boolean;
}

export interface RequestBody {
  action: 'ping' | 'sync';
  secret: string;
  sheetId?: string;
  batch?: SyncBatch | null;
  mark?: number;
}

const show = (v: unknown) => (Array.isArray(v) ? v.join(', ') : String(v));

function canonical(from: Partial<BookFields>): BookFields {
  return Object.fromEntries(BOOK_FIELDS.map((f) => [f, canonField(f, from[f])])) as BookFields;
}

const holds = (row: BookFields, book: BookFields) => BOOK_FIELDS.every((f) => sameValue(row[f], book[f]));

export class FakeSheetServer {
  readonly sheetId = 'made-up-sheet-id';
  hasTab = false;
  rows: Row[] = [];
  readonly requests: RequestBody[] = [];
  private answered: { id: string; conflicts: SyncConflict[] } | null = null;
  private typed = 0;
  /** ids found on two rows, each with the mark it was found at */
  private disputes: Record<string, number> = {};
  private mark = 0;
  private toLose = 0;
  private gate: Promise<void> | null = null;

  readonly fetch = vi.fn(async (_url: string, init: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init.body)) as RequestBody;
    this.requests.push(body);
    if (body.action === 'sync') await this.gate;
    const reply = this.answer(body);
    if (this.toLose > 0) {
      this.toLose--;
      throw new TypeError('The connection was lost.');
    }
    return new Response(JSON.stringify(reply));
  });

  install(): this {
    vi.stubGlobal('fetch', this.fetch);
    return this;
  }

  /** The script does its work, but the answer never reaches the phone. */
  loseNextReply(): void {
    this.toLose++;
  }

  /** Sync replies wait until the returned function is called; pings are still answered. */
  hold(): () => void {
    let release!: () => void;
    this.gate = new Promise<void>((resolve) => (release = resolve));
    return () => {
      this.gate = null;
      release();
    };
  }

  // ---------- the sheet, as a person sees and edits it ----------

  books(): SheetBook[] {
    return this.rows.filter((r) => !r.deleted).map((r) => r.book);
  }

  ids(): string[] {
    return this.books().map((b) => b.id);
  }

  book(id: string): SheetBook | undefined {
    return this.books().find((b) => b.id === id);
  }

  edit(id: string, patch: Partial<BookFields>): void {
    const row = this.row(id)!;
    row.book = { id, ...canonical({ ...row.book, ...patch }) };
  }

  addByHand(fields: Partial<BookFields>): string {
    const id = `owned:sheet:${++this.typed}`;
    this.rows.push({ book: { id, ...canonical(fields) }, deleted: false });
    return id;
  }

  /** A row copied, id and all, above the original: how a co-owner may start a new book. */
  copyAbove(id: string, patch: Partial<BookFields> = {}): void {
    const at = this.rows.findIndex((r) => r.book.id === id);
    const { book, deleted } = this.rows[at];
    this.rows.splice(at, 0, { book: { id, ...canonical({ ...book, ...patch }) }, deleted });
  }

  markDeleted(id: string): void {
    this.row(id)!.deleted = true;
  }

  removeRow(id: string): void {
    this.rows = this.rows.filter((r) => r.book.id !== id);
  }

  // ---------- the script ----------

  private row(id: string): Row | undefined {
    return this.rows.find((r) => r.book.id === id);
  }

  /** The first row with an id keeps it, later ones get new ids, and the id is noted as copied. */
  private identify(): void {
    const seen = new Set<string>();
    const repeated: string[] = [];
    for (const row of this.rows) {
      if (seen.has(row.book.id)) {
        repeated.push(row.book.id);
        row.book = { ...row.book, id: `owned:sheet:${++this.typed}` };
      }
      seen.add(row.book.id);
    }
    if (!repeated.length) return;
    this.mark++;
    for (const id of repeated) this.disputes[id] = this.mark;
  }

  private answer({ action, secret, sheetId, batch, mark = 0 }: RequestBody): object {
    const refuse = (error: string) => ({ ok: false, v: 1, error });
    if (secret !== SECRET) return refuse('wrong-passphrase');
    const about = { ok: true, v: 1, sheetId: this.sheetId };
    if (action === 'ping') return { ...about, spreadsheet: 'Test Books', hasTab: this.hasTab, rows: this.rows.length };
    if (sheetId !== this.sheetId) return refuse('wrong-sheet');
    const existed = this.hasTab;
    if (!existed && !batch?.create) return refuse('no-tab');
    this.hasTab = true;
    this.identify();

    let conflicts: SyncConflict[] = [];
    if (batch && existed && this.answered?.id === batch.id) {
      conflicts = this.answered.conflicts; // replay: nothing is applied again
    } else if (batch) {
      conflicts = batch.ops.flatMap((op, i) => this.apply(op, batch.create, mark, `owned:added:${batch.id}:${i}`));
      this.answered = { id: batch.id, conflicts };
    }
    const deleted = this.rows.filter((r) => r.deleted).map((r) => r.book.id);
    const disputed = Object.keys(this.disputes).filter((id) => this.disputes[id] > mark);
    return { ...about, books: this.books(), unread: [], deleted, conflicts, more: 0, mark: this.mark, disputed };
  }

  private apply(op: SyncOp, create: boolean, seen: number, fresh: string): SyncConflict[] {
    const { id } = op;
    let row = this.row(id);
    // copied since the phone last heard: it may mean the other row
    const copied = !create && (this.disputes[id] ?? 0) > seen;
    const title = row?.book.title ?? '';

    if (op.op === 'add') {
      const book = canonical(op.book);
      let free = id;
      // an add is never refused: where the id may now name another book, it gets a row of its own
      if (!create && row && !holds(row.book, book) && (copied || (row.deleted && id in this.disputes))) {
        free = fresh;
        if (this.row(free)) return [];
        row = undefined;
      }
      if (!row) {
        this.rows.push({ book: { id: free, ...book }, deleted: false });
        return [];
      }
      if (row.deleted && create) return [{ id, title, kind: 'gone' }];
      row.deleted = false;
      const found = row.book;
      return BOOK_FIELDS.filter((f) => !sameValue(found[f], book[f])).map((f) => ({ id, title, kind: 'field', field: f, mine: show(book[f]), sheet: show(found[f]) }));
    }

    if (copied) return [{ id, title: '', kind: 'copied' }];

    if (op.op === 'set') {
      const keys = BOOK_FIELDS.filter((f) => f in op.to);
      if (!row || row.deleted) {
        return [{ id, title, kind: 'gone', mine: keys.map((f) => `${f}: ${show(op.to[f])}`).join('; ') }];
      }
      const target = row;
      return keys.flatMap((f): SyncConflict[] => {
        const to = canonField(f, op.to[f]);
        if (sameValue(target.book[f], to)) return [];
        if (!sameValue(target.book[f], canonField(f, op.was[f]))) return [{ id, title, kind: 'field', field: f, mine: show(to), sheet: show(target.book[f]) }];
        target.book = { ...target.book, [f]: to };
        return [];
      });
    }

    if (!row) return [{ id, title, kind: 'gone' }];
    if (row.deleted) return [];
    const was = canonical(op.was);
    const to = { ...was, ...op.to };
    const found = row.book;
    if (!BOOK_FIELDS.every((f) => sameValue(found[f], was[f]) || sameValue(found[f], canonField(f, to[f])))) return [{ id, title, kind: 'kept' }];
    // edits made before the delete go with it
    row.book = { id, ...canonical({ ...found, ...op.to }) };
    row.deleted = true;
    return [];
  }
}

// ---------- driving the app ----------

type Result = { current: CatalogApi };

/** Runs a sync, or waits for the one already running. */
export function syncNow(result: Result): Promise<void> {
  return call(() => result.current.sheet.syncNow());
}

/** What the Backup screen does: check, confirm, and here wait for the first sync too. */
export async function connect(result: Result): Promise<ConnectPlan> {
  const checked = await call(() => result.current.sheet.check(SCRIPT_URL, SECRET));
  if (!checked.ok) throw new Error(checked.reason);
  await call(() => result.current.sheet.connect(checked.value));
  await syncNow(result);
  return checked.value;
}
