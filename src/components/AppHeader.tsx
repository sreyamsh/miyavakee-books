// The compact sticky top block: app name + haul counter on one 36px row, then the active view's
// toolbar (search field) portaled into `slotRef`. Total height stays <= ~96px on a phone.

import { BookOpen, ShoppingBag } from 'lucide-react';
import type { ReactNode } from 'react';

export interface AppHeaderProps {
  /** books in the bag today (stats.haul) */
  haul: number;
  /** callback ref of the element that receives the active view's <StickyToolbar> */
  slotRef: (el: HTMLElement | null) => void;
  /** e.g. <OfflineBadge/> */
  badge?: ReactNode;
}

export function AppHeader({ haul, slotRef, badge }: AppHeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-hairline-strong bg-paper pt-safe px-safe">
      <div className="mx-auto max-w-6xl px-4">
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 short:min-h-8">
          <div className="flex min-w-0 items-center gap-2">
            <BookOpen aria-hidden="true" size={20} className="shrink-0 text-navy" strokeWidth={2.4} />
            <p className="truncate font-display text-lg font-semibold leading-none text-ink">Book Fair</p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-0.5 ml-auto">
            {badge}
            <p
              className={`flex items-center gap-1.5 text-sm leading-none ${haul > 0 ? 'font-bold text-ink' : 'font-medium text-sepia'}`}
              aria-label={`${haul} ${haul === 1 ? 'book' : 'books'} in your bag today`}
            >
              <ShoppingBag aria-hidden="true" size={16} />
              <span className="font-mono tabular text-[0.9375rem]">{haul}</span>
              <span aria-hidden="true">in bag</span>
            </p>
          </div>
        </div>
        <div ref={slotRef} />
      </div>
    </header>
  );
}
