// 'New version ready - Refresh'. A new version of the app has been downloaded and is waiting;
// nothing reloads until the user taps Refresh (a reload would wipe the search being typed).
// A slim bar rather than the 5-second toast, so it is still there when the user looks up.
// It docks above the bottom nav and the keyboard, and sits under any toast.

import { RefreshCw, X } from 'lucide-react';
import { useState } from 'react';
import { usePwaStatus } from '../lib/pwa';

export default function UpdateToast() {
  const { needRefresh, updateNow, dismissNeedRefresh } = usePwaStatus();
  const [busy, setBusy] = useState(false);

  if (!needRefresh) return null;

  const refresh = () => {
    setBusy(true);
    updateNow().catch(() => setBusy(false));
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="bottom-dock pointer-events-none fixed inset-x-3 z-[55] flex justify-center md:inset-x-auto md:right-6"
    >
      <div className="pointer-events-auto flex w-full max-w-md animate-toast-in items-center gap-1 rounded-xl bg-navy py-1 pl-4 pr-1 text-white shadow-lg md:w-96">
        <p className="min-w-0 flex-1 text-base font-semibold leading-snug">New version ready</p>
        <button
          type="button"
          onClick={refresh}
          disabled={busy}
          className="press on-dark flex min-h-12 shrink-0 items-center gap-2 rounded-lg bg-white px-4 text-base font-extrabold text-navy active:bg-navy-tint disabled:opacity-60"
        >
          <RefreshCw aria-hidden="true" size={18} className={busy ? 'animate-spin' : ''} />
          Refresh
        </button>
        <button
          type="button"
          onClick={dismissNeedRefresh}
          aria-label="Dismiss new version notice"
          className="press on-dark flex size-12 shrink-0 items-center justify-center rounded-lg active:bg-white/15"
        >
          <X aria-hidden="true" size={22} />
        </button>
      </div>
    </div>
  );
}
