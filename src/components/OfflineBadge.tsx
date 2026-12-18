// A quiet connectivity note for the top bar (App mounts it left of the bag counter):
//   offline          'Offline - all lists on this phone'  (reassurance, not an alarm)
//   cached + online  'Ready offline'
// The header row is tight on a phone, so below 32rem the visible text is the short form and the
// rest of the sentence is read out by screen readers only.

import { CircleCheck, WifiOff } from 'lucide-react';
import { usePwaStatus } from '../lib/pwa';

export default function OfflineBadge() {
  const { online, offlineReady } = usePwaStatus();

  if (!online) {
    return (
      <p
        role="status"
        data-testid="offline-badge"
        title="Offline - all lists on this phone"
        className="flex items-center gap-1.5 text-[0.875rem] font-semibold leading-none text-ink"
      >
        <WifiOff aria-hidden="true" size={16} className="shrink-0" />
        <span>
          Offline<span className="sr-only min-[32rem]:not-sr-only"> - all lists on this phone</span>
        </span>
      </p>
    );
  }

  if (offlineReady) {
    return (
      <p
        role="status"
        data-testid="offline-badge"
        title="Ready offline"
        className="flex items-center gap-1.5 text-[0.875rem] font-medium leading-none text-sepia"
      >
        <CircleCheck aria-hidden="true" size={16} className="shrink-0 text-forest" />
        <span className="sr-only min-[22.5rem]:not-sr-only">Ready offline</span>
      </p>
    );
  }

  return null;
}
