// The card every Backup block lives in: an icon + Fraunces heading, one line of why, then content.

import type { ReactNode } from 'react';

export interface SectionProps {
  id: string;
  title: string;
  /** a lucide icon element (decorative) */
  icon?: ReactNode;
  /** one plain sentence under the heading */
  intro?: ReactNode;
  tone?: 'neutral' | 'danger';
  children: ReactNode;
  className?: string;
}

export function Section({ id, title, icon, intro, tone = 'neutral', children, className = '' }: SectionProps) {
  const border = tone === 'danger' ? 'border-crimson/40 bg-crimson-tint' : 'border-hairline-strong bg-linen';
  return (
    <section aria-labelledby={`${id}-title`} className={`rounded-xl border px-4 py-4 ${border} ${className}`}>
      <h2 id={`${id}-title`} className="flex items-center gap-2 font-display text-xl font-semibold leading-tight text-ink">
        {icon ? (
          <span aria-hidden="true" className={`shrink-0 ${tone === 'danger' ? 'text-crimson' : 'text-navy'}`}>
            {icon}
          </span>
        ) : null}
        {title}
      </h2>
      {intro ? <p className="mt-1 text-base leading-snug text-sepia">{intro}</p> : null}
      <div className="mt-4 flex flex-col gap-3">{children}</div>
    </section>
  );
}
