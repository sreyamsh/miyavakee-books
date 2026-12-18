// One library book as a card: title, author, ONE metadata line (publisher, language, age group,
// note), copies as a mono 'x2' on the right, Edit and Delete full-width at the bottom.
// Books bought at this fair (shown under the 'Bought at this fair' source) carry the crimson
// bag band instead and have no edit buttons: they are managed from Check or Wishlist.

import { Pencil, Trash2 } from 'lucide-react';
import { memo } from 'react';
import { boughtVerdict, formatTime } from '../lib/format';
import type { CatalogRecord } from '../types';
import { BookCard } from './BookCard';
import { Button } from './Button';
import { ageText, type LibraryItem } from './LibraryModel';
import { VerdictBanner } from './VerdictBanner';

export interface LibraryRowProps {
  item: LibraryItem;
  onEdit: (record: CatalogRecord) => void;
  onDelete: (record: CatalogRecord) => void;
}

function Copies({ count }: { count: number }) {
  if (count < 2) return null;
  return (
    <p className="font-mono tabular text-lg font-semibold leading-tight text-ink">
      <span aria-hidden="true">x{count}</span>
      <span className="sr-only">{count} copies</span>
    </p>
  );
}

function Row({ item, onEdit, onDelete }: LibraryRowProps) {
  if (item.kind === 'fair') {
    const p = item.purchase;
    const r = item.record;
    return (
      <BookCard
        title={p.title}
        author={p.author || r?.author}
        verdict={<VerdictBanner variant="bought" label={boughtVerdict(p)} />}
        meta={[
          p.unlisted ? 'Unlisted find' : null,
          p.publisher || r?.publisher,
          p.language || String(r?.language ?? ''),
          p.stall ? `Stall: ${p.stall}` : null,
          p.price ? { text: p.price, mono: true } : null,
          { text: formatTime(p.boughtAt), mono: true },
        ]}
      />
    );
  }
  const r = item.record;
  return (
    <BookCard
      title={r.title}
      author={r.author}
      meta={[r.publisher, r.language, ageText(r.ageGroups), r.genre, r.note]}
      aside={<Copies count={r.copyCount} />}
      action={
        <div className="flex gap-2 md:justify-end">
          <Button variant="secondary" icon={<Pencil size={20} />} aria-label={`Edit: ${r.title}`} onClick={() => onEdit(r)} className="flex-1 md:w-36 md:flex-none">
            Edit
          </Button>
          <Button
            variant="secondary"
            icon={<Trash2 size={20} />}
            aria-label={`Delete: ${r.title}`}
            onClick={() => onDelete(r)}
            className="flex-1 border-crimson! text-crimson! active:bg-crimson-tint md:w-36 md:flex-none"
          >
            Delete
          </Button>
        </div>
      }
    />
  );
}

export const LibraryRow = memo(Row);
