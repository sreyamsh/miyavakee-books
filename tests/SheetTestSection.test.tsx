import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SheetTestSection } from '../src/views/backup/SheetTestSection';

const URL_OK = 'https://script.google.com/macros/s/AKfycbx_abc-123/exec';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function submit(reply: unknown) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(reply))));
  render(<SheetTestSection />);
  fireEvent.change(screen.getByLabelText('Script address'), { target: { value: URL_OK } });
  fireEvent.change(screen.getByLabelText('Passphrase'), { target: { value: 's3cret' } });
  fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
}

describe('SheetTestSection', () => {
  it('shows the spreadsheet and tabs on success', async () => {
    submit({ ok: true, spreadsheet: 'Test Books', tabs: ['Telugu', 'English'] });
    expect(await screen.findByText('Connected to "Test Books". Tabs: Telugu, English')).toBeTruthy();
  });

  it('shows why it failed, with what Google said', async () => {
    submit({ ok: false, error: 'no-spreadsheet', detail: 'Exception: not available' });
    expect(await screen.findByText(/could not open the spreadsheet\. Google said: Exception: not available/)).toBeTruthy();
  });

  it('hides the passphrase until asked', () => {
    render(<SheetTestSection />);
    const field = screen.getByLabelText('Passphrase');
    expect(field.getAttribute('type')).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: 'Show passphrase' }));
    expect(field.getAttribute('type')).toBe('text');
  });
});
