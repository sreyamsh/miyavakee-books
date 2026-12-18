// The three kinds of verdict card on the Check screen. Each leads with its verdict band, then
// the title, author and one metadata line; actions sit full-width at the bottom.

import { ShoppingBag, TriangleAlert, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BookCard } from '../../components/BookCard';
import { Button } from '../../components/Button';
import { VerdictBanner } from '../../components/VerdictBanner';
import { boughtVerdict, formatTime, plural } from '../../lib/format';
import { AGE_SHORT, formatLabel } from '../../lib/labels';
import type { BoughtHit, FairPurchase, SearchHit } from '../../types';
import { duplicateHeading, type Entry, type Overlap } from './checkModel';

function ageText(codes: ReadonlyArray<keyof typeof AGE_SHORT>): string {
  return codes.map((c) => AGE_SHORT[c]).join('/');
}

/** A weak match is a guess, not a verdict: neutral band that still says which list it is from. */
const guessBanner = (where: string) => <VerdictBanner variant="none" label={`Closest guess - ${where}`} />;

export function OwnedCard({ hit, guess = false }: { hit: SearchHit; guess?: boolean }) {
  const r = hit.record;
  return (
    <BookCard
      title={r.title}
      author={r.author}
      verdict={guess ? guessBanner("in your library") : <VerdictBanner variant="owned" label="Already Owned - Do not buy" />}
      meta={[
        r.language,
        r.publisher,
        ageText(r.ageGroups),
        r.genre,
        { text: plural(Math.max(1, r.copyCount), 'copy', 'copies'), mono: true },
        r.note,
      ]}
    />
  );
}

/** Stops a double-tap on 'Mark Bought' from landing on the 'Undo' / 'Add stall / price' that replace it. */
export function useCooldown(boughtAt: number, ms = 800): boolean {
  const [cooling, setCooling] = useState(() => Date.now() - boughtAt < ms);
  useEffect(() => {
    if (!cooling) return;
    const left = Math.max(0, ms - (Date.now() - boughtAt));
    const t = setTimeout(() => setCooling(false), left);
    return () => clearTimeout(t);
  }, [cooling, boughtAt, ms]);
  return cooling;
}

export function BoughtCard({
  hit,
  onUndo,
  onEditNote,
  guess = false,
}: {
  hit: BoughtHit;
  onUndo: (purchase: FairPurchase) => void;
  onEditNote: (purchase: FairPurchase) => void;
  guess?: boolean;
}) {
  const p = hit.purchase;
  const cooling = useCooldown(p.boughtAt);
  const hasNote = !!(p.stall || p.price);
  return (
    <BookCard
      title={p.title}
      author={p.author}
      verdict={guess ? guessBanner("in your bag") : <VerdictBanner variant="bought" label={boughtVerdict(p)} />}
      meta={[
        p.unlisted ? 'Unlisted find' : null,
        p.publisher,
        p.language,
        p.stall ? `Stall: ${p.stall}` : null,
        p.price ? { text: p.price, mono: true } : null,
        { text: formatTime(p.boughtAt), mono: true },
      ]}
      action={
        <div className="flex gap-2">
          <Button
            variant="secondary"
            icon={<Undo2 size={20} />}
            disabled={cooling}
            aria-label={`Undo: ${p.title}`}
            onClick={() => onUndo(p)}
            className="flex-1"
          >
            Undo
          </Button>
          <Button
            variant="secondary"
            className="flex-[2]"
            disabled={cooling}
            onClick={() => onEditNote(p)}
            aria-label={`${hasNote ? 'Edit' : 'Add'} stall / price: ${p.title}`}
          >
            {hasNote ? 'Edit stall / price' : 'Add stall / price'}
          </Button>
        </div>
      }
    />
  );
}

export function DuplicateNotice({ overlaps }: { overlaps: Overlap[] }) {
  return (
    <div role="group" aria-label="Matching books already in your library" className="rounded-lg border-2 border-crimson bg-crimson-tint px-3 py-2.5">
      <p className="flex items-center gap-2 text-base font-extrabold text-crimson">
        <TriangleAlert aria-hidden="true" size={20} strokeWidth={2.5} className="shrink-0" />
        {duplicateHeading(overlaps)}
      </p>
      <ul className="mt-2 flex flex-col gap-2">
        {overlaps.slice(0, 3).map((o) => (
          <li key={o.record.id}>
            <p className="font-display text-[1.0625rem] font-semibold leading-snug text-ink [overflow-wrap:anywhere]">{o.record.title}</p>
            <p className="text-sm leading-snug text-ink/80">
              {[o.record.author, o.record.language, o.record.publisher].filter(Boolean).join(' · ')}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function WishlistCard({
  hit,
  overlaps,
  onMark,
  guess = false,
}: {
  hit: SearchHit;
  overlaps: Overlap[];
  onMark: (hit: SearchHit) => void;
  guess?: boolean;
}) {
  const r = hit.record;
  const caution = overlaps.length > 0;
  return (
    <BookCard
      title={r.title}
      author={r.author}
      verdict={
        guess ? (
          guessBanner('on your wishlist')
        ) : caution ? (
          <VerdictBanner variant="caution" label="Possible Duplicate in Library" detail="Also on your wishlist" />
        ) : (
          <VerdictBanner variant="wishlist" label="On Your Wishlist - Safe to buy" />
        )
      }
      meta={[
        r.bookFormat ? formatLabel(r.bookFormat) : null,
        r.language,
        r.srNos[0] ? { text: `#${r.srNos[0]}`, mono: true } : null,
        r.dupCount > 1 ? `listed ${r.dupCount}x on wishlist` : null,
      ]}
      notice={caution ? <DuplicateNotice overlaps={overlaps} /> : undefined}
      action={
        <Button
          size="lg"
          variant={caution ? 'secondary' : 'primary'}
          icon={<ShoppingBag size={22} />}
          aria-label={`Mark Bought: ${r.title}`}
          onClick={() => onMark(hit)}
        >
          Mark Bought
        </Button>
      }
    />
  );
}

export function EntryCard({
  entry,
  onMark,
  onUndo,
  onEditNote,
  guess = false,
}: {
  entry: Entry;
  onMark: (hit: SearchHit) => void;
  onUndo: (purchase: FairPurchase) => void;
  onEditNote: (purchase: FairPurchase) => void;
  guess?: boolean;
}) {
  if (entry.kind === 'owned') return <OwnedCard hit={entry.hit} guess={guess} />;
  if (entry.kind === 'bought') return <BoughtCard hit={entry.hit} onUndo={onUndo} onEditNote={onEditNote} guess={guess} />;
  return <WishlistCard hit={entry.hit} overlaps={entry.overlaps} onMark={onMark} guess={guess} />;
}

export function entryKey(e: Entry): string {
  return e.kind === 'bought' ? `bought:${e.hit.purchase.id}` : `${e.kind}:${e.hit.record.id}`;
}
