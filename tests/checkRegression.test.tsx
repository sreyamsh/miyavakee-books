import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BottomSheet } from '../src/components/BottomSheet';
import { ErrorBoundary } from '../src/components/ErrorBoundary';
import { ToastProvider } from '../src/components/Toast';
import { CatalogProvider } from '../src/state';
import { buildCheckModel, entrySlot, hasExactEntry, keepOrder, queryHint, slotOrder, type Entry } from '../src/views/check/checkModel';
import CheckView from '../src/views/CheckView';
import type { CatalogRecord, CheckResult, FairPurchase, SearchHit } from '../src/types';
import { freshIndexedDB } from './helpers/storeHarness';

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
const cardOf = async (title: string | RegExp) => (await screen.findByRole('heading', { name: title })).closest('li') as HTMLElement;

const rec = (id: string, title: string, source: CatalogRecord['source'] = 'wishlist'): CatalogRecord => ({
  id, source, title, author: '', illustrator: '', publisher: '', language: 'English', bookFormat: '', genre: '', ageGroups: [],
  copyCount: 0, note: '', origin: 'x', dupCount: 1, srNos: [], ownedMatches: [],
});
const hit = (r: CatalogRecord, score = 0.9): SearchHit => ({ record: r, score, matchedField: 'title' });
const bag = (id: string, recordId: string | null, title: string): FairPurchase => ({
  id, recordId, title, author: '', publisher: '', language: 'English', stall: '', price: '', boughtAt: 1, unlisted: recordId === null,
});

describe('the list holds still while you tap (double-tap on Mark Bought)', () => {
  it('Mark Bought flips the tapped card in place; the next card does not slide under the thumb', async () => {
    const box = await renderCheck();
    await search(box, 'cricus');
    const titlesBefore = (await screen.findAllByRole('heading', { level: 3 })).map((h) => h.textContent);
    expect(titlesBefore.length).toBeGreaterThan(2);
    // buy the SECOND card (a plain wishlist title), then check nothing moved
    const second = titlesBefore[1]!;
    const card = await cardOf(second);
    fireEvent.click(within(card).getByRole('button', { name: /mark bought/i }));
    await waitFor(() => expect(within(screen.getAllByRole('heading', { name: second })[0].closest('li') as HTMLElement).getByText('Bought Today - In your bag')).toBeInTheDocument());
    const titlesAfter = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(titlesAfter.indexOf(second)).toBe(1);
    // a second, immediate tap lands on the disabled Undo / Add stall buttons of the same card: no other book is bought, no sheet opens
    const flipped = screen.getAllByRole('heading', { name: second })[0].closest('li') as HTMLElement;
    expect(within(flipped).getByRole('button', { name: /^undo/i })).toBeDisabled();
    expect(within(flipped).getByRole('button', { name: /stall \/ price/i })).toBeDisabled();
  });
});

describe('weak matches and queries that cannot be judged', () => {
  it('shows closest guesses with a neutral band, never as Already Owned', async () => {
    const box = await renderCheck();
    await search(box, 'winnie the pooh');
    await screen.findByText('Not in your library or wishlist');
    const guesses = await screen.findByRole('region', { name: 'Closest guesses' });
    expect(within(guesses).getAllByText(/^Closest guess - /).length).toBeGreaterThan(0);
    expect(within(guesses).queryByText('Already Owned - Do not buy')).toBeNull();
    expect(within(guesses).queryByText('On Your Wishlist - Safe to buy')).toBeNull();
  });

  it('text with no English letters asks for English letters instead of saying "not found"', async () => {
    const box = await renderCheck();
    await search(box, 'నేనే బుడ్డిగానే ఉంటా');
    expect(await screen.findByText('Type the title in English letters')).toBeInTheDocument();
    expect(screen.queryByText('Not in your library or wishlist')).toBeNull();
    expect(screen.getByRole('button', { name: 'Log Unlisted Purchase' })).toBeInTheDocument();
  });

  it('one or two letters give no verdict', async () => {
    const box = await renderCheck();
    await search(box, 'a');
    expect(await screen.findByText('Keep typing')).toBeInTheDocument();
    expect(screen.queryByText('Already Owned - Do not buy')).toBeNull();
    await search(box, 'ci');
    expect(await screen.findByText('Keep typing')).toBeInTheDocument();
    await search(box, 'circus');
    await waitFor(() => expect(screen.queryByText('Keep typing')).toBeNull());
    expect((await screen.findAllByText(/Circus/)).length).toBeGreaterThan(0);
  });

  it('the Log Unlisted Purchase button under a result list is a full-width 48px action', async () => {
    const box = await renderCheck();
    await search(box, 'circus');
    const button = await screen.findByRole('button', { name: 'Log Unlisted Purchase' });
    expect(button.className).toMatch(/\bw-full\b/);
    expect(button.className).toMatch(/min-h-12|min-h-\[3\.25rem\]/);
  });
});

describe('checkModel helpers', () => {
  it('queryHint', () => {
    expect(queryHint('')).toBeNull();
    expect(queryHint('  ')).toBeNull();
    expect(queryHint('a')).toBe('short');
    expect(queryHint('a b')).toBe('short');
    expect(queryHint('zoo')).toBeNull();
    expect(queryHint('A1')).toBe('short');
    expect(queryHint('नमस्ते')).toBe('script');
    expect(queryHint('サーカス')).toBe('script');
    expect(queryHint('Café')).toBeNull();
  });

  it('keepOrder keeps listed entries where they were and puts new ones on top', () => {
    const w = [rec('wishlist:1', 'One'), rec('wishlist:2', 'Two'), rec('wishlist:3', 'Three')];
    const before: Entry[] = w.map((r) => ({ kind: 'wishlist', hit: hit(r), overlaps: [] }));
    const order = slotOrder(before);
    // buying "Two" turns it into a bought entry that the model puts FIRST
    const boughtTwo: Entry = { kind: 'bought', hit: { purchase: bag('p', 'wishlist:2', 'Two'), record: w[1], score: 0.9 } };
    const unlisted: Entry = { kind: 'bought', hit: { purchase: bag('u', null, 'Brand new'), record: null, score: 0.9 } };
    const model: Entry[] = [unlisted, boughtTwo, before[0], before[2]];
    expect(keepOrder(model, order).map(entrySlot)).toEqual(['buy:u', 'rec:wishlist:1', 'rec:wishlist:2', 'rec:wishlist:3']);
  });

  it('hasExactEntry', () => {
    const w: Entry = { kind: 'wishlist', hit: hit(rec('wishlist:1', 'Om'), 1), overlaps: [] };
    expect(hasExactEntry([w])).toBe(true);
    expect(hasExactEntry([{ ...w, hit: hit(rec('wishlist:2', 'Omen'), 0.9) }])).toBe(false);
  });

  it('buildCheckModel still leaves low scores as guesses', () => {
    const result: CheckResult = { query: 'x', owned: [hit(rec('owned:1', 'Maybe', 'owned'), 0.2)], bought: [], wishlist: [] };
    const m = buildCheckModel(result, new Map());
    expect(m.entries).toEqual([]);
    expect(m.guesses).toHaveLength(1);
  });
});

describe('a screen that fails must say so (no blank page)', () => {
  function Boom(): never {
    throw new Error('chunk failed');
  }

  it('shows a message and a Reload button', () => {
    const quiet = console.error;
    console.error = () => undefined;
    try {
      render(
        <ErrorBoundary label="Wishlist">
          <Boom />
        </ErrorBoundary>,
      );
    } finally {
      console.error = quiet;
    }
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Wishlist did not load');
    expect(within(alert).getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('renders its children when nothing fails', () => {
    render(
      <ErrorBoundary label="Check">
        <p>fine</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText('fine')).toBeInTheDocument();
  });
});

describe('the phone Back button closes a sheet instead of leaving the page', () => {
  function Host({ onClose }: { onClose: () => void }) {
    return (
      <BottomSheet open title="Test sheet" onClose={onClose}>
        <p>inside</p>
      </BottomSheet>
    );
  }

  it('pushes one history entry while open and closes on popstate', () => {
    const before = window.history.length;
    let closed = 0;
    render(<Host onClose={() => closed++} />);
    expect(window.history.length).toBe(before + 1);
    expect((window.history.state as { sheet?: string } | null)?.sheet).toBeTruthy();
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(closed).toBe(1);
  });

  it('pops its own entry again when it is closed from the page', async () => {
    const base = window.history.state as unknown;
    const { rerender } = render(<Host onClose={() => undefined} />);
    expect(window.history.state).not.toEqual(base);
    rerender(<div />);
    await waitFor(() => expect(window.history.state).toEqual(base), { timeout: 2000 });
  });
});
