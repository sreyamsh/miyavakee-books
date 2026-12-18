// 'Install this app' card for the Backup tab.
//   Chrome / Edge / Android   a real 'Install app' button (uses the stashed beforeinstallprompt event)
//   iPhone / iPad             a short Share -> Add to Home Screen guide (iOS has no install event)
//   anything else             a one-line hint about the browser menu
//   already installed         nothing at all

import { Share, SquarePlus, Smartphone, Check } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { isIos, isStandalone, promptInstall, usePwaStatus } from '../lib/pwa';
import { Button } from './Button';

function Step({ n, icon, children }: { n: number; icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-navy font-mono text-sm font-bold text-white">
        {n}
      </span>
      <span className="min-w-0 flex-1 pt-1 text-base leading-snug">
        {children} <span aria-hidden="true" className="inline-flex translate-y-1 text-navy">{icon}</span>
      </span>
    </li>
  );
}

export function InstallPrompt({ className = '' }: { className?: string }) {
  const { canInstall, installed } = usePwaStatus();
  const [note, setNote] = useState<string | null>(null);

  // `installed` follows the 'appinstalled' event; the display mode answers for an app opened from the home screen
  if (installed || isStandalone()) return null;

  const install = async () => {
    const outcome = await promptInstall();
    if (outcome === 'accepted') setNote('Installed. Look for Book Fair on your home screen.');
    else if (outcome === 'dismissed') setNote('No problem. You can install it any time from here.');
    else setNote('Your browser did not open the install dialog. Try its menu, then Install app.');
  };

  return (
    <section aria-labelledby="install-title" className={`rounded-xl border border-hairline-strong bg-linen px-4 py-4 ${className}`}>
      <h2 id="install-title" className="flex items-center gap-2 font-display text-xl font-semibold leading-tight">
        <Smartphone aria-hidden="true" size={22} className="shrink-0 text-navy" />
        Install the app
      </h2>
      <p className="mt-1 text-base leading-snug text-sepia">
        Put Book Fair on your home screen. It opens full screen and works with no signal.
      </p>

      {canInstall ? (
        <div className="mt-4">
          <Button size="lg" icon={<Smartphone size={20} />} onClick={install}>
            Install app
          </Button>
        </div>
      ) : isIos() ? (
        <ol className="mt-4 flex flex-col gap-3" aria-label="How to add Book Fair to your home screen">
          <Step n={1} icon={<Share size={20} />}>
            Tap the <strong>Share</strong> button in Safari.
          </Step>
          <Step n={2} icon={<SquarePlus size={20} />}>
            Scroll down and tap <strong>Add to Home Screen</strong>.
          </Step>
          <Step n={3} icon={<Check size={20} />}>
            Tap <strong>Add</strong>. Open Book Fair from your home screen.
          </Step>
          <li className="rounded-lg bg-paper px-3 py-2 text-sm leading-snug text-ink/80">
            Do this at least a day before the fair, and open the app from the home screen. The home-screen app keeps its
            own lists, separate from Safari, and Safari can clear a site you have not opened for a week. Download a
            backup before you switch.
          </li>
        </ol>
      ) : (
        <p className="mt-3 text-base leading-snug">
          Open your browser menu and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.
        </p>
      )}

      {note ? (
        <p role="status" className="mt-3 text-base font-semibold leading-snug text-ink">
          {note}
        </p>
      ) : null}
    </section>
  );
}
