// The one-line answer above the results: '1 owned - do not buy', '2 in bag', ...
// Each segment pairs its colour with its icon and its words.

import { verdictStyle } from '../../components/VerdictBanner';
import type { SummarySegment } from './checkModel';

export function VerdictSummary({ segments }: { segments: SummarySegment[] }) {
  if (segments.length === 0) return null;
  return (
    <p role="status" aria-live="polite" aria-atomic="true" className="flex flex-wrap items-center gap-x-3 gap-y-0.5 pb-3 text-base font-extrabold leading-tight">
      {segments.map((s, i) => {
        const { Icon, text } = verdictStyle(s.variant);
        return (
          <span key={s.variant} className={`inline-flex items-center gap-1.5 ${text} ${i === 0 ? '' : 'font-bold'}`}>
            <Icon aria-hidden="true" size={i === 0 ? 20 : 18} strokeWidth={2.5} className="shrink-0" />
            {s.text}
          </span>
        );
      })}
    </p>
  );
}
