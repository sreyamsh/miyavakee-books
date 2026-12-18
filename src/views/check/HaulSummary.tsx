// What the Check screen shows before you type: the library counts and today's haul
// (the last five pickups, each with a one-tap Undo).

import { ShoppingBag, Undo2 } from 'lucide-react';
import { StatLine } from '../../components/StatLine';
import { formatTime, plural } from '../../lib/format';
import type { CatalogStats } from '../../state';
import type { FairPurchase } from '../../types';

export function LibraryStats({ stats }: { stats: CatalogStats }) {
  return (
    <section aria-label="Your lists" className="rounded-xl border border-hairline-strong bg-linen py-3">
      <StatLine
        items={[
          { label: 'owned', value: stats.owned },
          { label: 'on wishlist', value: stats.wishlistLeft },
          { label: 'in bag', value: stats.haul },
        ]}
      />
    </section>
  );
}

export function HaulSummary({ fair, stats, onUndo }: { fair: FairPurchase[]; stats: CatalogStats; onUndo: (p: FairPurchase) => void }) {
  const recent = fair.slice(0, 5);
  return (
    <section aria-label="Today's haul">
      <h2 className="flex items-center gap-2 pb-2 font-display text-xl font-semibold">
        <ShoppingBag aria-hidden="true" size={20} className="text-crimson" />
        Your bag
        <span className="font-mono tabular text-base font-medium text-sepia">{stats.haul}</span>
      </h2>
      {recent.length === 0 ? (
        <p className="rounded-xl border border-dashed border-hairline-strong px-4 py-5 text-base text-sepia">
          Nothing in your bag yet. Search a book before you buy it, then tap Mark Bought.
        </p>
      ) : (
        <>
          <ul className="divide-y divide-hairline-strong overflow-hidden rounded-xl border border-hairline-strong bg-linen">
            {recent.map((p) => (
              <li key={p.id} className="flex items-center gap-2 py-1 pl-4 pr-1">
                <div className="min-w-0 flex-1 py-2">
                  <p className="line-clamp-2 font-display text-[1.0625rem] font-semibold leading-snug [overflow-wrap:anywhere]">{p.title}</p>
                  <p className="text-sm leading-snug text-sepia">
                    <span className="font-mono tabular text-[0.875rem]">{formatTime(p.boughtAt)}</span>
                    {p.stall ? ` · Stall: ${p.stall}` : ''}
                    {p.price ? ' · ' : ''}
                    {p.price ? <span className="font-mono tabular text-[0.875rem]">{p.price}</span> : null}
                    {p.unlisted ? ' · Unlisted find' : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onUndo(p)}
                  aria-label={`Undo: ${p.title}`}
                  className="press flex min-h-12 min-w-12 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-base font-bold text-navy active:bg-navy-tint"
                >
                  <Undo2 aria-hidden="true" size={18} />
                  Undo
                </button>
              </li>
            ))}
          </ul>
          {fair.length > recent.length ? (
            <p className="px-1 pt-2 text-sm text-sepia">+ {plural(fair.length - recent.length, 'earlier pickup')}. Search to find them.</p>
          ) : null}
        </>
      )}
    </section>
  );
}
