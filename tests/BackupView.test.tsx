import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../src/components/Toast';
import { CatalogProvider, useCatalog, type CatalogApi } from '../src/state';
import BackupView from '../src/views/BackupView';
import { datedFilename } from '../src/views/backup/download';
import { combineByKind, describeResult, runImport } from '../src/views/backup/importPlan';
import { freshIndexedDB, makeEnv, SEED } from './helpers/storeHarness';

// BackupView on the real provider with the small SEED: 3 owned books, 4 wishlist titles.

let api!: CatalogApi;
function Grab() {
  api = useCatalog();
  return null;
}

const saved: File[] = [];

beforeEach(() => {
  freshIndexedDB();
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
  delete (navigator as { share?: unknown }).share;
  delete (navigator as { canShare?: unknown }).canShare;
});

async function mountBackup() {
  const env = makeEnv();
  render(
    <CatalogProvider loadSeed={async () => SEED} now={env.now} newId={env.newId}>
      <ToastProvider>
        <Grab />
        <BackupView />
      </ToastProvider>
    </CatalogProvider>,
  );
  await screen.findByRole('button', { name: 'Export Updated Library CSV' });
  await waitFor(() => expect(api.status).toBe('ready'));
}

/** the file's text (a UTF-8 byte-order mark is dropped by the decoder) */
const textOf = (file: File) => new Promise<string>((resolve) => {
  const fr = new FileReader();
  fr.onload = () => resolve(String(fr.result));
  fr.readAsText(file);
});

const firstBytes = (file: File, n: number) => new Promise<number[]>((resolve) => {
  const fr = new FileReader();
  fr.onload = () => resolve(Array.from(new Uint8Array(fr.result as ArrayBuffer).slice(0, n)));
  fr.readAsArrayBuffer(file);
});

function csvFile(name: string, text: string, type = 'text/csv') {
  return new File([text], name, { type });
}

async function pick(label: string, file: File) {
  const input = screen.getByLabelText(label) as HTMLInputElement;
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });
}

const WISHLIST_CSV = ['Sr No,title,author,barcode,book_format,language', '101,Brand New Story,Ann Author,,picture_book,English', '102,Another Tale,Bo Writer,,chapter_book,English'].join('\n');
const LIBRARY_CSV = ['Code,Language,Name,Author,Illustrator,Publisher,Age Group,Notes', ',English,Imported One,Some Author,,Puffin,K,', ',Telugu,Imported Two,Other Author,,Tulika,M,2 copies'].join('\n');

describe('summary', () => {
  it('shows today\'s haul counts', async () => {
    await mountBackup();
    const summary = screen.getByRole('region', { name: 'Your fair haul' });
    expect(within(summary).getByText('in your bag')).toBeInTheDocument();
    expect(within(summary).getByText('4')).toBeInTheDocument(); // wishlist left
  });
});

describe('exports', () => {
  it('Fair Haul is disabled until something is in the bag', async () => {
    await mountBackup();
    expect(screen.getByRole('button', { name: 'Export Fair Haul CSV' })).toBeDisabled();
    expect(screen.getByText('Nothing in your bag yet.')).toBeInTheDocument();
  });

  it('Export Fair Haul CSV saves a dated .csv with the header and the bought book', async () => {
    await mountBackup();
    await act(async () => {
      await api.markBought('wishlist:2', { stall: 'B12', price: '250' });
    });
    const button = screen.getByRole('button', { name: 'Export Fair Haul CSV' });
    expect(button).toBeEnabled();
    fireEvent.click(button);

    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe(datedFilename('fair-haul', 'csv'));
    expect(saved[0].name).toMatch(/^fair-haul-\d{4}-\d{2}-\d{2}\.csv$/);
    const text = await textOf(saved[0]);
    expect(text.startsWith(`Title,Author,Publisher,Language,Stall,Price,Bought At,Listed,Record Id`)).toBe(true);
    expect(text).toContain('The Circus Ship');
    expect(text).toContain('B12');
    // CSV files carry a UTF-8 byte-order mark so Excel reads non-English letters correctly
    expect(await firstBytes(saved[0], 3)).toEqual([0xef, 0xbb, 0xbf]);
    expect(await screen.findByText(/Saved fair-haul-/)).toBeInTheDocument();
  });

  it('Export Updated Library CSV has the library columns and every owned title', async () => {
    await mountBackup();
    fireEvent.click(screen.getByRole('button', { name: 'Export Updated Library CSV' }));
    const text = await textOf(saved[0]);
    expect(saved[0].name).toMatch(/^updated-library-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(text.startsWith(`Code,Language,Name,Author,Illustrator,Publisher,Age Group,Notes`)).toBe(true);
    for (const title of ['Nene Buddigane Unta', 'The Circus Ship', 'Grihabhangam']) expect(text).toContain(title);
  });

  it('Export Remaining Wishlist CSV leaves out what was bought', async () => {
    await mountBackup();
    await act(async () => {
      await api.markBought('wishlist:1');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Export Remaining Wishlist CSV' }));
    const text = await textOf(saved[0]);
    expect(saved[0].name).toMatch(/^remaining-wishlist-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(text.startsWith(`Sr No,title,author,barcode,book_format,language`)).toBe(true);
    expect(text).not.toContain('Habber Jabber Law');
    expect(text).toContain('Tales From Shakespeare');
  });

  it('offers Share only where the browser can share files, and shares the same file', async () => {
    await mountBackup();
    expect(screen.queryByRole('button', { name: /^Share/ })).toBeNull();
    cleanup();

    const share = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    await mountBackup();
    fireEvent.click(screen.getByRole('button', { name: 'Share Updated library' }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const data = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(data.files?.[0].name).toMatch(/^updated-library-\d{4}-\d{2}-\d{2}\.csv$/);
  });
});

describe('import', () => {
  it('reads a wishlist CSV, shows what it found, and merges it', async () => {
    await mountBackup();
    await pick('Spreadsheet file', csvFile('wishlist.csv', WISHLIST_CSV));

    const sheet = await screen.findByRole('checkbox', { name: /wishlist\.csv/ });
    expect(sheet).toBeChecked();
    expect(screen.getByText('Wishlist · 2 books')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Merge/ })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Import 1 sheet' }));
    expect(await screen.findByText('Import finished')).toBeInTheDocument();
    expect(screen.getByText(/Added 2 books/)).toBeInTheDocument();
    expect(api.records.some((r) => r.title === 'Brand New Story' && r.source === 'wishlist')).toBe(true);
    expect(api.stats.wishlist).toBe(6);
  });

  it('Replace asks first, names what is overwritten, and does nothing on Cancel', async () => {
    await mountBackup();
    await pick('Spreadsheet file', csvFile('library.csv', LIBRARY_CSV));
    await screen.findByRole('checkbox', { name: /library\.csv/ });
    fireEvent.click(screen.getByRole('radio', { name: /Replace/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Import 1 sheet' }));

    const dialog = await screen.findByRole('dialog', { name: 'Replace your list?' });
    expect(dialog).toHaveTextContent('library list');
    expect(dialog).toHaveTextContent('3 books now');
    expect(dialog).toHaveTextContent('2 books');
    expect(api.stats.owned).toBe(3); // nothing happened yet

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.stats.owned).toBe(3);

    fireEvent.click(screen.getByRole('button', { name: 'Import 1 sheet' }));
    const again = await screen.findByRole('dialog', { name: 'Replace your list?' });
    await act(async () => {
      fireEvent.click(within(again).getByRole('button', { name: 'Replace and import' }));
    });
    expect(await screen.findByText('Import finished')).toBeInTheDocument();
    expect(api.stats.owned).toBe(2);
    expect(api.records.filter((r) => r.source === 'owned').map((r) => r.title).sort()).toEqual(['Imported One', 'Imported Two']);
  });

  it('a sheet can be unticked, and with nothing ticked the button says so', async () => {
    await mountBackup();
    await pick('Spreadsheet file', csvFile('wishlist.csv', WISHLIST_CSV));
    const sheet = await screen.findByRole('checkbox', { name: /wishlist\.csv/ });
    fireEvent.click(sheet);
    expect(sheet).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Tick a sheet to import' })).toBeDisabled();
  });

  it('turns away a file that is not a spreadsheet, calmly', async () => {
    await mountBackup();
    await pick('Spreadsheet file', new File(['%PDF'], 'notes.pdf', { type: 'application/pdf' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('"notes.pdf" is not a spreadsheet. Choose a .csv or .xlsx file.');
    expect(screen.getByRole('button', { name: 'Choose another file' })).toBeInTheDocument();
  });

  it('turns away an empty file and one over 15 MB', async () => {
    await mountBackup();
    await pick('Spreadsheet file', csvFile('empty.csv', ''));
    expect(await screen.findByRole('alert')).toHaveTextContent('"empty.csv" is empty.');

    const big = csvFile('huge.csv', 'a,b');
    Object.defineProperty(big, 'size', { value: 16 * 1024 * 1024 });
    await pick('Spreadsheet file', big);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('15 MB'));
  });

  it('a CSV with unknown columns offers nothing to import and explains why', async () => {
    await mountBackup();
    await pick('Spreadsheet file', csvFile('other.csv', 'foo,bar\n1,2'));
    expect(await screen.findByRole('button', { name: 'Tick a sheet to import' })).toBeDisabled();
    expect(screen.getByText('1 sheet left out')).toBeInTheDocument();
  });

  it('a fair-haul file is always merged: no Replace choice', async () => {
    await mountBackup();
    const fair = ['Title,Author,Publisher,Language,Stall,Price,Bought At,Listed,Record Id', 'Surprise Find,Somebody,,English,C4,100,2026-12-17T15:00:00,unlisted,'].join('\n');
    await pick('Spreadsheet file', csvFile('fair-haul.csv', fair));
    await screen.findByRole('checkbox', { name: /fair-haul\.csv/ });
    expect(screen.queryByRole('radio', { name: /Replace/ })).toBeNull();
    expect(screen.getByText(/always merged/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Import 1 sheet' }));
    expect(await screen.findByText('Import finished')).toBeInTheDocument();
    expect(api.fair.map((p) => p.title)).toContain('Surprise Find');
  });
});

describe('import planning', () => {
  const sheet = (kind: 'library' | 'wishlist', names: string[], sheetName: string) => ({
    kind,
    records: names.map((n, i) => ({ ...SEED.records[0], id: `${sheetName}:${i}`, title: n })),
    purchases: [],
    skipped: 1,
    warnings: ['row note'],
    sheetName,
  });

  it('joins tabs of the same kind into one import so Replace cannot erase the tab before it', async () => {
    const groups = combineByKind([sheet('library', ['a', 'b'], 'Telugu'), sheet('wishlist', ['w'], 'Wish'), sheet('library', ['c'], 'English')]);
    expect(groups.map((g) => [g.kind, g.records.length, g.skipped])).toEqual([['library', 3, 2], ['wishlist', 1, 1]]);

    const apply = vi.fn(async (r: { records: unknown[] }) => ({ added: r.records.length, updated: 0, skipped: 0, warnings: [] }));
    const run = await runImport([sheet('library', ['a', 'b'], 'Telugu'), sheet('library', ['c'], 'English')], 'replace', apply);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(run.summary.added).toBe(3);
    expect(run.failure).toBeNull();
  });

  it('stops at the first failing kind and keeps what was already applied', async () => {
    const apply = vi.fn(async (r: { kind: string; records: unknown[] }) => {
      if (r.kind === 'wishlist') throw new Error('Nothing was replaced: the file has no books with a title.');
      return { added: 2, updated: 1, skipped: 0, warnings: [] };
    });
    const run = await runImport([sheet('library', ['a', 'b'], 'T'), sheet('wishlist', ['w'], 'W')], 'replace', apply);
    expect(run.summary).toMatchObject({ added: 2, updated: 1 });
    expect(run.failure).toMatch(/Nothing was replaced/);
  });

  it('describes a sheet in plain text', () => {
    expect(describeResult(sheet('library', ['a'], 'T'))).toBe('Library list · 1 book · 1 row skipped');
  });
});

describe('full backup and restore', () => {
  it('Download backup (JSON) saves a dated file holding the schema marker', async () => {
    await mountBackup();
    await act(async () => {
      await api.markBought('wishlist:3');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Download backup (JSON)' }));
    expect(saved[0].name).toMatch(/^book-fair-backup-\d{4}-\d{2}-\d{2}\.json$/);
    const json = JSON.parse(await textOf(saved[0]));
    expect(json.schema).toBe('book-fair-companion-backup');
    expect(json.fair).toHaveLength(1);
  });

  it('Share backup hands the JSON file to the share sheet where files can be shared', async () => {
    const share = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    await mountBackup();
    fireEvent.click(screen.getByRole('button', { name: 'Share backup' }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const data = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(data.files?.[0].name).toMatch(/^book-fair-backup-\d{4}-\d{2}-\d{2}\.json$/);
  });

  it('rejects garbage without ever asking for confirmation', async () => {
    await mountBackup();
    await pick('Backup file', new File(['this is not json'], 'backup.json', { type: 'application/json' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not valid JSON');
    expect(screen.queryByRole('dialog')).toBeNull();

    await pick('Backup file', new File([JSON.stringify({ hello: 'world' })], 'other.json', { type: 'application/json' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('not a Book Fair Companion backup'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.fair).toHaveLength(0);
  });

  it('restores after a confirmation that says what is replaced', async () => {
    await mountBackup();
    await act(async () => {
      await api.markBought('wishlist:3');
      await api.markBought('wishlist:4');
    });
    const backup = api.exportBackupJson();
    await act(async () => {
      await api.clearFair();
    });
    await act(async () => {
      await api.markBought('wishlist:1');
    });
    expect(api.fair).toHaveLength(1);

    await pick('Backup file', new File([backup], 'backup.json', { type: 'application/json' }));
    const dialog = await screen.findByRole('dialog', { name: 'Restore this backup?' });
    expect(dialog).toHaveTextContent('backup.json');
    expect(dialog).toHaveTextContent('2 purchases');
    expect(dialog).toHaveTextContent('replaces everything now on this phone');
    expect(api.fair).toHaveLength(1); // still the current state

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Restore backup' }));
    });
    expect(await screen.findByText('Backup restored')).toBeInTheDocument();
    expect(api.fair.map((p) => p.recordId).sort()).toEqual(['wishlist:3', 'wishlist:4']);
  });

  it('a backup made by a newer app is refused with a clear message', async () => {
    await mountBackup();
    const newer = JSON.stringify({ schema: 'book-fair-companion-backup', version: 99, exportedAt: 'x', fair: [], overlay: {} });
    await pick('Backup file', new File([newer], 'new.json', { type: 'application/json' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('newer version of the app');
  });
});

describe('danger zone', () => {
  it('Clear fair haul says what is lost, keeps the bag on Cancel, and clears on confirm', async () => {
    await mountBackup();
    expect(screen.getByRole('button', { name: 'Clear fair haul' })).toBeDisabled();
    await act(async () => {
      await api.addLibraryBook({ title: 'My Own Book' });
      await api.markBought('wishlist:3');
      await api.logUnlisted({ title: 'Surprise Find' });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Clear fair haul' }));
    const dialog = await screen.findByRole('dialog', { name: 'Clear your fair haul?' });
    expect(dialog).toHaveTextContent('2 books');
    expect(dialog).toHaveTextContent('1 unlisted find');
    expect(dialog).toHaveTextContent('Export Fair Haul CSV first');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.fair).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Clear fair haul' }));
    await act(async () => {
      fireEvent.click(within(await screen.findByRole('dialog', { name: 'Clear your fair haul?' })).getByRole('button', { name: 'Yes, clear my haul' }));
    });
    await waitFor(() => expect(api.fair).toHaveLength(0));
    expect(await screen.findByText('Fair haul cleared. Your bag is empty.')).toBeInTheDocument();
    expect(api.stats.owned).toBe(4); // the library (with the book added by hand) is not touched
  });

  it('Reset everything restores the bundled lists and erases the bag, only after confirming', async () => {
    await mountBackup();
    await act(async () => {
      await api.addLibraryBook({ title: 'My Own Book' });
      await api.markBought('wishlist:3');
    });
    expect(api.stats.owned).toBe(4);

    fireEvent.click(screen.getByRole('button', { name: 'Reset everything to the bundled lists' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reset everything?' });
    expect(dialog).toHaveTextContent('cannot be undone');
    expect(dialog).toHaveTextContent('download a full backup first');
    expect(api.stats.owned).toBe(4);

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, reset everything' }));
    });
    await waitFor(() => expect(api.stats.owned).toBe(3));
    expect(api.fair).toHaveLength(0);
  });
});

describe('storage status', () => {
  it('reports saved-on-phone and asks the browser to protect it when it is not protected', async () => {
    const persist = vi.fn(async () => true);
    Object.defineProperty(navigator, 'storage', {
      value: { persisted: vi.fn(async () => false), persist, estimate: vi.fn(async () => ({ usage: 3 * 1048576, quota: 2 * 1073741824 })) },
      configurable: true,
    });
    await mountBackup();
    expect(screen.getByText(/Saved on this phone/)).toBeInTheDocument();
    expect(await screen.findByText(/Not protected/)).toBeInTheDocument();
    expect(await screen.findByText(/3\.0 MB/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ask the browser to protect it' }));
    await waitFor(() => expect(persist).toHaveBeenCalled());
  });
});
