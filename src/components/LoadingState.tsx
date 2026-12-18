// Shown while the catalog opens from the device (a moment, even offline). Calm, not a spinner wall.

import { BookOpen } from 'lucide-react';

export function LoadingState({ label = 'Opening your library…' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col items-center px-4 py-14 text-center">
      <BookOpen aria-hidden="true" size={40} strokeWidth={1.6} className="animate-pulse text-navy" />
      <p className="mt-4 font-display text-xl font-semibold">{label}</p>
      <p className="mt-1 text-sm text-sepia">Everything loads from this device.</p>
    </div>
  );
}
