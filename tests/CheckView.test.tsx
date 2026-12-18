import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import App from '../src/App';
import { ToastProvider } from '../src/components/Toast';
import { summarySegments } from '../src/views/check/checkModel';
import CheckView from '../src/views/CheckView';
import { CatalogProvider } from '../src/state';
import seedJson from '../src/data/catalog.json';
import type { CatalogSeed } from '../src/types';
import { freshIndexedDB } from './helpers/storeHarness';

// Real provider + the real src/data/catalog.json.
const OWNED_COUNT = (seedJson as unknown as CatalogSeed).records.filter((r) => r.source === 'owned').length.toLocaleString('en-US');

beforeEach(() => freshIndexedDB());
afterEach(() => cleanup());

async function renderCheck() {
  render(
    <CatalogProvider>
      <ToastProvider>
        <CheckView />
      </ToastProvider>
    </CatalogProvider>,
  );
  return screen.findByRole('searchbox', { name: /check a book/i });
}

async function search(box: HTMLElement, text: string) {
  await waitFor(() => expect(box).toBeEnabled());
  fireEvent.change(box, { target: { value: text } });
}

/** the <li> that holds the card whose title heading is `title` */
async function cardOf(title: string | RegExp) {
  const heading = await screen.findByRole('heading', { name: title });
  return heading.closest('li') as HTMLElement;
}

/** waits until the card for `title` shows `verdict` (cards are re-created when a book changes group) */
async function cardShowing(title: string | RegExp, verdict: string) {
  let found!: HTMLElement;
  await waitFor(() => {
    const li = screen.getByRole('heading', { name: title }).closest('li') as HTMLElement;
    expect(within(li).getByText(verdict)).toBeInTheDocument();
    found = li;
  });
  return found;
}

describe('Check screen', () => {
  it('shows the library counts and an empty bag before anything is typed', async () => {
    await renderCheck();
    expect(await screen.findByLabelText('Your lists')).toHaveTextContent(OWNED_COUNT);
    expect(screen.getAllByText(/nothing in your bag yet/i).length).toBeGreaterThan(0);
  });

  it("'sutayev' (an author) finds the owned book with a do-not-buy verdict", async () => {
    const box = await renderCheck();
    await search(box, 'sutayev');
    const card = await cardShowing(/bhale bathu/i, 'Already Owned - Do not buy');
    // the one-line summary above the list: the most urgent verdict first, in full
    expect(screen.getByText(/^\d+ owned - do not buy$/)).toBeInTheDocument();
    // metadata is plain text joined by a middle dot
    expect(within(card).getByText(/Telugu \u00b7 Manchi pusthakam/)).toBeInTheDocument();
  });

  it("'cricus' is on the wishlist; Mark Bought flips it to Bought Today and Undo restores it", async () => {
    const box = await renderCheck();
    await search(box, 'cricus');
    const card = await cardOf('The Cricus Ship');
    expect(within(card).getByText('On Your Wishlist - Safe to buy')).toBeInTheDocument();
    expect(within(card).queryByText('Possible Duplicate in Library')).toBeNull();

    fireEvent.click(within(card).getByRole('button', { name: /mark bought/i }));

    const bought = await cardShowing('The Cricus Ship', 'Bought Today - In your bag');
    expect(within(bought).queryByRole('button', { name: /mark bought/i })).toBeNull();
    // the toast offers Undo (and a stall/price note) for 5 seconds
    const undo = await screen.findByRole('button', { name: 'Undo' });
    expect(screen.getByRole('button', { name: 'Add stall / price' })).toBeInTheDocument();

    fireEvent.click(undo);
    const restored = await cardShowing('The Cricus Ship', 'On Your Wishlist - Safe to buy');
    expect(within(restored).getByRole('button', { name: /mark bought/i })).toBeInTheDocument();
  });

  it('the Undo on the bought card works once its short tap guard has passed', async () => {
    const box = await renderCheck();
    await search(box, 'cricus');
    fireEvent.click(within(await cardOf('The Cricus Ship')).getByRole('button', { name: /mark bought/i }));
    const bought = await cardShowing('The Cricus Ship', 'Bought Today - In your bag');
    const undo = within(bought).getByRole('button', { name: /^undo: the cricus ship/i });
    await waitFor(() => expect(undo).toBeEnabled(), { timeout: 2000 });
    fireEvent.click(undo);
    await cardShowing('The Cricus Ship', 'On Your Wishlist - Safe to buy');
  });

  it('adds stall and price to a purchase from the toast', async () => {
    const box = await renderCheck();
    await search(box, 'cricus');
    fireEvent.click(within(await cardOf('The Cricus Ship')).getByRole('button', { name: /mark bought/i }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add stall / price' }));
    const dialog = await screen.findByRole('dialog', { name: /stall and price/i });
    fireEvent.change(within(dialog).getByLabelText('Stall'), { target: { value: 'Tulika' } });
    fireEvent.change(within(dialog).getByLabelText('Price'), { target: { value: '250' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const card = await cardShowing('The Cricus Ship', 'Bought Today - In your bag');
    expect(await within(card).findByText(/Stall: Tulika/)).toBeInTheDocument();
    expect(within(card).getByText('250')).toBeInTheDocument();
  });

  it('a wishlist title that is also owned shows the duplicate caution before Mark Bought', async () => {
    const box = await renderCheck();
    await search(box, 'oliver twist');
    const wish = (await screen.findAllByRole('heading', { name: 'Oliver Twist' }))
      .map((h) => h.closest('li') as HTMLElement)
      .find((li) => within(li).queryByRole('button', { name: /mark bought/i }));
    expect(wish).toBeDefined();
    const card = wish!;
    expect(within(card).getByText('Possible Duplicate in Library')).toBeInTheDocument();
    const notice = within(card).getByRole('group', { name: /already in your library/i });
    expect(within(notice).getByText('Same title is in your library')).toBeInTheDocument();
    const mark = within(card).getByRole('button', { name: /mark bought/i });
    expect(mark).toBeEnabled();
    // the caution comes first in reading order
    expect(notice.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // the owned copy is announced too
    expect(screen.getAllByText('Already Owned - Do not buy').length).toBeGreaterThan(0);
  });

  it('an unknown query offers Log Unlisted Purchase; logging puts it in the bag with Undo', async () => {
    const box = await renderCheck();
    await search(box, 'zqxvbnm');
    expect(await screen.findByText('Not in your library or wishlist')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Log Unlisted Purchase' }));

    const dialog = await screen.findByRole('dialog', { name: /log unlisted purchase/i });
    expect(within(dialog).getByLabelText(/^Title/)).toHaveValue('zqxvbnm');
    fireEvent.change(within(dialog).getByLabelText('Author'), { target: { value: 'Mystery Writer' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save to my bag' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const card = await cardShowing('zqxvbnm', 'Bought Today - In your bag');
    expect(within(card).getByText('Mystery Writer')).toBeInTheDocument();
    expect(screen.queryByText('Already Owned - Do not buy')).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Not in your library or wishlist')).toBeInTheDocument();
  });

  it('refuses to log an unlisted purchase without a title', async () => {
    const box = await renderCheck();
    await search(box, 'zqxvbnm');
    fireEvent.click(await screen.findByRole('button', { name: 'Log Unlisted Purchase' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Title/), { target: { value: '   ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save to my bag' }));
    expect(await within(dialog).findByText(/enter the book title/i)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('Escape closes the sheet and the search box keeps its text', async () => {
    const box = await renderCheck();
    await search(box, 'zqxvbnm');
    fireEvent.click(await screen.findByRole('button', { name: 'Log Unlisted Purchase' }));
    await screen.findByRole('dialog');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(box).toHaveValue('zqxvbnm');
  });

  it("the empty query lists today's pickups with an Undo", async () => {
    const box = await renderCheck();
    await search(box, 'cricus');
    fireEvent.click(within(await cardOf('The Cricus Ship')).getByRole('button', { name: /mark bought/i }));
    await cardShowing('The Cricus Ship', 'Bought Today - In your bag');
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    const bag = await screen.findAllByRole('region', { name: "Today's haul" });
    expect(within(bag[0]).getByText('The Cricus Ship')).toBeInTheDocument();
    expect(within(bag[0]).getByRole('button', { name: /undo: the cricus ship/i })).toBeInTheDocument();
  });
});

describe('verdict summary wording', () => {
  it('leads with the most urgent verdict in full and abbreviates the rest', () => {
    expect(summarySegments({ owned: 1, bought: 0, wishlist: 2, caution: 0 }).map((s) => s.text)).toEqual([
      '1 owned - do not buy',
      '2 wishlist',
    ]);
    expect(summarySegments({ owned: 0, bought: 0, wishlist: 0, caution: 2 }).map((s) => s.text)).toEqual(['2 possible duplicates']);
    expect(summarySegments({ owned: 0, bought: 0, wishlist: 3, caution: 0 }).map((s) => s.text)).toEqual(['3 on wishlist - safe to buy']);
  });
});

describe('App shell', () => {
  it('keeps the Check query when switching tabs and back, and counts the bag in the header', async () => {
    render(
      <CatalogProvider>
        <App />
      </CatalogProvider>,
    );
    const box = await screen.findByRole('searchbox', { name: /check a book/i });
    await search(box, 'cricus');
    fireEvent.click(within(await cardOf('The Cricus Ship')).getByRole('button', { name: /mark bought/i }));
    await cardShowing('The Cricus Ship', 'Bought Today - In your bag');
    expect(screen.getByLabelText('1 book in your bag today')).toBeInTheDocument();

    const nav = screen.getAllByRole('navigation', { name: 'Main' })[0];
    await act(async () => {
      fireEvent.click(within(nav).getByRole('button', { name: /wishlist/i }));
    });
    expect(await screen.findByRole('region', { name: 'Wishlist' })).toBeVisible();
    // the search field belongs to the Check tab, so it leaves the header while another tab is open
    expect(screen.queryByRole('searchbox')).toBeNull();

    await act(async () => {
      fireEvent.click(within(nav).getByRole('button', { name: /check/i }));
    });
    expect(await screen.findByRole('searchbox', { name: /check a book/i })).toHaveValue('cricus');
    expect(screen.getAllByRole('button', { name: /^undo/i }).length).toBeGreaterThan(0);
  });
});
