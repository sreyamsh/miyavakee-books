// The small 'Share' button that sits beside a download button: icon over label, 64px wide,
// as tall as the button next to it (>= 48px). It uses the iPhone share glyph on iOS.

import { Share, Share2 } from 'lucide-react';
import { isIos } from '../../lib/pwa';

export interface ShareButtonProps {
  onClick: () => void;
  /** accessible name, e.g. 'Share Fair haul' */
  label: string;
  disabled?: boolean;
}

export function ShareButton({ onClick, label, disabled = false }: ShareButtonProps) {
  const Icon = isIos() ? Share : Share2;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="press flex min-h-12 min-w-16 flex-col items-center justify-center gap-1 rounded-lg border-2 border-navy bg-paper px-2 py-1 text-sm font-bold leading-none text-navy active:bg-navy-tint disabled:opacity-50"
    >
      <Icon aria-hidden="true" size={20} />
      <span aria-hidden="true">Share</span>
    </button>
  );
}
