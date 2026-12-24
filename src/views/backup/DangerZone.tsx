// Two ways to erase data. Both ask first, say exactly what is lost and suggest a backup. A reset also
// drops the Google Sheet connection, so it waits while changes have not reached the sheet.

import { Download, RotateCcw, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../components/Button';
import { useToast } from '../../components/Toast';
import { haptic } from '../../components/viewport';
import { plural } from '../../lib/format';
import { useCatalog } from '../../state';
import { ConfirmSheet } from './ConfirmSheet';
import { datedFilename, JSON_MIME, makeTextFile, saveFile } from './download';
import { Section } from './Section';

type Asking = 'fair' | 'reset' | null;

export function DangerZone() {
  const { clearFair, resetToSeed, exportBackupJson, fair, stats, sheet } = useCatalog();
  const toast = useToast();
  const [asking, setAsking] = useState<Asking>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // said inside the sheet: a toast would sit on top of its buttons
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const synced = sheet.mode !== 'off';
  const unsent = sheet.mode === 'connected' && sheet.atRisk > 0;

  const close = () => {
    setAsking(null);
    setError(null);
    setSavedAs(null);
  };

  const downloadBackup = () => {
    setError(null);
    try {
      const file = makeTextFile(exportBackupJson(), datedFilename('book-fair-backup', 'json'), JSON_MIME);
      saveFile(file);
      haptic();
      setSavedAs(file.name);
    } catch {
      setError('Could not make the backup. Try again.');
    }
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
      close();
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
      <Button variant="danger" size="lg" icon={<RotateCcw size={20} />} onClick={() => setAsking('reset')} disabled={unsent}>
        Reset everything to the bundled lists
      </Button>
      {unsent ? (
        <p className="-mt-1 text-sm leading-snug text-sepia">
          {plural(sheet.atRisk, 'change')} {sheet.atRisk === 1 ? 'is' : 'are'} not in the sheet yet.{' '}
          {sheet.held.length > 0 ? 'Answer the missing-books warning above first' : 'Sync first'}, or disconnect.
        </p>
      ) : null}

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
        {synced ? (
          <>
            <p>Also disconnects the Google Sheet. The sheet is not changed.</p>
            {sheet.atRisk > 0 ? (
              <p className="font-semibold text-crimson">
                {plural(sheet.atRisk, 'book')} {sheet.atRisk === 1 ? 'has' : 'have'} changes that are only on this phone and will be lost.
              </p>
            ) : null}
            {sheet.error ? <p className="font-semibold text-crimson">The last sync failed, so the sheet may not have all your books.</p> : null}
          </>
        ) : null}
        <p className="text-sepia">Tip: download a full backup first. This cannot be undone.</p>
        {synced ? (
          <Button variant="secondary" icon={<Download size={20} />} onClick={downloadBackup}>
            Download a backup first
          </Button>
        ) : null}
        {savedAs ? (
          <p role="status" className="font-semibold text-forest [overflow-wrap:anywhere]">
            Saved {savedAs}. Keep it somewhere safe.
          </p>
        ) : null}
        {error ? <p role="alert" className="font-semibold text-crimson">{error}</p> : null}
      </ConfirmSheet>
    </Section>
  );
}
