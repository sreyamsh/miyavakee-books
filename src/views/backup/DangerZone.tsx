// Two ways to erase data. Both ask first, say exactly what is lost and suggest a backup.

import { RotateCcw, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../components/Button';
import { useToast } from '../../components/Toast';
import { plural } from '../../lib/format';
import { useCatalog } from '../../state';
import { ConfirmSheet } from './ConfirmSheet';
import { Section } from './Section';

type Asking = 'fair' | 'reset' | null;

export function DangerZone() {
  const { clearFair, resetToSeed, fair, stats } = useCatalog();
  const toast = useToast();
  const [asking, setAsking] = useState<Asking>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setAsking(null);
    setError(null);
  };

  const confirm = async () => {
    const what = asking;
    if (!what) return;
    setBusy(true);
    setError(null);
    try {
      if (what === 'fair') await clearFair();
      else await resetToSeed();
      toast.show({ message: what === 'fair' ? 'Fair haul cleared. Your bag is empty.' : 'Everything is back to the lists that came with the app.' });
      setAsking(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      id="danger"
      tone="danger"
      title="Danger zone"
      icon={<TriangleAlert size={22} />}
      intro="These cannot be undone. Export or download a backup first."
    >
      <Button variant="danger" size="lg" icon={<Trash2 size={20} />} onClick={() => setAsking('fair')} disabled={fair.length === 0}>
        Clear fair haul
      </Button>
      {fair.length === 0 ? <p className="-mt-1 text-sm leading-snug text-sepia">Your bag is already empty.</p> : null}
      <Button variant="danger" size="lg" icon={<RotateCcw size={20} />} onClick={() => setAsking('reset')}>
        Reset everything to the bundled lists
      </Button>

      <ConfirmSheet
        open={asking === 'fair'}
        title="Clear your fair haul?"
        confirmLabel="Yes, clear my haul"
        onConfirm={() => void confirm()}
        onCancel={close}
        busy={busy}
      >
        <p>
          This empties your bag: <strong>{plural(fair.length, 'book')}</strong> marked bought
          {stats.unlisted > 0 ? `, including ${plural(stats.unlisted, 'unlisted find')}` : ''}. They will show as not bought again.
        </p>
        <p>Your library and wishlist are not touched.</p>
        <p className="text-sepia">Tip: use Export Fair Haul CSV first, so you keep a record.</p>
        {error ? <p role="alert" className="font-semibold text-crimson">{error}</p> : null}
      </ConfirmSheet>

      <ConfirmSheet
        open={asking === 'reset'}
        title="Reset everything?"
        confirmLabel="Yes, reset everything"
        onConfirm={() => void confirm()}
        onCancel={close}
        busy={busy}
      >
        <p>This erases everything you changed on this phone:</p>
        <ul className="list-disc pl-5">
          <li>your fair haul ({plural(fair.length, 'book')})</li>
          <li>books you added, edited, removed or imported</li>
        </ul>
        <p>The library and wishlist that came with the app are put back as they were.</p>
        <p className="text-sepia">Tip: download a full backup first. This cannot be undone.</p>
        {error ? <p role="alert" className="font-semibold text-crimson">{error}</p> : null}
      </ConfirmSheet>
    </Section>
  );
}
