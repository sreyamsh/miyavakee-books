// The confirm step before a library book is removed. 'Keep it' is the first, calm choice;
// the crimson 'Remove from library' is the deliberate second one.

import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { CatalogRecord } from '../types';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';

export interface LibraryDeleteSheetProps {
  book: CatalogRecord;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

export function LibraryDeleteSheet({ book, onConfirm, onClose }: LibraryDeleteSheetProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const go = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onConfirm();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      open
      onClose={onClose}
      title="Remove this book?"
      footer={
        <div className="flex flex-col gap-2">
          {error ? (
            <p role="alert" className="text-sm font-semibold text-crimson">
              {error}
            </p>
          ) : null}
          <Button size="lg" variant="secondary" onClick={onClose}>
            Keep it
          </Button>
          <Button size="lg" variant="danger" icon={<Trash2 size={22} />} disabled={busy} onClick={() => void go()}>
            {busy ? 'Removing…' : 'Remove from library'}
          </Button>
        </div>
      }
    >
      <p className="font-display text-xl font-semibold leading-snug text-ink [overflow-wrap:anywhere]">{book.title}</p>
      {book.author ? <p className="mt-1 text-base text-ink/80 [overflow-wrap:anywhere]">{book.author}</p> : null}
      <p className="mt-3 text-base leading-snug text-ink">
        This takes it out of your library{book.copyCount > 1 ? `, all ${book.copyCount} copies` : ''}. You can undo for a few seconds afterwards.
      </p>
    </BottomSheet>
  );
}
