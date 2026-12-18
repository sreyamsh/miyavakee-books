// 'Keep screen on at the fair': one big switch. Hidden entirely where the browser has no
// Screen Wake Lock API.

import { SunMedium } from 'lucide-react';
import { useKeepAwake } from '../../lib/wakeLock';

export function KeepAwakeRow({ className = '' }: { className?: string }) {
  const { supported, enabled, active, error, set } = useKeepAwake();
  if (!supported) return null;

  return (
    <section aria-labelledby="awake-title" className={`rounded-xl border border-hairline-strong bg-linen ${className}`}>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-labelledby="awake-title"
        aria-describedby="awake-note"
        onClick={() => void set(!enabled)}
        className="press flex min-h-16 w-full items-center gap-3 rounded-xl px-4 py-3 text-left active:bg-paper-deep"
      >
        <SunMedium aria-hidden="true" size={22} className="shrink-0 text-navy" />
        <span className="min-w-0 flex-1">
          <span id="awake-title" className="block font-display text-lg font-semibold leading-tight">
            Keep screen on at the fair
          </span>
          <span id="awake-note" className="block text-sm leading-snug text-sepia">
            {enabled ? (active ? 'On: the screen will not dim while this app is open.' : 'On: waiting for the phone to allow it.') : 'Off: the screen dims as usual. On uses more battery.'}
          </span>
        </span>
        <span
          aria-hidden="true"
          className={`flex h-8 w-14 shrink-0 items-center rounded-full border-2 px-0.5 ${enabled ? 'justify-end border-navy bg-navy' : 'justify-start border-hairline-strong bg-paper'}`}
        >
          <span className={`block size-6 rounded-full ${enabled ? 'bg-white' : 'bg-sepia'}`} />
        </span>
        <span className="sr-only">{enabled ? 'On' : 'Off'}</span>
      </button>
      {error ? (
        <p role="status" className="px-4 pb-3 text-sm font-semibold leading-snug text-crimson">
          {error}
        </p>
      ) : null}
    </section>
  );
}
