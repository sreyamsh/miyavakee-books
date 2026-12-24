// Full backup: everything that lives only on this phone (fair haul + changes to the lists) as one
// JSON file, and the way back. Phone storage can be cleared by the browser, so this is the safety net.

import { AlertTriangle, ArchiveRestore, CircleCheck, DatabaseBackup, Download } from 'lucide-react';
import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Button } from '../../components/Button';
import { useToast } from '../../components/Toast';
import { haptic } from '../../components/viewport';
import { plural } from '../../lib/format';
import { BackupError, useCatalog } from '../../state';
import { parseBackup } from '../../state/backup';
import type { ImportSummary } from '../../types';
import { canShareFiles, datedFilename, JSON_MIME, makeTextFile, readFileText, saveFile, shareFile } from './download';
import { ConfirmSheet } from './ConfirmSheet';
import { Section } from './Section';
import { ShareButton } from './ShareButton';

const MAX_BACKUP_FILE_BYTES = 25 * 1024 * 1024;

interface Pending {
  name: string;
  text: string;
  purchases: number;
  listChanges: number;
}

/** `addedBack` is the number of library books a restore brought back while synced, else null. */
type Outcome = { kind: 'ok'; summary: ImportSummary; addedBack: number | null } | { kind: 'error'; message: string };

export function BackupJsonSection() {
  const { exportBackupJson, restoreBackupJson, fair, stats, sheet } = useCatalog();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const canShare = useMemo(() => canShareFiles(JSON_MIME), []);
  const [pending, setPending] = useState<Pending | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);

  const makeBackupFile = () => makeTextFile(exportBackupJson(), datedFilename('book-fair-backup', 'json'), JSON_MIME);

  const download = () => {
    try {
      const file = makeBackupFile();
      saveFile(file);
      haptic();
      toast.show({ message: `Saved ${file.name}. Keep it somewhere safe.` });
    } catch {
      toast.show({ message: 'Could not make the backup. Try again.', tone: 'error' });
    }
  };

  const share = async () => {
    try {
      const result = await shareFile(makeBackupFile(), 'Book Fair backup');
      if (result === 'failed') toast.show({ message: 'Sharing did not work here. Use Download backup instead.', tone: 'error' });
    } catch {
      toast.show({ message: 'Could not make the backup. Try again.', tone: 'error' });
    }
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setOutcome(null);
    if (file.size > MAX_BACKUP_FILE_BYTES) {
      setOutcome({ kind: 'error', message: `"${file.name}" is too big to be a backup (over 25 MB).` });
      return;
    }
    try {
      const text = await readFileText(file);
      // check the file first, so garbage is turned away before anyone is asked to confirm anything
      const parsed = parseBackup(text);
      const o = parsed.overlay;
      setPending({
        name: file.name,
        text,
        purchases: parsed.fair.length,
        listChanges: o.added.length + Object.keys(o.overrides).length + o.removed.length + (o.replaced.owned ? 1 : 0) + (o.replaced.wishlist ? 1 : 0),
      });
    } catch (err) {
      const message = err instanceof BackupError ? err.message : 'That file could not be read.';
      setOutcome({ kind: 'error', message });
    }
  };

  const restore = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      const summary = await restoreBackupJson(pending.text);
      haptic();
      setOutcome({ kind: 'ok', summary, addedBack: sheet.mode === 'off' ? null : summary.added - pending.purchases });
    } catch (err) {
      setOutcome({ kind: 'error', message: err instanceof Error ? err.message : 'The backup could not be restored.' });
    } finally {
      setBusy(false);
      setPending(null);
    }
  };

  return (
    <Section
      id="backup"
      title="Full backup"
      icon={<DatabaseBackup size={22} />}
      intro="Your bag and list changes are saved only on this phone, and a phone can clear its storage. Keep a backup file."
    >
      <div className={`grid gap-2 ${canShare ? 'grid-cols-[minmax(0,1fr)_auto]' : ''}`}>
        <Button size="lg" icon={<Download size={20} />} onClick={download}>
          Download backup (JSON)
        </Button>
        {canShare ? <ShareButton label="Share backup" onClick={share} /> : null}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        onChange={onFile}
        aria-label="Backup file"
        tabIndex={-1}
        className="sr-only"
      />
      <Button variant="secondary" size="lg" icon={<ArchiveRestore size={20} />} onClick={() => fileRef.current?.click()}>
        Restore from backup
      </Button>

      {outcome?.kind === 'error' ? (
        <p role="alert" className="flex items-start gap-2 rounded-lg bg-crimson-tint px-3 py-2.5 text-base font-semibold leading-snug text-crimson">
          <AlertTriangle aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{outcome.message}</span>
        </p>
      ) : null}
      {outcome?.kind === 'ok' ? (
        <div role="status" className="rounded-lg border border-hairline-strong bg-paper px-3 py-3">
          <p className="flex items-center gap-2 font-display text-lg font-semibold text-forest">
            <CircleCheck aria-hidden="true" size={20} />
            Backup restored
          </p>
          <p className="mt-1 text-base leading-snug text-sepia">
            Your bag now has {plural(stats.haul, 'book')}.
          </p>
          {outcome.addedBack !== null ? (
            <p className="mt-1 text-base leading-snug text-sepia">
              {outcome.addedBack > 0 ? `${plural(outcome.addedBack, 'missing library book')} added back.` : 'No library books were missing.'}
            </p>
          ) : null}
          {outcome.summary.warnings.map((w, i) => (
            <p key={i} className="mt-1 text-sm leading-snug text-sepia">
              {w}
            </p>
          ))}
        </div>
      ) : null}

      <ConfirmSheet
        open={pending !== null}
        title="Restore this backup?"
        confirmLabel="Restore backup"
        onConfirm={() => void restore()}
        onCancel={() => setPending(null)}
        busy={busy}
      >
        {pending ? (
          <>
            <p className="[overflow-wrap:anywhere]">
              <strong>{pending.name}</strong> holds {plural(pending.purchases, 'purchase')} and {plural(pending.listChanges, 'change')} to your lists.
            </p>
            {sheet.mode === 'off' ? (
              <p>
                Restoring <strong>replaces everything now on this phone</strong>: your current bag ({plural(fair.length, 'book')}) and every list change
                you made since.
              </p>
            ) : (
              <p>
                Your library is synced with the Google Sheet, so restoring only adds back missing books. It does not change or remove any. Your fair
                haul and wishlist changes are replaced.
              </p>
            )}
            <p className="text-sepia">Tip: download a backup of the current state first if you are not sure.</p>
          </>
        ) : null}
      </ConfirmSheet>
    </Section>
  );
}
