// A catalog card: verdict band on top, Fraunces title, author, ONE metadata line, optional
// notice (cautions) and full-width actions at the bottom, where the thumb is.
// Long titles (some wishlist titles run past 200 characters) clamp to three lines; tap to expand.

import { useState, type ReactNode } from 'react';
import { MetaLine, type MetaPart } from './MetaLine';

export interface BookCardProps {
  title: string;
  author?: string;
  /** parts of the single metadata line: ['Picture Book', 'English', { text: '#42', mono: true }] */
  meta?: ReadonlyArray<MetaPart>;
  /** a <VerdictBanner/> (full bleed, above the title) */
  verdict?: ReactNode;
  /** caution or extra information between the metadata and the actions */
  notice?: ReactNode;
  /** full-width actions at the bottom of the card (>= 48px tall) */
  action?: ReactNode;
  /** compact right-side slot for list-style cards (controls must still be >= 44x44) */
  aside?: ReactNode;
  /** extra body content under the metadata line */
  children?: ReactNode;
  /** wrapper element; default 'div' (use 'li' only outside <PagedList>) */
  as?: 'div' | 'li' | 'article';
  /** heading level of the title (default 3) */
  headingLevel?: 2 | 3 | 4;
  className?: string;
}

const LONG_TITLE = 90;

export function BookCard({
  title,
  author,
  meta,
  verdict,
  notice,
  action,
  aside,
  children,
  as: Wrapper = 'div',
  headingLevel = 3,
  className = '',
}: BookCardProps) {
  const [expanded, setExpanded] = useState(false);
  const long = title.length > LONG_TITLE;
  const Heading = `h${headingLevel}` as 'h3';
  const titleClass = 'font-display text-[1.375rem] font-semibold leading-[1.2] text-ink text-balance [overflow-wrap:anywhere]';
  return (
    <Wrapper className={`overflow-hidden rounded-xl border border-hairline-strong bg-linen ${className}`}>
      {verdict}
      <div className="flex gap-3 px-4 pb-3 pt-3.5">
        <div className="min-w-0 flex-1">
          {long ? (
            <Heading className={titleClass}>
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpanded((v) => !v)}
                className={`w-full text-left ${expanded ? 'block' : 'line-clamp-3'}`}
              >
                {title}
              </button>
            </Heading>
          ) : (
            <Heading className={titleClass}>{title}</Heading>
          )}
          {author ? <p className="mt-1 text-base leading-snug text-ink/80 [overflow-wrap:anywhere]">{author}</p> : null}
          {meta ? <MetaLine parts={meta} className="mt-1.5" /> : null}
          {children}
        </div>
        {aside ? <div className="shrink-0 self-start">{aside}</div> : null}
      </div>
      {notice ? <div className="px-4 pb-3">{notice}</div> : null}
      {action ? <div className="flex flex-col gap-2 border-t border-hairline px-4 pb-4 pt-3">{action}</div> : null}
    </Wrapper>
  );
}
