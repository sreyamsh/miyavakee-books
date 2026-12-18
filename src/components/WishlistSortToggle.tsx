// 'Duplicates first': floats the titles that carry a 'Possible Duplicate in Library' caution to
// the top, so the wishlist can be cleaned up. A real toggle: outlined when off, crimson with a
// check mark when on (never colour alone), 44px tall.

import { Check, TriangleAlert } from 'lucide-react';

export interface WishlistSortToggleProps {
  on: boolean;
  onChange: (on: boolean) => void;
  /** how many titles carry the caution (announced by screen readers) */
  count: number;
}

export function WishlistSortToggle({ on, onChange, count }: WishlistSortToggleProps) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={`Show possible library duplicates first (${count})`}
      onClick={() => onChange(!on)}
      className={`press inline-flex min-h-11 items-center gap-1.5 rounded-lg border-2 px-2.5 text-[0.9375rem] leading-none ${
        on ? 'border-crimson bg-crimson-tint font-bold text-crimson' : 'border-hairline-strong bg-white font-semibold text-ink active:bg-linen'
      }`}
    >
      {/* the icon swaps (never grows), so the button keeps its width and nothing shifts when it is toggled */}
      {on ? (
        <Check aria-hidden="true" size={18} strokeWidth={3} className="shrink-0" />
      ) : (
        <TriangleAlert aria-hidden="true" size={18} className="shrink-0 text-crimson" />
      )}
      <span aria-hidden="true">Duplicates first</span>
    </button>
  );
}
