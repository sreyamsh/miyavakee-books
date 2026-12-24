// What Google Sheet sync changes elsewhere: the app-wide banner, the Library's edit, delete and undo,
// and the reset, restore and import cards on the Backup tab. All names are made up.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { ToastProvider } from '../src/components/Toast';
import { CatalogProvider, useCatalog, type CatalogApi } from '../src/state';
import { BackupJsonSection } from '../src/views/backup/BackupJsonSection';
import { DangerZone } from '../src/views/backup/DangerZone';
import { ImportSection } from '../src/views/backup/ImportSection';
import LibraryView from '../src/views/LibraryView';
import { connect, FakeSheetServer, syncNow } from './helpers/fakeSheetServer';
import { call, freshIndexedDB, makeEnv, SEED } from './helpers/storeHarness';

let server: FakeSheetServer;
let api!: CatalogApi;
/** the live api, in the shape the fake server's helpers drive */
const app = {
  get current() {
    return api;
  },
};
const saved: File[] = [];

function Grab() {
  api = useCatalog();
  return null;
}

beforeEach(() => {
  freshIndexedDB();
  server = new FakeSheetServer().install();
  saved.length = 0;
  // jsdom has no object URLs and does not download: capture what would be saved
  URL.createObjectURL = vi.fn((blob: Blob) => {
    saved.push(blob as File);
    return `blob:test/${saved.length}`;
  });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount(ui: ReactNode) {
  const env = makeEnv();
  render(
    <CatalogProvider loadSeed={async () => SEED} now={env.now} newId={env.newId}>
      <Grab />
      {ui}
    </CatalogProvider>,
  );
  await waitFor(() => expect(api.status).toBe('ready'));
}

const mountView = (view: ReactNode) => mount(<ToastProvider>{view}</ToastProvider>);
const replying = (body: object) => vi.fn(async () => new Response(JSON.stringify(body)));
const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const dialogNamed = (name: string) => screen.findByRole('dialog', { name });
const press = (dialog: HTMLElement, name: string) => fireEvent.click(within(dialog).getByRole('button', { name }));
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

async function pick(label: string, file: File) {
  await act(async () => {
    fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } });
  });
}

describe('the attention banner', () => {
  it('shows only when the owner has something to do, and leads to the Backup tab', async () => {
    await mount(<App />);
    await connect(app);
    const banner = () => screen.queryByText('Google Sheet sync needs attention.');
    expect(banner()).toBeNull();

    vi.stubGlobal('fetch', replying({ ok: false, v: 1, error: 'busy' }));
    await syncNow(app);
    expect(api.sheet.error?.reason).toBe('busy');
    expect(banner()).toBeNull();

    vi.stubGlobal('fetch', replying({ ok: false, v: 1, error: 'wrong-passphrase' }));
    await syncNow(app);
    expect(banner()).toBeInTheDocument();

    server.install();
    await syncNow(app);
    expect(banner()).toBeNull();

    server.removeRow('owned:english:1');
    await syncNow(app);
    expect(banner()).toBeInTheDocument();
    click('View');
    expect(await screen.findByRole('group', { name: 'Deleted in the sheet' })).toHaveTextContent('The Circus Ship');

    await call(() => api.sheet.disconnect());
    expect(banner()).toBeNull();
  });
});

describe('the Library tab while synced', () => {
  const ID = 'owned:english:1';

  async function library() {
    await mountView(<LibraryView />);
    await connect(app);
    await screen.findByRole('list', { name: 'Library books' });
  }

  const refused = async (dialog: HTMLElement) =>
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('changed in the Google Sheet while you were editing');

  it('does not save an edit sheet opened before a sync that changed the book', async () => {
    await library();
    click('Edit: The Circus Ship');
    const dialog = await dialogNamed('Edit book');
    server.edit(ID, { copyCount: 5 });
    await syncNow(app);
    press(dialog, 'More copies'); // 2 -> 3, from the book as the sheet opened with it
    press(dialog, 'Save changes');
    await refused(dialog);
    await syncNow(app);

    expect(server.book(ID)?.copyCount).toBe(5);
    expect(api.sheet).toMatchObject({ pending: 0, notices: [] });
  });

  it('does not remove a book that changed since its delete was asked for', async () => {
    await library();
    click('Delete: The Circus Ship');
    const dialog = await dialogNamed('Remove this book?');
    server.edit(ID, { note: 'typed in the sheet' });
    await syncNow(app);
    press(dialog, 'Remove from library');
    await refused(dialog);

    expect(server.book(ID)?.note).toBe('typed in the sheet');
    expect(api.byId.get(ID)?.note).toBe('typed in the sheet');
    expect(api.sheet).toMatchObject({ pending: 0, notices: [] });
  });

  it('Undo brings back the same book under the same id, in the sheet too', async () => {
    await library();
    click('Delete: The Circus Ship');
    press(await dialogNamed('Remove this book?'), 'Remove from library');
    await closed();
    await syncNow(app);
    expect(server.ids()).not.toContain(ID);

    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Back in your library: The Circus Ship')).toBeInTheDocument();
    await syncNow(app);
    expect(server.ids()).toEqual(['owned:telugu:1', ID, 'owned:new:1']);
    expect(api.byId.get(ID)?.title).toBe('The Circus Ship');
  });

  it('files a book typed into the sheet under its own source', async () => {
    await library();
    server.addByHand({ title: 'Typed In The Sheet' });
    await syncNow(app);
    fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
    const source = within(await dialogNamed('Filters')).getByRole('group', { name: 'Source' });
    expect(within(source).getByRole('button', { name: /Added in the sheet/ })).toBeInTheDocument();
  });
});

describe('reset while synced', () => {
  const RESET = 'Reset everything to the bundled lists';
  const askReset = () => {
    click(RESET);
    return dialogNamed('Reset everything?');
  };

  it('says nothing about a sheet when there is none', async () => {
    await mountView(<DangerZone />);
    const dialog = await askReset();
    expect(dialog).not.toHaveTextContent('Google Sheet');
    expect(within(dialog).queryByRole('button', { name: 'Download a backup first' })).toBeNull();
  });

  it('waits while a connected sync has unsent changes', async () => {
    await mountView(<DangerZone />);
    await connect(app);
    expect(button(RESET)).toBeEnabled();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await call(() => api.addLibraryBook({ title: 'Made Up Book' }));
    expect(button(RESET)).toBeDisabled();
    expect(screen.getByText('1 change is not in the sheet yet. Sync first, or disconnect.')).toBeInTheDocument();
  });

  it('points at the missing-books question, not at syncing, while books are held', async () => {
    await mountView(<DangerZone />);
    await connect(app);
    server.rows = [];
    await syncNow(app);
    expect(button(RESET)).toBeDisabled();
    expect(screen.getByText('3 changes are not in the sheet yet. Answer the missing-books warning above first, or disconnect.')).toBeInTheDocument();
  });

  it('after disconnecting warns what would be lost, offers a backup and leaves the sheet alone', async () => {
    await mountView(<DangerZone />);
    await connect(app);
    vi.stubGlobal('fetch', replying({ ok: false, v: 1, error: 'script-failed' }));
    await call(() => api.addLibraryBook({ title: 'Made Up Book' }));
    await syncNow(app);
    await call(() => api.sheet.disconnect());

    const dialog = await askReset();
    expect(dialog).toHaveTextContent('Also disconnects the Google Sheet. The sheet is not changed.');
    expect(dialog).toHaveTextContent('1 book has changes that are only on this phone and will be lost.');
    expect(dialog).toHaveTextContent('The last sync failed, so the sheet may not have all your books.');
    press(dialog, 'Download a backup first');
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toMatch(/^book-fair-backup-\d{4}-\d{2}-\d{2}\.json$/);
    expect(dialog).toHaveTextContent(`Saved ${saved[0].name}.`);

    press(dialog, 'Yes, reset everything');
    await waitFor(() => expect(api.sheet.mode).toBe('off'));
    expect(api.stats.owned).toBe(3);
    expect(server.ids()).toHaveLength(3);
  });
});

describe('restore and import while synced', () => {
  const LIBRARY_CSV = ['Code,Language,Name,Author,Illustrator,Publisher,Age Group,Notes', ',English,Imported One,Some Author,,Puffin,K,'].join('\n');
  const WISHLIST_CSV = ['Sr No,title,author,barcode,book_format,language', '101,Brand New Story,Ann Author,,picture_book,English'].join('\n');
  const csv = (name: string, text: string) => new File([text], name, { type: 'text/csv' });
  const NOTE = 'Replace is off while your library is synced with the Google Sheet.';

  it('says how many library books a restore added back', async () => {
    await mountView(<BackupJsonSection />);
    const json = api.exportBackupJson();
    await connect(app);
    const restore = async () => {
      await pick('Backup file', new File([json], 'backup.json', { type: 'application/json' }));
      press(await dialogNamed('Restore this backup?'), 'Restore backup');
      await closed();
    };
    await restore();
    expect(await screen.findByText('No library books were missing.')).toBeInTheDocument();

    server.markDeleted('owned:english:1');
    await syncNow(app);
    await restore();
    expect(await screen.findByText('1 missing library book added back.')).toBeInTheDocument();
  });

  it.each(['connected', 'paused'] as const)('says that restoring only adds back missing books (%s)', async (mode) => {
    await mountView(<BackupJsonSection />);
    await connect(app);
    if (mode === 'paused') await call(() => api.sheet.disconnect());
    await pick('Backup file', new File([api.exportBackupJson()], 'backup.json', { type: 'application/json' }));
    const dialog = await dialogNamed('Restore this backup?');
    expect(dialog).toHaveTextContent(
      'Your library is synced with the Google Sheet, so restoring only adds back missing books. It does not change or remove any. Your fair haul and wishlist changes are replaced.',
    );
    expect(dialog).not.toHaveTextContent('replaces everything now on this phone');
  });

  it('offers no Replace for a library file, even disconnected, and keeps it for a wishlist', async () => {
    await mountView(<ImportSection />);
    await connect(app);
    await call(() => api.sheet.disconnect());

    await pick('Spreadsheet file', csv('library.csv', LIBRARY_CSV));
    await screen.findByRole('checkbox', { name: /library\.csv/ });
    expect(screen.getByRole('radio', { name: /Merge/ })).toBeChecked();
    expect(screen.queryByRole('radio', { name: /Replace/ })).toBeNull();
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    click('Import 1 sheet');
    expect(await screen.findByText('Import finished')).toBeInTheDocument();
    expect(api.stats.owned).toBe(4);

    await pick('Spreadsheet file', csv('wishlist.csv', WISHLIST_CSV));
    await screen.findByRole('checkbox', { name: /wishlist\.csv/ });
    expect(screen.getByRole('radio', { name: /Replace/ })).toBeInTheDocument();
    expect(screen.queryByText(NOTE)).toBeNull();
  });
});
