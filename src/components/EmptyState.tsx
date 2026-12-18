// Calm, centered 'nothing here' / 'something went wrong' block with an optional full-width action.

import type { ReactNode } from 'react';

export interface EmptyStateProps {
  /** a lucide icon element, e.g. <SearchX size={32} /> (decorative) */
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  /** a <Button/> (full width, thumb zone) */
  action?: ReactNode;
  /** 'caution' tints the icon crimson */
  tone?: 'neutral' | 'caution';
  className?: string;
}

export function EmptyState({ icon, title, description, action, tone = 'neutral', className = '' }: EmptyStateProps) {
  return (
    <div className={`flex flex-col items-center px-2 py-8 text-center ${className}`}>
      {icon ? (
        <div aria-hidden="true" className={`mb-3 ${tone === 'caution' ? 'text-crimson' : 'text-sepia'}`}>
          {icon}
        </div>
      ) : null}
      <h2 className="font-display text-xl font-semibold leading-tight text-ink">{title}</h2>
      {description ? <div className="mt-2 max-w-sm text-base leading-snug text-sepia">{description}</div> : null}
      {action ? <div className="mt-5 w-full max-w-sm">{action}</div> : null}
    </div>
  );
}
