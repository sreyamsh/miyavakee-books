// One wishlist title as a card. Plain titles are quiet (no banner: every row is on the wishlist);
// the two states that matter get the strong verdict band:
//   crimson 'Possible Duplicate in Library' (with the caution block listing the owned look-alikes)
//   crimson 'Bought Today - In your bag' / 'Bought at fair - <date>'
// Actions sit full-width at the bottom of the card, where the thumb is.

import { ShoppingBag, Undo2 } from 'lucide-react';
import { memo } from 'react';
import { formatLabel } from '../lib/labels';
import { boughtVerdict } from '../lib/format';
import type { CatalogRecord, FairPurchase } from '../types';
import { DuplicateNotice, useCooldown } from '../views/check/ResultCards';
import { BookCard } from './BookCard';
import { Button } from './Button';
import { VerdictBanner } from './VerdictBanner';
import type { WishlistItem } from './WishlistModel';

export interface WishlistRowProps {
  item: WishlistItem;
  /** the purchase when this title is in the bag */
  purchase: FairPurchase | undefined;
  onMark: (record: CatalogRecord) => void;
  onUndo: (purchase: FairPurchase) => void;
  onNote: (purchase: FairPurchase) => void;
}

/** Undo + stall/price. Both ignore taps for a moment: the card flips in place, so a double tap on 'Mark Bought' would land on one of them. */
function BoughtActions({
  purchase,
  title,
  onUndo,
  onNote,
}: {
  purchase: FairPurchase;
  title: string;
  onUndo: (purchase: FairPurchase) => void;
  onNote: (purchase: FairPurchase) => void;
}) {
  const cooling = useCooldown(purchase.boughtAt);
  const hasNote = !!(purchase.stall || purchase.price);
  return (
    <div className="flex gap-2">
      <Button
        variant="secondary"
        icon={<Undo2 size={20} />}
        disabled={cooling}
        aria-label={`Undo: ${title}`}
        onClick={() => onUndo(purchase)}
        className="flex-1"
      >
        Undo
      </Button>
      <Button
        variant="secondary"
        className="flex-[2]"
        disabled={cooling}
        aria-label={`${hasNote ? 'Edit' : 'Add'} stall / price: ${title}`}
        onClick={() => onNote(purchase)}
      >
        {hasNote ? 'Edit stall / price' : 'Add stall / price'}
      </Button>
    </div>
  );
}

function Row({ item, purchase, onMark, onUndo, onNote }: WishlistRowProps) {
  const r = item.record;
  const caution = item.overlaps.length > 0;
  return (
    <BookCard
      title={r.title}
      author={r.author}
      meta={[
        r.bookFormat ? formatLabel(r.bookFormat) : null,
        r.language,
        r.srNos[0] ? { text: `#${r.srNos[0]}`, mono: true } : null,
        r.dupCount > 1 ? `listed ${r.dupCount}x on wishlist` : null,
        purchase?.stall ? `Stall: ${purchase.stall}` : null,
        purchase?.price ? { text: purchase.price, mono: true } : null,
      ]}
      verdict={
        purchase ? (
          <VerdictBanner variant="bought" label={boughtVerdict(purchase)} />
        ) : caution ? (
          <VerdictBanner variant="caution" label="Possible Duplicate in Library" />
        ) : undefined
      }
      notice={caution ? <DuplicateNotice overlaps={item.overlaps} /> : undefined}
      action={
        purchase ? (
          <BoughtActions purchase={purchase} title={r.title} onUndo={onUndo} onNote={onNote} />
        ) : (
          <Button
            size="lg"
            variant={caution ? 'secondary' : 'primary'}
            icon={<ShoppingBag size={22} />}
            aria-label={`Mark Bought: ${r.title}`}
            onClick={() => onMark(r)}
          >
            Mark Bought
          </Button>
        )
      }
    />
  );
}

export const WishlistRow = memo(Row);
