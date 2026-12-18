// The verdict is the product: a full-width solid band, icon + words, readable in bright light.
// Colour never stands alone: every variant carries its own icon and its own text.
//   owned    forest + Library       'Already Owned - Do not buy'
//   bought   crimson + ShoppingBag  'Bought Today - In your bag'
//   wishlist ochre + Bookmark       'On Your Wishlist - Safe to buy'
//   caution  crimson + TriangleAlert 'Possible Duplicate in Library'
//   none     ink + SearchX          'Not in your library or wishlist'

import { Bookmark, Library, SearchX, ShoppingBag, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';

export type Verdict = 'owned' | 'bought' | 'wishlist' | 'caution' | 'none';

const STYLE: Record<Verdict, { bg: string; text: string; tint: string; Icon: typeof Library }> = {
  owned: { bg: 'bg-forest', text: 'text-forest', tint: 'bg-forest-tint', Icon: Library },
  bought: { bg: 'bg-crimson', text: 'text-crimson', tint: 'bg-crimson-tint', Icon: ShoppingBag },
  wishlist: { bg: 'bg-ochre', text: 'text-ochre', tint: 'bg-ochre-tint', Icon: Bookmark },
  caution: { bg: 'bg-crimson', text: 'text-crimson', tint: 'bg-crimson-tint', Icon: TriangleAlert },
  none: { bg: 'bg-ink', text: 'text-ink', tint: 'bg-paper-deep', Icon: SearchX },
};

/** Icon + text colour for a verdict, for inline summaries (never colour alone: pair with the icon). */
export function verdictStyle(v: Verdict) {
  return STYLE[v];
}

export interface VerdictBannerProps {
  variant: Verdict;
  /** the verdict wording, e.g. 'Already Owned - Do not buy' */
  label: string;
  /** optional second line in lighter weight */
  detail?: ReactNode;
  className?: string;
}

export function VerdictBanner({ variant, label, detail, className = '' }: VerdictBannerProps) {
  const { bg, Icon } = STYLE[variant];
  return (
    <div data-verdict={variant} className={`${bg} flex min-h-11 items-center gap-2.5 px-4 py-2 text-white ${className}`}>
      <Icon aria-hidden="true" size={22} strokeWidth={2.4} className="shrink-0" />
      <div className="min-w-0">
        <p className="text-[1.0625rem] font-extrabold leading-tight">{label}</p>
        {detail ? <p className="text-sm font-medium leading-snug text-white/90">{detail}</p> : null}
      </div>
    </div>
  );
}
