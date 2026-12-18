import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import App from '../src/App';
import { countFacets, type Facet } from '../src/components/FilterModel';
import { ToastProvider } from '../src/components/Toast';
import { WishlistFilterPanel } from '../src/components/WishlistFilterPanel';
import { NO_FILTERS, wishlistFacets, type WishlistItem } from '../src/components/WishlistModel';
import seedJson from '../src/data/catalog.json';
import type { CatalogRecord, CatalogSeed } from '../src/types';
import { CatalogProvider } from '../src/state';
import LibraryView from '../src/views/LibraryView';
import WishlistView from '../src/views/WishlistView';
import { freshIndexedDB } from './helpers/storeHarness';

// Real provider + the real src/data/catalog.json. The expected numbers are derived from the seed itself,
// so regenerating it (scripts/build_data.py) does not break these tests.
// jsdom has no matchMedia, so these render the PHONE layout (filters in a bottom sheet).

const SEED = (seedJson as unknown as CatalogSeed).records;
const OWNED = SEED.filter((r) => r.source === 'owned');
const WISH = SEED.filter((r) => r.source === 'wishlist');
const n = (x: number) => x.toLocaleString('en-US');
const WN = n(WISH.length);
const ON = n(OWNED.length);
const wishOf = (formats: string[], language?: string) =>
  WISH.filter((r) => formats.includes(r.bookFormat) && (!language || r.language === language)).length;
const ownedOf = (pred: (r: CatalogRecord) => boolean) => OWNED.filter(pred).length;
const COPIES = OWNED.reduce((sum, r) => sum + r.copyCount, 0);

beforeEach(() => freshIndexedDB());
afterEach(() => {
  cleanup();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

function mount(view: 'wishlist' | 'library') {
  render(
    <CatalogProvider>
      <ToastProvider>{view === 'wishlist' ? <WishlistView /> : <LibraryView />}</ToastProvider>
    </CatalogProvider>,
  );
}

const listOf = (name: string) => screen.findByRole('list', { name });
// direct children only: a caution block inside a card has its own little list
const rowsIn = (list: HTMLElement) => Array.from(list.querySelectorAll<HTMLElement>(':scope > li'));

/** the 'x of y books' line */
function countLine(): HTMLElement {
  const el = screen.getAllByRole('status').find((s) => /of [\d,]+ books?/.test(s.textContent ?? ''));
  if (!el) throw new Error('count line not found');
  return el;
}
const text = (el: HTMLElement) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();

/** a number in the Library totals header */
const stat = (label: string) => (within(screen.getByLabelText('Library totals')).getByText(label).parentElement!.querySelector('dd') as HTMLElement).textContent;

async function openFilters() {
  fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
  return screen.findByRole('dialog', { name: 'Filters' });
}
const closeFilters = (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole('button', { name: /^(Show [\d,]+ books?|No books match)$/ }));
const option = (dialog: HTMLElement, group: string, label: RegExp) => within(within(dialog).getByRole('group', { name: group })).getByRole('button', { name: label });

async function search(name: RegExp, value: string) {
  fireEvent.change(await screen.findByRole('searchbox', { name }), { target: { value } });
}

function cardOf(title: string | RegExp): HTMLElement {
  return screen.getByRole('heading', { name: title }).closest('li') as HTMLElement;
}

describe('Wishlist tab', () => {
  it('lists the whole wishlist A-Z, 50 at a time, with a Show more button', async () => {
    mount('wishlist');
    const list = await listOf('Wishlist books');
    expect(text(countLine())).toBe(`${WN} of ${WN} books`);
    expect(rowsIn(list)).toHaveLength(50);
    // A-Z: the first titles are the digit ones
    expect(within(rowsIn(list)[0]).getByRole('heading').textContent).toMatch(/^1, 2, 3/);

    const more = screen.getByRole('button', { name: /show 50 more/i });
    expect(more).toHaveTextContent(`${n(WISH.length - 50)} left`);
    fireEvent.click(more);
    await waitFor(() => expect(rowsIn(screen.getByRole('list', { name: 'Wishlist books' }))).toHaveLength(100));
  });

  it('plain titles are quiet: a Mark Bought button, no verdict banner, and the serial number in the metadata', async () => {
    mount('wishlist');
    const first = rowsIn(await listOf('Wishlist books'))[0];
    expect(within(first).getByRole('button', { name: /^Mark Bought: 1, 2, 3/ })).toBeInTheDocument();
    expect(within(first).queryByText(/Possible Duplicate|Bought Today/)).toBeNull();
    expect(within(first).getByText(/Picture Book/)).toHaveTextContent(/^Picture Book · English · #\d+$/);
  });

  it('format and language filters narrow the count, and the option counts tell the truth', async () => {
    mount('wishlist');
    await listOf('Wishlist books');
    const dialog = await openFilters();

    // every real format is offered, none empty
    const formats = within(within(dialog).getByRole('group', { name: 'Format' })).getAllByRole('button');
    expect(formats.length).toBeGreaterThanOrEqual(9);
    expect(option(dialog, 'Format', /^Activity Book/)).toHaveTextContent(String(wishOf(['activity_book'])));
    // no Telugu titles in the wishlist data, so no Telugu option
    expect(within(within(dialog).getByRole('group', { name: 'Language' })).queryByRole('button', { name: /telugu/i })).toBeNull();

    fireEvent.click(option(dialog, 'Format', /^Board Book/));
    expect(within(dialog).getByRole('button', { name: `Show ${wishOf(['board_book'])} books` })).toBeInTheDocument();
    // a second format adds to the first
    fireEvent.click(option(dialog, 'Format', /^Poetry/));
    expect(within(dialog).getByRole('button', { name: `Show ${wishOf(['board_book', 'poetry'])} books` })).toBeInTheDocument();
    // the other groups' counts follow the current filters: board books and poetry, by language
    expect(option(dialog, 'Language', /^English/)).toHaveTextContent(new RegExp(`${wishOf(['board_book', 'poetry'], 'English')}$`));
    expect(option(dialog, 'Language', /^Bilingual/)).toHaveTextContent(new RegExp(`${wishOf(['board_book', 'poetry'], 'Bilingual')}$`));
    fireEvent.click(option(dialog, 'Format', /^Poetry/));
    expect(option(dialog, 'Language', /^English/)).toHaveTextContent(new RegExp(`${wishOf(['board_book'], 'English')}$`));
    expect(option(dialog, 'Language', /^Bilingual/)).toHaveTextContent(/ ?0$/);
    fireEvent.click(option(dialog, 'Format', /^Poetry/));
    expect(within(dialog).getByRole('button', { name: `Show ${wishOf(['board_book', 'poetry'])} books` })).toBeInTheDocument();

    closeFilters(dialog);
    await waitFor(() => expect(text(countLine())).toBe(`${wishOf(['board_book', 'poetry'])} of ${WN} books`));
    expect(screen.getByRole('button', { name: 'Filters (1)' })).toBeInTheDocument();
    expect(screen.getByText('Board Book · Poetry')).toBeInTheDocument();
    expect(rowsIn(screen.getByRole('list', { name: 'Wishlist books' })).length).toBe(50);

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(text(countLine())).toBe(`${WN} of ${WN} books`));
  });

  it('a Bilingual filter keeps only the bilingual titles', async () => {
    mount('wishlist');
    await listOf('Wishlist books');
    const dialog = await openFilters();
    fireEvent.click(option(dialog, 'Language', /^Bilingual/));
    closeFilters(dialog);
    await waitFor(() => expect(text(countLine())).toBe(`${wishOf(Array.from(new Set(WISH.map((r) => r.bookFormat))), 'Bilingual')} of ${WN} books`));
  });

  it('the search box filters the wishlist (rough spelling is fine) and combines with the filters', async () => {
    mount('wishlist');
    await listOf('Wishlist books');
    await search(/search wishlist/i, 'cricus');
    await waitFor(() => expect(screen.getByRole('heading', { name: 'The Cricus Ship' })).toBeInTheDocument());
    expect(Number(text(countLine()).split(' ')[0])).toBeLessThan(20);

    const dialog = await openFilters();
    fireEvent.click(option(dialog, 'Format', /^Board Book/));
    // counts are relative to the search text: no board book matches 'cricus'
    expect(within(dialog).getByRole('button', { name: /no books match/i })).toBeInTheDocument();
    closeFilters(dialog);
    expect(await screen.findByText('No wishlist books match')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /clear search and filters/i }));
    await waitFor(() => expect(text(countLine())).toBe(`${WN} of ${WN} books`));
  });

  it('Mark Bought flips the card to Bought Today, Undo restores it, and the status filter counts follow', async () => {
    mount('wishlist');
    await listOf('Wishlist books');
    await search(/search wishlist/i, 'cricus');
    const card = await waitFor(() => cardOf('The Cricus Ship'));
    fireEvent.click(within(card).getByRole('button', { name: 'Mark Bought: The Cricus Ship' }));

    await waitFor(() => expect(within(cardOf('The Cricus Ship')).getByText('Bought Today - In your bag')).toBeInTheDocument());
    expect(within(cardOf('The Cricus Ship')).queryByRole('button', { name: /^Mark Bought/ })).toBeNull();
    expect(await screen.findByText('In your bag: The Cricus Ship')).toBeInTheDocument();

    // status counts: 1 bought
    const dialog = await openFilters();
    const status = within(dialog).getByRole('group', { name: 'Status' });
    expect(within(status).getByRole('button', { name: /^Bought/ })).toHaveTextContent('1');
    fireEvent.click(within(dialog).getByRole('button', { name: /^Close Filters$/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const undo = within(cardOf('The Cricus Ship')).getByRole('button', { name: 'Undo: The Cricus Ship' });
    await waitFor(() => expect(undo).toBeEnabled(), { timeout: 2000 });
    fireEvent.click(undo);
    await waitFor(() => expect(within(cardOf('The Cricus Ship')).getByRole('button', { name: 'Mark Bought: The Cricus Ship' })).toBeInTheDocument());
    expect(within(cardOf('The Cricus Ship')).queryByText('Bought Today - In your bag')).toBeNull();
  });

  it("the toast and the bought card both lead to the stall and price sheet, and the saved note shows on the card", async () => {
    mount('wishlist');
    await listOf('Wishlist books');
    await search(/search wishlist/i, 'cricus');
    fireEvent.click(within(await waitFor(() => cardOf('The Cricus Ship'))).getByRole('button', { name: 'Mark Bought: The Cricus Ship' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add stall / price' }));
    const dialog = await screen.findByRole('dialog', { name: 'Stall and price' });
    fireEvent.change(within(dialog).getByLabelText('Stall'), { target: { value: 'Tulika' } });
    fireEvent.change(within(dialog).getByLabelText('Price'), { target: { value: '250' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const card = cardOf('The Cricus Ship');
    expect(await within(card).findByText(/Stall: Tulika/)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /^Edit stall \/ price: The Cricus Ship/ })).toBeInTheDocument();
  });

  it("with the 'To buy' filter a book you just marked stays put (so a double tap cannot buy the next one) until the filters change", async () => {
    mount('wishlist');
    await listOf('Wishlist books');
    await search(/search wishlist/i, 'cricus');
    const dialog = await openFilters();
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'Status' })).getByRole('button', { name: /^To buy/ }));
    closeFilters(dialog);

    const before = Number(text(countLine()).split(' ')[0]);
    fireEvent.click(within(await waitFor(() => cardOf('The Cricus Ship'))).getByRole('button', { name: 'Mark Bought: The Cricus Ship' }));
    await waitFor(() => expect(within(cardOf('The Cricus Ship')).getByText('Bought Today - In your bag')).toBeInTheDocument());
    expect(Number(text(countLine()).split(' ')[0])).toBe(before);

    // a different search forgets the pin; the bought title is now hidden by 'To buy'
    await search(/search wishlist/i, 'harold');
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'The Cricus Ship' })).toBeNull());
    await search(/search wishlist/i, 'cricus');
    await waitFor(() => expect(Number(text(countLine()).split(' ')[0])).toBe(before - 1));
    expect(screen.queryByRole('heading', { name: 'The Cricus Ship' })).toBeNull();
  });

  it("'Duplicates first' floats the Possible Duplicate in Library titles to the top, with the caution before Mark Bought", async () => {
    mount('wishlist');
    const list = await listOf('Wishlist books');
    expect(within(rowsIn(list)[0]).queryByText('Possible Duplicate in Library')).toBeNull();

    const toggle = screen.getByRole('button', { name: /possible library duplicates first/i });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    await waitFor(() => expect(within(rowsIn(screen.getByRole('list', { name: 'Wishlist books' }))[0]).getByText('Possible Duplicate in Library')).toBeInTheDocument());
    const first = rowsIn(screen.getByRole('list', { name: 'Wishlist books' }))[0];
    const notice = within(first).getByRole('group', { name: /already in your library/i });
    expect(within(notice).getByText(/Same title is in your library|Looks like a book you own/)).toBeInTheDocument();
    const mark = within(first).getByRole('button', { name: /^Mark Bought/ });
    expect(notice.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // the count is unchanged: it is a sort, not a filter
    expect(text(countLine())).toBe(`${WN} of ${WN} books`);
  });

  it("the 'Bought' status shows a calm empty state when nothing is in the bag", async () => {
    mount('wishlist');
    await listOf('Wishlist books');
    const dialog = await openFilters();
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'Status' })).getByRole('button', { name: /^Bought/ }));
    closeFilters(dialog);
    expect(await screen.findByText('Nothing in your bag yet')).toBeInTheDocument();
  });

  it('on a wide screen the filters live in a permanent rail instead of a sheet', async () => {
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    mount('wishlist');
    await listOf('Wishlist books');
    const rail = screen.getByRole('complementary', { name: 'Filters' });
    expect(screen.queryByRole('button', { name: /^Filters/ })).toBeNull();
    fireEvent.click(within(within(rail).getByRole('group', { name: 'Format' })).getByRole('button', { name: /^Comics/ }));
    await waitFor(() => expect(text(countLine())).toBe(`${wishOf(['comics'])} of ${WN} books`));
    // the quick-stats header
    expect(screen.getByText('possible duplicates')).toBeInTheDocument();
  });
});

describe('Library tab', () => {
  it('shows the totals in mono and lists the library A-Z, 50 at a time', async () => {
    mount('library');
    const list = await listOf('Library books');
    expect(stat('titles')).toBe(ON);
    expect(stat('copies')).toBe(n(COPIES));
    expect(stat('English')).toBe(n(ownedOf((r) => r.language === 'English')));
    expect(stat('Telugu')).toBe(n(ownedOf((r) => r.language === 'Telugu')));
    expect(text(countLine())).toBe(`${ON} of ${ON} books`);
    expect(rowsIn(list)).toHaveLength(50);
    fireEvent.click(screen.getByRole('button', { name: /show 50 more/i }));
    await waitFor(() => expect(rowsIn(screen.getByRole('list', { name: 'Library books' }))).toHaveLength(100));
  });

  it('rows read title, author, one plain metadata line, and Edit / Delete', async () => {
    mount('library');
    await listOf('Library books');
    await search(/search library/i, 'bhale bathu');
    const card = await waitFor(() => cardOf(/bhale bathu/i));
    expect(within(card).getByText(/Manchi pusthakam/)).toHaveTextContent(/^Manchi pusthakam · Telugu/);
    expect(within(card).getByRole('button', { name: /^Edit: / })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /^Delete: / })).toBeInTheDocument();
  });

  it('publisher, language and age filters narrow the list with live counts', async () => {
    mount('library');
    await listOf('Library books');
    const dialog = await openFilters();
    const teluguBooks = ownedOf((r) => r.language === 'Telugu');
    expect(option(dialog, 'Language', /^Telugu/)).toHaveTextContent(String(teluguBooks));
    fireEvent.click(option(dialog, 'Language', /^Telugu/));
    expect(within(dialog).getByRole('button', { name: `Show ${teluguBooks} books` })).toBeInTheDocument();
    // the Source counts follow the language
    const teluguIn = (origin: string) => ownedOf((r) => r.language === 'Telugu' && r.origin === origin);
    expect(option(dialog, 'Source', /^Telugu sheet/)).toHaveTextContent(new RegExp(`${teluguIn('Telugu')}$`));
    expect(option(dialog, 'Source', /^New sheet/)).toHaveTextContent(new RegExp(`${teluguIn('new')}$`));
    expect(within(dialog).queryByRole('button', { name: /^Register sheet/ })).toBeNull(); // Sheet3 is not in the seed
    expect(option(dialog, 'Source', /^English sheet/)).toHaveTextContent(new RegExp(`${teluguIn('English')}$`));
    // publishers are a long list: searchable, folded
    fireEvent.change(within(dialog).getByRole('searchbox', { name: 'Search publishers' }), { target: { value: 'manchi' } });
    fireEvent.click(option(dialog, 'Publisher', /^Manchi pusthakam/));
    expect(within(dialog).getByRole('button', { name: /^Show \d+ books?$/ })).toBeInTheDocument();
    closeFilters(dialog);
    await waitFor(() => expect(Number(text(countLine()).split(' ')[0])).toBeLessThanOrEqual(163));
    expect(screen.getByText('Telugu · Manchi pusthakam')).toBeInTheDocument();
    // the totals step aside while a filter is on
    expect(screen.queryByText('titles')).toBeNull();
  });

  it('Add book needs a title, then adds the book and the totals follow; Show it finds it', async () => {
    mount('library');
    await listOf('Library books');
    fireEvent.click(screen.getByRole('button', { name: 'Add book' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add book' });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Add to library' }));
    expect(await within(dialog).findByText('Enter the book title first.')).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText(/^Title/), { target: { value: 'Zebra Crossing Tales' } });
    fireEvent.change(within(dialog).getByLabelText('Author'), { target: { value: 'Test Author' } });
    fireEvent.change(within(dialog).getByLabelText('Publisher'), { target: { value: 'Tulika publishers' } });
    fireEvent.change(within(dialog).getByLabelText('Language'), { target: { value: 'English' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /^Kids/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'More copies' }));
    expect(within(dialog).getByLabelText('Copies')).toHaveValue('2');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add to library' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(stat('titles')).toBe(n(OWNED.length + 1)));
    expect(stat('copies')).toBe(n(COPIES + 2));
    fireEvent.click(await screen.findByRole('button', { name: 'Show it' }));
    const card = await waitFor(() => cardOf('Zebra Crossing Tales'));
    expect(within(card).getByText('Test Author')).toBeInTheDocument();
    expect(within(card).getByText(/Tulika publishers · English · Kids/)).toBeInTheDocument();
    expect(within(card).getByText('2 copies')).toBeInTheDocument();
  });

  it('a search with no match offers to add that title', async () => {
    mount('library');
    await listOf('Library books');
    await search(/search library/i, 'zqxvbnm');
    fireEvent.click(await screen.findByRole('button', { name: 'Add this book' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add book' });
    expect(within(dialog).getByLabelText(/^Title/)).toHaveValue('zqxvbnm');
  });

  it('Edit opens the form pre-filled and saves only what changed', async () => {
    mount('library');
    await listOf('Library books');
    await search(/search library/i, 'bhale bathu');
    const card = await waitFor(() => cardOf(/bhale bathu/i));
    fireEvent.click(within(card).getByRole('button', { name: /^Edit: / }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit book' });
    expect(within(dialog).getByLabelText(/^Title/)).toHaveValue('Bhale bathu');
    expect(within(dialog).getByLabelText('Language')).toHaveValue('Telugu');
    expect(within(dialog).getByLabelText('Publisher')).toHaveValue('Manchi pusthakam');

    fireEvent.change(within(dialog).getByLabelText('Note'), { target: { value: 'signed copy' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'More copies' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const after = await waitFor(() => cardOf(/bhale bathu/i));
    expect(within(after).getByText(/signed copy/)).toBeInTheDocument();
    expect(within(after).getByText('2 copies')).toBeInTheDocument();
    expect(await screen.findByText('Saved: Bhale bathu')).toBeInTheDocument();

    // a toast would sit on top of a sheet's buttons, so opening a sheet clears it
    fireEvent.click(within(after).getByRole('button', { name: /^Delete: / }));
    await screen.findByRole('dialog', { name: 'Remove this book?' });
    expect(screen.queryByText('Saved: Bhale bathu')).toBeNull();
  });

  it('Delete asks first (Keep it changes nothing), then removes the book and offers Undo', async () => {
    mount('library');
    await listOf('Library books');
    await search(/search library/i, 'bhale bathu');
    const card = await waitFor(() => cardOf(/bhale bathu/i));

    fireEvent.click(within(card).getByRole('button', { name: /^Delete: / }));
    let dialog = await screen.findByRole('dialog', { name: 'Remove this book?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(cardOf(/bhale bathu/i)).toBeInTheDocument();

    fireEvent.click(within(cardOf(/bhale bathu/i)).getByRole('button', { name: /^Delete: / }));
    dialog = await screen.findByRole('dialog', { name: 'Remove this book?' });
    expect(within(dialog).getByText(/you can undo/i)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove from library' }));

    await waitFor(() => expect(screen.queryByRole('heading', { name: /bhale bathu/i })).toBeNull());
    expect(await screen.findByText('Removed: Bhale bathu')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    // the book comes back with its details
    const back = await waitFor(() => cardOf(/bhale bathu/i));
    expect(within(back).getByText(/Manchi pusthakam/)).toBeInTheDocument();
    expect(await screen.findByText('Back in your library: Bhale bathu')).toBeInTheDocument();
  });
});

describe('Wishlist and Library together (App shell)', () => {
  it("a wishlist book marked bought shows up in the Library under 'Bought at this fair'", async () => {
    render(
      <CatalogProvider>
        <App />
      </CatalogProvider>,
    );
    const nav = screen.getAllByRole('navigation', { name: 'Main' })[0];
    await act(async () => {
      fireEvent.click(within(nav).getByRole('button', { name: /wishlist/i }));
    });
    await screen.findByRole('list', { name: 'Wishlist books' });
    await search(/search wishlist/i, 'cricus');
    fireEvent.click(within(await waitFor(() => cardOf('The Cricus Ship'))).getByRole('button', { name: 'Mark Bought: The Cricus Ship' }));
    await waitFor(() => expect(screen.getByLabelText('1 book in your bag today')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(within(nav).getByRole('button', { name: /library/i }));
    });
    await screen.findByRole('list', { name: 'Library books' });
    const dialog = await openFilters();
    const source = within(dialog).getByRole('group', { name: 'Source' });
    fireEvent.click(within(source).getByRole('button', { name: /^Bought at this fair/ }));
    closeFilters(dialog);

    const card = await waitFor(() => cardOf('The Cricus Ship'));
    expect(within(card).getByText('Bought Today - In your bag')).toBeInTheDocument();
    expect(text(countLine())).toBe('1 of 1 book');
    // and the library's own totals never counted it
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(stat('titles')).toBe(ON));
  });
});

describe('filter building blocks', () => {
  it('countFacets counts each option as if it were tapped, given the OTHER facets only', () => {
    type Item = { color: string; size: string };
    const items: Item[] = [
      { color: 'red', size: 's' },
      { color: 'red', size: 'm' },
      { color: 'blue', size: 'm' },
      { color: 'blue', size: 'l' },
    ];
    const facets: Facet<Item>[] = [
      { id: 'color', values: (i) => i.color },
      { id: 'size', values: (i) => i.size },
    ];
    const c = countFacets(items, facets, { color: ['red'] });
    // sizes among red items only; colours ignore their own selection, so blue still shows what tapping it would add
    expect([...c.size.entries()]).toEqual([['s', 1], ['m', 1]]);
    expect(c.color.get('red')).toBe(2);
    expect(c.color.get('blue')).toBe(2);
    const both = countFacets(items, facets, { color: ['red'], size: ['m'] });
    expect(both.color.get('red')).toBe(1);
    expect(both.color.get('blue')).toBe(1);
    expect(both.size.get('s')).toBe(1);
  });

  it('the wishlist panel offers a Genre group only when some title has a genre', () => {
    const item = (id: string, genre: string): WishlistItem => ({
      record: { id, source: 'wishlist', title: id, author: '', illustrator: '', publisher: '', language: 'English', bookFormat: 'poetry', genre, ageGroups: [], copyCount: 0, note: '', origin: 'Books to buy', dupCount: 1, srNos: [1], ownedMatches: [] } as CatalogRecord,
      sortKey: id,
      overlaps: [],
    });
    const plain = [item('a', ''), item('b', '')];
    const withGenre = [item('a', 'Mystery'), item('b', '')];
    const draw = (items: WishlistItem[]) => {
      const facets = wishlistFacets(new Set());
      return render(<WishlistFilterPanel allItems={items} items={items} facets={facets} filters={NO_FILTERS} onChange={() => undefined} />);
    };
    const first = draw(plain);
    expect(screen.queryByRole('group', { name: 'Genre' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Language' })).toBeNull(); // one language: nothing to choose
    first.unmount();
    draw(withGenre);
    expect(within(screen.getByRole('group', { name: 'Genre' })).getByRole('button', { name: /^Mystery/ })).toBeInTheDocument();
  });
});
