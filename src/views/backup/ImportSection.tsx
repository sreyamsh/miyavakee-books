// Import a refreshed spreadsheet (.csv or .xlsx): read it, show what was found sheet by sheet,
// let the user tick the sheets and choose Merge or Replace, then apply and say what happened in
// plain words. Replace always passes through a confirm sheet that names what is overwritten, and is
// off for the library while it is synced with the Google Sheet.

import { AlertTriangle, CircleCheck, FileUp, Info } from 'lucide-react';
import { useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { StatLine } from '../../components/StatLine';
import { haptic } from '../../components/viewport';
import { formatCount, plural } from '../../lib/format';
import { readSpreadsheetFile } from '../../lib/xlsxImport';
import { useCatalog, type ImportMode } from '../../state';
import type { ImportResult, ImportSummary } from '../../types';
import { ConfirmSheet } from './ConfirmSheet';
import { combineByKind, describeResult, isImportable, KIND_NOUN, replaceKinds, runImport, sheetLabel } from './importPlan';
import { Section } from './Section';

type Phase =
  | { name: 'idle' }
  | { name: 'reading'; fileName: string }
  | { name: 'error'; message: string }
  | { name: 'preview'; fileName: string; results: ImportResult[] }
  | { name: 'done'; summary: ImportSummary; failure: string | null };

const ACCEPT = '.csv,.xlsx,.xlsm,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const KNOWN_EXTENSION = /\.(csv|xlsx|xlsm|xls|txt)$/i;

/** A calm, specific reason a picked file cannot be used (before reading it), or null. */
function problemWith(file: File): string | null {
  if (file.size === 0) return `"${file.name}" is empty.`;
  if (!KNOWN_EXTENSION.test(file.name) && !/csv|spreadsheetml|text\/plain/.test(file.type)) {
    return `"${file.name}" is not a spreadsheet. Choose a .csv or .xlsx file.`;
  }
  return null;
}

function ChoiceRow({
  type,
  name,
  checked,
  onChange,
  title,
  detail,
}: {
  type: 'checkbox' | 'radio';
  name?: string;
  checked: boolean;
  onChange: () => void;
  title: string;
  detail: ReactNode;
}) {
  return (
    <label
      className={`flex min-h-14 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 active:bg-linen ${
        checked ? 'border-navy bg-navy-tint' : 'border-hairline-strong bg-paper'
      } has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-navy`}
    >
      <input type={type} name={name} checked={checked} onChange={onChange} className="mt-1 size-5 shrink-0 accent-navy focus-visible:outline-none" />
      <span className="min-w-0 flex-1">
        <span className="block text-base font-bold leading-snug">{title}</span>
        <span className="block text-base leading-snug text-sepia">{detail}</span>
      </span>
    </label>
  );
}

export function ImportSection() {
  const { applyImport, stats, sheet } = useCatalog();
  const fileRef = useRef<HTMLInputElement>(null);
  const readToken = useRef(0);
  const [phase, setPhase] = useState<Phase>({ name: 'idle' });
  const [picked, setPicked] = useState<boolean[]>([]);
  const [mode, setMode] = useState<ImportMode>('merge');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // picking the same file again must still fire a change
    if (!file) return;
    const token = ++readToken.current;
    const problem = problemWith(file);
    if (problem) {
      setPhase({ name: 'error', message: problem });
      return;
    }
    setPhase({ name: 'reading', fileName: file.name });
    try {
      const results = await readSpreadsheetFile(file);
      if (token !== readToken.current) return;
      setPicked(results.map(isImportable));
      setMode('merge');
      setPhase({ name: 'preview', fileName: file.name, results });
    } catch (err) {
      if (token !== readToken.current) return;
      setPhase({ name: 'error', message: err instanceof Error ? err.message : 'That file could not be read.' });
    }
  };

  const chooseFile = () => fileRef.current?.click();

  const chosen = phase.name === 'preview' ? phase.results.filter((_, i) => picked[i]) : [];
  const replaceable = replaceKinds(chosen);
  const hasCatalogSheet = replaceable.length > 0;
  // a synced library belongs to the sheet too, so a file can only add to it
  const replaceOff = sheet.mode !== 'off' && chosen.some((r) => r.kind === 'library');
  const effectiveMode: ImportMode = hasCatalogSheet && !replaceOff ? mode : 'merge';

  const apply = async () => {
    setBusy(true);
    const run = await runImport(chosen, effectiveMode, applyImport);
    setBusy(false);
    setConfirming(false);
    haptic();
    setPhase({ name: 'done', summary: run.summary, failure: run.failure });
  };

  const startImport = () => {
    if (effectiveMode === 'replace') setConfirming(true);
    else void apply();
  };

  const nowCount = (k: 'library' | 'wishlist') => (k === 'library' ? stats.owned : stats.wishlist);

  return (
    <Section
      id="import"
      title="Import a spreadsheet"
      icon={<FileUp size={22} />}
      intro="Bring in a refreshed library or wishlist, or a fair haul you exported earlier."
    >
      <input ref={fileRef} type="file" accept={ACCEPT} onChange={onFile} aria-label="Spreadsheet file" tabIndex={-1} className="sr-only" />

      {phase.name === 'idle' || phase.name === 'error' || phase.name === 'done' ? (
        <>
          {phase.name === 'done' ? <ImportDone summary={phase.summary} failure={phase.failure} /> : null}
          {phase.name === 'error' ? (
            <p role="alert" className="flex items-start gap-2 rounded-lg bg-crimson-tint px-3 py-2.5 text-base font-semibold leading-snug text-crimson">
              <AlertTriangle aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{phase.message}</span>
            </p>
          ) : null}
          <Button variant={phase.name === 'done' ? 'secondary' : 'primary'} size="lg" icon={<FileUp size={20} />} onClick={chooseFile}>
            {phase.name === 'done' ? 'Import another file' : phase.name === 'error' ? 'Choose another file' : 'Choose a .csv or .xlsx file'}
          </Button>
          {phase.name === 'idle' ? (
            <p className="text-sm leading-snug text-sepia">
              Works with your Books of Miyavakee workbook, a Books to buy sheet or a Fair Haul export. Up to 15 MB.
            </p>
          ) : null}
        </>
      ) : null}

      {phase.name === 'reading' ? (
        <p role="status" className="rounded-lg border border-dashed border-hairline-strong px-3 py-4 text-base text-sepia [overflow-wrap:anywhere]">
          Reading {phase.fileName}…
        </p>
      ) : null}

      {phase.name === 'preview' ? (
        <>
          <p role="status" className="flex items-start gap-2 text-base leading-snug [overflow-wrap:anywhere]">
            <Info aria-hidden="true" size={20} className="mt-0.5 shrink-0 text-navy" />
            <span>
              <strong>{phase.fileName}</strong>: {plural(phase.results.filter(isImportable).length, 'usable sheet')}. Tick what to bring in.
            </span>
          </p>

          <fieldset className="flex flex-col gap-2">
            <legend className="sr-only">Sheets to import</legend>
            {phase.results.map((r, i) =>
              isImportable(r) ? (
                <ChoiceRow
                  key={`${r.sheetName ?? 'file'}-${i}`}
                  type="checkbox"
                  checked={!!picked[i]}
                  onChange={() => setPicked((p) => p.map((v, j) => (j === i ? !v : v)))}
                  title={sheetLabel(r, phase.fileName)}
                  detail={describeResult(r)}
                />
              ) : null,
            )}
          </fieldset>

          <SheetNotes results={phase.results} fileName={phase.fileName} />

          {hasCatalogSheet ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-base font-bold">How should it be added?</legend>
              <ChoiceRow
                type="radio"
                name="import-mode"
                checked={effectiveMode === 'merge'}
                onChange={() => setMode('merge')}
                title="Merge"
                detail="Add new books and fill in blanks. Nothing you have is removed."
              />
              {replaceOff ? (
                <p className="text-sm leading-snug text-sepia">Replace is off while your library is synced with the Google Sheet.</p>
              ) : (
                <ChoiceRow
                  type="radio"
                  name="import-mode"
                  checked={mode === 'replace'}
                  onChange={() => setMode('replace')}
                  title="Replace"
                  detail={`Swap the current ${replaceable.map((k) => KIND_NOUN[k]).join(' and ')} for this file. You will be asked to confirm.`}
                />
              )}
            </fieldset>
          ) : null}
          {chosen.some((r) => r.kind === 'fair') ? (
            <p className="text-sm leading-snug text-sepia">A fair haul is always merged, so your bag is never wiped by an import.</p>
          ) : null}

          <Button size="lg" icon={<FileUp size={20} />} onClick={startImport} disabled={chosen.length === 0 || busy}>
            {chosen.length === 0 ? 'Tick a sheet to import' : `Import ${plural(chosen.length, 'sheet')}`}
          </Button>
          <Button variant="secondary" onClick={chooseFile} disabled={busy}>
            Choose a different file
          </Button>
        </>
      ) : null}

      <ConfirmSheet
        open={confirming}
        title="Replace your list?"
        confirmLabel="Replace and import"
        onConfirm={() => void apply()}
        onCancel={() => setConfirming(false)}
        busy={busy}
      >
        {replaceable.map((k) => {
          const rows = combineByKind(chosen).find((g) => g.kind === k)?.records.length ?? 0;
          return (
            <p key={k}>
              Your <strong>{KIND_NOUN[k]}</strong> ({plural(nowCount(k), 'book')} now) will be replaced by{' '}
              <strong>{plural(rows, 'book')}</strong> from this file.
            </p>
          );
        })}
        <p>Books you added by hand to {replaceable.length > 1 ? 'those lists' : 'that list'} are replaced too. Your fair haul is not touched.</p>
        <p className="text-sepia">Tip: download a full backup first (Full backup, below). Replacing cannot be undone.</p>
      </ConfirmSheet>
    </Section>
  );
}

function SheetNotes({ results, fileName }: { results: ImportResult[]; fileName: string }) {
  const notes = results.flatMap((r) => r.warnings.map((w) => ({ from: isImportable(r) ? sheetLabel(r, fileName) : '', text: w, skipped: !isImportable(r) })));
  if (notes.length === 0) return null;
  const skipped = notes.filter((n) => n.skipped);
  const other = notes.filter((n) => !n.skipped);
  return (
    <div className="flex flex-col gap-2">
      {skipped.length > 0 ? (
        <details className="rounded-lg border border-dashed border-hairline-strong">
          <summary className="flex min-h-12 cursor-pointer items-center px-3 text-base font-semibold">
            {plural(skipped.length, 'sheet')} left out
          </summary>
          <ul className="flex flex-col gap-1 px-3 pb-3 text-sm leading-snug text-sepia">
            {skipped.map((n, i) => (
              <li key={i} className="[overflow-wrap:anywhere]">
                {n.text}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {other.length > 0 ? (
        <details className="rounded-lg border border-hairline-strong bg-paper">
          <summary className="flex min-h-12 cursor-pointer items-center px-3 text-base font-semibold">{plural(other.length, 'note')} about the rows</summary>
          <ul className="flex flex-col gap-1 px-3 pb-3 text-sm leading-snug text-sepia">
            {other.map((n, i) => (
              <li key={i} className="[overflow-wrap:anywhere]">
                {n.from ? `${n.from}: ` : ''}
                {n.text}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function ImportDone({ summary, failure }: { summary: ImportSummary; failure: string | null }) {
  const nothing = summary.added + summary.updated === 0;
  return (
    <div role="status" className="rounded-lg border border-hairline-strong bg-paper px-3 py-3">
      <p className={`flex items-center gap-2 font-display text-lg font-semibold ${failure ? 'text-crimson' : 'text-forest'}`}>
        {failure ? <AlertTriangle aria-hidden="true" size={20} /> : <CircleCheck aria-hidden="true" size={20} />}
        {failure ? 'Import stopped' : nothing ? 'Nothing new to add' : 'Import finished'}
      </p>
      {failure ? <p className="mt-1 text-base font-semibold leading-snug text-crimson [overflow-wrap:anywhere]">{failure}</p> : null}
      <StatLine
        className="mt-3"
        size="sm"
        items={[
          { label: 'added', value: summary.added },
          { label: 'updated', value: summary.updated },
          { label: 'skipped', value: summary.skipped },
        ]}
      />
      <p className="mt-3 text-sm leading-snug text-sepia">
        Added {formatCount(summary.added)} {summary.added === 1 ? 'book' : 'books'}, filled in {formatCount(summary.updated)}. Skipped rows were already in your lists or were empty.
      </p>
      {summary.warnings.length > 0 ? (
        <ul className="mt-2 flex flex-col gap-1 text-sm leading-snug text-sepia">
          {summary.warnings.map((w, i) => (
            <li key={i} className="[overflow-wrap:anywhere]">
              {w}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
