// The Google Sheet sync card on the Backup tab: connecting, its status line and what a sync turns up.
// All names are made up.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatDate, formatTime } from '../src/lib/format';
import { SYNC_MESSAGES } from '../src/lib/sync/transport';
import { CatalogProvider, useCatalog, type CatalogApi } from '../src/state';
import { SheetSyncSection } from '../src/views/backup/SheetSyncSection';
import { connect, FakeSheetServer, SCRIPT_URL, SECRET, syncNow } from './helpers/fakeSheetServer';
import { call, freshIndexedDB, makeEnv, SEED } from './helpers/storeHarness';

const MASK = '[&_input]:[-webkit-text-security:disc]';

let server: FakeSheetServer;
let api!: CatalogApi;
/** the live api, in the shape the fake server's helpers drive */
const app = {
  get current() {
    return api;
  },
};

function Grab() {
  api = useCatalog();
  return null;
}

beforeEach(() => {
  freshIndexedDB();
  server = new FakeSheetServer().install();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.dispatchEvent(new Event('online'));
});

async function mount() {
  const env = makeEnv();
  render(
    <CatalogProvider loadSeed={async () => SEED} now={env.now} newId={env.newId}>
      <Grab />
      <SheetSyncSection />
    </CatalogProvider>,
  );
  await waitFor(() => expect(api.status).toBe('ready'));
  return env;
}

const card = () => within(screen.getByRole('region', { name: 'Google Sheet sync' }));
const status = () => card().getByRole('status');
const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const dialogNamed = (name: string) => screen.findByRole('dialog', { name });
const passphrase = () => screen.getByLabelText('Passphrase') as HTMLInputElement;
/** a closed sheet pops its history entry a moment later, which must not close the next one */
const popped = () => waitFor(() => expect(window.history.state?.sheet).toBeUndefined());
const replying = (body: object) => vi.fn(async () => new Response(JSON.stringify(body)));
const REMOVED = 'Deleted in the sheet';
const NOTICES = "Kept the sheet's version";

async function typeIn(url = SCRIPT_URL, secret = SECRET) {
  await screen.findByRole('button', { name: 'Connect' });
  fireEvent.change(screen.getByLabelText('Script address'), { target: { value: url } });
  fireEvent.change(passphrase(), { target: { value: secret } });
  click('Connect');
}

describe('connecting', () => {
  it('starts off, with no status or alert and a masked passphrase Chrome will not offer to save', async () => {
    await mount();
    expect(card().queryByRole('status')).toBeNull();
    expect(card().queryByRole('alert')).toBeNull();
    expect(card().getByText(/Your other tabs are not touched/)).toBeInTheDocument();

    const field = passphrase();
    expect(field).toHaveAttribute('type', 'text');
    expect(field).toHaveAttribute('autocomplete', 'off');
    expect(field).toHaveAttribute('autocapitalize', 'none');
    expect(field).toHaveAttribute('spellcheck', 'false');
    expect(field.parentElement).toHaveClass(MASK);
    click('Show passphrase');
    expect(field.parentElement).not.toHaveClass(MASK);
    expect(field).toHaveAttribute('type', 'text');
    click('Hide passphrase');
    expect(field.parentElement).toHaveClass(MASK);
  });

  it('asks before an upload, clears the passphrase, and resumes without asking after a disconnect', async () => {
    const env = await mount();
    await typeIn();
    let dialog = await dialogNamed('Upload your library?');
    expect(dialog).toHaveTextContent(
      '3 books will be copied to app_books in "Test Books". Rows already there are matched by ID; nothing is deleted, and where they differ the sheet wins.',
    );
    expect(dialog).toHaveTextContent('Tip: download a full backup first.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(server.requests.map((r) => r.action)).toEqual(['ping']);
    expect(api.sheet.mode).toBe('off');
    await popped();

    click('Connect');
    dialog = await dialogNamed('Upload your library?');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload and sync' }));
    const upToDate = `Up to date. Last synced ${formatDate(env.now())}, ${formatTime(env.now())}.`;
    await waitFor(() => expect(status()).toHaveTextContent(upToDate));
    expect(server.ids()).toHaveLength(3);
    expect(screen.queryByLabelText('Passphrase')).toBeNull();
    expect(card().queryByText(/Your other tabs are not touched/)).toBeNull();
    await popped();

    click('Disconnect');
    dialog = await dialogNamed('Stop syncing?');
    expect(dialog).toHaveTextContent('The script address and passphrase are erased from this phone and your books stay here.');
    expect(dialog).not.toHaveTextContent('unsent');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, stop syncing' }));
    expect(await screen.findByText('Not syncing.')).toBeInTheDocument();
    expect(passphrase().value).toBe('');

    await typeIn();
    await waitFor(() => expect(api.sheet.mode).toBe('connected'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(status()).toHaveTextContent('Up to date.'));
  });

  it('offers to join a tab that already holds a library, then lists what is not in it', async () => {
    server.hasTab = true;
    server.addByHand({ title: 'Typed One' });
    server.addByHand({ title: 'Typed Two' });
    await mount();
    await typeIn();
    const dialog = await dialogNamed('Join your synced library?');
    expect(dialog).toHaveTextContent(
      'app_books already has 2 rows. Books you added or changed on this phone are sent; everything else is taken from the sheet. Nothing in the sheet is deleted, and where they differ the sheet wins.',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Join and sync' }));

    const removed = await screen.findByRole('group', { name: REMOVED });
    expect(removed).toHaveTextContent('Deleted in the sheet: 3 books were removed from this phone.');
    expect(removed).toHaveTextContent('The Circus Ship');
    expect(api.stats.owned).toBe(2);

    fireEvent.click(within(removed).getByRole('button', { name: 'Put them back in the sheet' }));
    await waitFor(() => expect(server.ids()).toHaveLength(5));
    await waitFor(() => expect(screen.queryByRole('group', { name: REMOVED })).toBeNull());
    expect(api.stats.owned).toBe(5);
  });

  it('says why connecting failed, with what Google said', async () => {
    await mount();
    await typeIn('https://example.test/exec');
    expect(await card().findByRole('alert')).toHaveTextContent(SYNC_MESSAGES['bad-url']);
    expect(server.requests).toHaveLength(0);

    await typeIn(SCRIPT_URL, 'not it');
    await waitFor(() => expect(card().getByRole('alert')).toHaveTextContent(SYNC_MESSAGES['wrong-passphrase']));

    vi.stubGlobal('fetch', replying({ ok: false, v: 1, error: 'no-spreadsheet', detail: 'Exception: not available' }));
    await typeIn();
    await waitFor(() =>
      expect(card().getByRole('alert')).toHaveTextContent(`${SYNC_MESSAGES['no-spreadsheet']} Google said: Exception: not available`),
    );
    expect(api.sheet.mode).toBe('off');
  });

  it('is off in a browser that cannot save', async () => {
    vi.stubGlobal('indexedDB', undefined);
    await mount();
    expect(await screen.findByText('This browser cannot save data, so sync is off.')).toBeInTheDocument();
    expect(button('Connect')).toBeDisabled();
    expect(screen.getByLabelText('Script address')).toBeDisabled();
    expect(passphrase()).toBeDisabled();
  });
});

describe('a connected sync', () => {
  it('shows what it is doing, why it failed and what is waiting', async () => {
    await mount();
    await connect(app);
    const release = server.hold();
    click('Sync now');
    await waitFor(() => expect(status()).toHaveTextContent('Syncing…'));
    expect(button('Sync now')).toBeDisabled();
    await act(async () => release());
    await waitFor(() => expect(status()).toHaveTextContent('Up to date.'));

    vi.stubGlobal('fetch', replying({ ok: false, v: 1, error: 'bad-headers', detail: 'missing: note' }));
    click('Sync now');
    await waitFor(() => expect(status()).toHaveTextContent(`${SYNC_MESSAGES['bad-headers']} Google said: missing: note`));

    server.install();
    const offline = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event('offline')));
    await call(() => api.addLibraryBook({ title: 'Made Up Book' }));
    expect(status()).toHaveTextContent('1 change waiting. They will be sent when you are online.');

    offline.mockRestore();
    act(() => void window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(status()).toHaveTextContent('Up to date.'));
    expect(server.ids()).toHaveLength(4);
  });

  it.each(['unreachable', 'timeout', 'busy'])('says in plain words that a change is safe when a sync fails: %s', async (how) => {
    await mount();
    await connect(app);
    vi.stubGlobal('fetch', async () => {
      if (how === 'busy') return new Response(JSON.stringify({ ok: false, v: 1, error: 'busy' }));
      throw new TypeError('Failed to fetch');
    });
    await call(() => api.addLibraryBook({ title: 'Made Up Book' }));
    await syncNow(app);

    const text = status().textContent!;
    expect(text).toContain('1 change is saved on this phone and will be sent later.');
    expect(text).not.toContain('Incognito');
    expect(status()).not.toHaveClass('text-crimson');
  });

  it('says how to fix a changed passphrase, and names fields as the card does', async () => {
    await mount();
    await connect(app);
    const reply = await (await server.fetch(SCRIPT_URL, { body: JSON.stringify({ action: 'sync', secret: SECRET, sheetId: server.sheetId, batch: null }) })).json();
    const conflicts = [{ id: 'owned:english:1', title: 'The Circus Ship', kind: 'gone', mine: 'copyCount: 2; ageGroups: K, M; note: x' }];
    vi.stubGlobal('fetch', replying({ ...reply, conflicts }));
    await syncNow(app);
    expect(screen.getByRole('group', { name: NOTICES })).toHaveTextContent('(copies: 2; age group: K, M; note: x)');

    vi.stubGlobal('fetch', replying({ ok: false, v: 1, error: 'wrong-passphrase' }));
    await syncNow(app);
    expect(status()).toHaveTextContent('Tap Disconnect, then connect again. Your unsent changes are kept.');
    expect(status()).toHaveTextContent('You will need the script address and passphrase again.');
    expect(status().textContent).not.toContain('saved on this phone');
  });

  it.each([
    ['script-error', { ok: false, v: 1, error: 'script-error' }, ''],
    [
      'not-the-script',
      { hello: 'there' },
      'As a last resort, tap Disconnect, then connect again: you will need the script address and passphrase again.',
    ],
  ] as const)('says first that changes are saved when the script answers wrongly: %s', async (reason, body, advice) => {
    await mount();
    await connect(app);
    vi.stubGlobal('fetch', replying(body));
    await call(() => api.addLibraryBook({ title: 'Made Up Book' }));
    await syncNow(app);

    const text = status().textContent!;
    expect(text.startsWith(`1 change is saved on this phone. ${SYNC_MESSAGES[reason]}`)).toBe(true);
    expect(text).toContain(advice);
    expect(text.includes('Disconnect')).toBe(advice !== '');
    expect(status()).toHaveClass('text-crimson');
  });

  it('calls being offline with nothing waiting what it is, not a failure', async () => {
    await mount();
    await connect(app);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await syncNow(app);
    expect(status()).toHaveTextContent('Offline. Changes are saved on this phone and sent when you are online. Last synced');
    expect(status()).not.toHaveClass('text-crimson');
  });

  it('retries when the network comes back while a request is still failing', async () => {
    await mount();
    await connect(app);
    let drop!: () => void;
    const held = new Promise<void>((resolve) => (drop = resolve));
    const failing = vi.fn(async (): Promise<Response> => {
      await held;
      server.install();
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', failing);
    await call(() => api.addLibraryBook({ title: 'Made Up Book' }));
    click('Sync now');
    await waitFor(() => expect(failing).toHaveBeenCalled());
    act(() => void window.dispatchEvent(new Event('online')));
    await act(async () => drop());
    await waitFor(() => expect(api.sheet.pending).toBe(0));
    expect(api.sheet.error).toBeNull();
    expect(server.ids()).toHaveLength(4);
  });

  it('does not ask again by itself after the missing books came back', async () => {
    await mount();
    await connect(app);
    const rows = server.rows;
    server.rows = [];
    await syncNow(app);
    click('Remove them from this phone');
    await dialogNamed('Remove these books from this phone?');
    server.rows = rows;
    await syncNow(app);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    server.rows = [];
    await syncNow(app);
    expect(card().getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('pauses when the books vanish from the sheet, and can put them back', async () => {
    await mount();
    for (const title of ['Extra One', 'Extra Two', 'Extra Three', 'Extra Four']) await call(() => api.addLibraryBook({ title }));
    await connect(app);
    server.rows = [];
    click('Sync now');

    const alert = await card().findByRole('alert');
    expect(alert).toHaveTextContent('Sync paused to protect your books: 7 books are missing from the sheet.');
    expect(within(alert).getAllByRole('listitem')).toHaveLength(6);
    expect(alert).toHaveTextContent('and 2 more');
    expect(alert).toHaveTextContent('Do not use Restore this version: it rolls back every tab. Then tap Check again.');
    expect(status()).not.toHaveTextContent('Up to date');
    expect(api.stats.owned).toBe(7);

    const sent = server.requests.length;
    await waitFor(() => expect(button('Check again')).toBeEnabled());
    click('Check again');
    await waitFor(() => expect(server.requests.length).toBe(sent + 1));

    click('Put them back in the sheet');
    await waitFor(() => expect(server.ids()).toHaveLength(7));
    await waitFor(() => expect(card().queryByRole('alert')).toBeNull());
  });

  it('removes the held books only after a second yes', async () => {
    await mount();
    await connect(app);
    server.rows = [];
    await syncNow(app);

    click('Remove them from this phone');
    const dialog = await dialogNamed('Remove these books from this phone?');
    expect(dialog).toHaveTextContent('3 books will be removed from this phone');
    expect(api.stats.owned).toBe(3);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, remove them' }));
    await waitFor(() => expect(api.stats.owned).toBe(0));
    expect(card().queryByRole('alert')).toBeNull();
  });

  it('says that a change to a copied row was not made', async () => {
    await mount();
    await connect(app);
    server.copyAbove('owned:english:1', { ageGroups: ['K'] });
    await call(() => api.updateLibraryBook('owned:english:1', { copyCount: 3 }));
    await syncNow(app);

    expect(await screen.findByRole('group', { name: NOTICES })).toHaveTextContent(
      'The Circus Ship: its row was copied in the sheet, so your change was not made. Check the book and make the change again.',
    );
  });

  it('lists where the sheet was kept, and what was deleted there, until dismissed', async () => {
    await mount();
    await connect(app);
    const circus = api.byId.get('owned:english:1')!;
    const telugu = api.byId.get('owned:telugu:1')!;
    server.edit(circus.id, { copyCount: 5 });
    server.edit(telugu.id, { note: 'typed in the sheet' });
    server.markDeleted('owned:new:1');
    await call(() => api.updateLibraryBook(circus.id, { copyCount: 3 }, circus));
    await call(() => api.removeLibraryBook(telugu.id, telugu));
    await call(() => api.updateLibraryBook('owned:new:1', { note: 'signed' }));
    await syncNow(app);

    const notices = await screen.findByRole('group', { name: NOTICES });
    expect(notices).toHaveTextContent('The Circus Ship: copies is "5" (phone had "3")');
    expect(notices).toHaveTextContent('Nene Buddigane Unta: changed in the sheet, so it was not deleted');
    expect(notices).toHaveTextContent('Grihabhangam: deleted in the sheet, so your change was not applied (note: signed)');
    fireEvent.click(within(notices).getByRole('button', { name: 'OK' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: NOTICES })).toBeNull());

    const removed = screen.getByRole('group', { name: REMOVED });
    expect(removed).toHaveTextContent('1 book was removed from this phone.');
    // the Put back list is only thrown away after a second yes
    fireEvent.click(within(removed).getByRole('button', { name: 'Leave them deleted' }));
    const dialog = await dialogNamed('Leave these books deleted?');
    expect(api.sheet.removed).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, leave them deleted' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: REMOVED })).toBeNull());
  });

  it('names the cells that could not be read, and counts the differences it was not told', async () => {
    await mount();
    await connect(app);
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const reply = await (await server.fetch(url, init)).json();
      const unread = [{ id: 'owned:english:1', field: 'ageGroups', text: '10+' }];
      return new Response(JSON.stringify({ ...reply, unread, more: 2 }));
    });
    await syncNow(app);

    expect(screen.getByRole('group', { name: 'Cells that could not be read' })).toHaveTextContent('The Circus Ship: age group "10+"');
    expect(screen.getByRole('group', { name: NOTICES })).toHaveTextContent('and 2 more differences');
  });
});
