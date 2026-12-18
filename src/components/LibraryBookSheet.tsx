// The add / edit form for a library book, in a bottom sheet (a centred modal from md up).
// Title is the only required field. The Save button lives in the sheet footer so the keyboard
// never hides it; the publisher field suggests the publishers already in the library.

import { Check, Minus, Plus } from 'lucide-react';
import { useId, useRef, useState, type FormEvent } from 'react';
import { AGE_LABELS } from '../lib/labels';
import type { AgeCode, CatalogRecord, LibraryDraft } from '../types';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';
import { TextField } from './TextField';

export interface LibraryBookSheetProps {
  /** present = edit this book; absent = add a new one */
  book?: CatalogRecord;
  /** add mode: a title to start from (e.g. what was typed in the search box) */
  initialTitle?: string;
  /** publishers already in the library (suggestions) */
  publishers: ReadonlyArray<string>;
  onSave: (draft: LibraryDraft) => Promise<void>;
  onClose: () => void;
}

const AGE_CODES: ReadonlyArray<AgeCode> = ['B', 'K', 'M', 'T', 'A', 'C'];
const LANGUAGES: ReadonlyArray<[string, string]> = [
  ['', 'Not set'],
  ['English', 'English'],
  ['Telugu', 'Telugu'],
  ['Multi', 'More than one language'],
];
const MAX_COPIES = 999;

function messageOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.';
}

function fieldClass(): string {
  return 'block min-h-12 w-full rounded-lg border border-hairline-strong bg-white px-3 text-base text-ink focus-visible:border-navy';
}

function SelectField({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: ReadonlyArray<[string, string]> }) {
  const id = useId();
  const all = options.some(([v]) => v === value) ? options : [...options, [value, value] as [string, string]];
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold text-ink">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={fieldClass()}>
        {all.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Age groups as a fixed two-column grid of check boxes (nothing moves when one is ticked). */
function AgeGroups({ value, onChange }: { value: ReadonlyArray<AgeCode>; onChange: (next: AgeCode[]) => void }) {
  const toggle = (code: AgeCode) => onChange(value.includes(code) ? value.filter((c) => c !== code) : AGE_CODES.filter((c) => c === code || value.includes(c)));
  return (
    <div>
      <p className="mb-1 text-sm font-semibold text-ink">Age group</p>
      <div role="group" aria-label="Age group" className="grid grid-cols-2 gap-x-2">
        {AGE_CODES.map((code) => {
          const on = value.includes(code);
          return (
            <button
              key={code}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(code)}
              className={`press flex min-h-12 items-center gap-2.5 rounded-lg px-1 text-left text-base leading-tight active:bg-linen ${on ? 'font-bold text-navy' : 'font-medium text-ink'}`}
            >
              <span
                aria-hidden="true"
                className={`flex size-6 shrink-0 items-center justify-center rounded border-2 ${on ? 'border-navy bg-navy text-white' : 'border-hairline-strong bg-white'}`}
              >
                {on ? <Check size={16} strokeWidth={3.5} /> : null}
              </span>
              {AGE_LABELS[code]}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** [-] 2 [+]: big buttons for one-handed use, plus a number field for typing. */
function CopiesField({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) {
  const id = useId();
  const n = Number.parseInt(value, 10);
  const step = (d: number) => onChange(String(Math.min(MAX_COPIES, Math.max(1, (Number.isFinite(n) ? n : 1) + d))));
  const button = 'press flex size-12 shrink-0 items-center justify-center rounded-lg border-2 border-navy bg-paper text-navy active:bg-navy-tint disabled:opacity-40';
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold text-ink">
        Copies
      </label>
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Fewer copies" disabled={Number.isFinite(n) && n <= 1} onClick={() => step(-1)} className={button}>
          <Minus aria-hidden="true" size={22} />
        </button>
        <input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 3))}
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className="block h-12 w-20 rounded-lg border border-hairline-strong bg-white px-2 text-center font-mono text-lg font-semibold tabular text-ink focus-visible:border-navy"
        />
        <button type="button" aria-label="More copies" disabled={Number.isFinite(n) && n >= MAX_COPIES} onClick={() => step(1)} className={button}>
          <Plus aria-hidden="true" size={22} />
        </button>
      </div>
      {error ? (
        <p id={`${id}-error`} className="mt-1 text-sm font-semibold text-crimson">
          <span className="sr-only">Fix this: </span>
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function LibraryBookSheet({ book, initialTitle, publishers, onSave, onClose }: LibraryBookSheetProps) {
  const editing = !!book;
  const [title, setTitle] = useState(book?.title ?? initialTitle?.trim() ?? '');
  const [author, setAuthor] = useState(book?.author ?? '');
  const [illustrator, setIllustrator] = useState(book?.illustrator ?? '');
  const [publisher, setPublisher] = useState(book?.publisher ?? '');
  const [language, setLanguage] = useState(String(book?.language ?? ''));
  const [ages, setAges] = useState<AgeCode[]>(book?.ageGroups ?? []);
  const [copies, setCopies] = useState(String(book?.copyCount ?? 1));
  const [note, setNote] = useState(book?.note ?? '');
  const [titleError, setTitleError] = useState('');
  const [copiesError, setCopiesError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (saving) return;
    const count = copies.trim() === '' ? 1 : Number.parseInt(copies, 10);
    let bad = false;
    if (!title.trim()) {
      setTitleError('Enter the book title first.');
      titleRef.current?.focus();
      bad = true;
    }
    if (!Number.isFinite(count) || count < 1 || count > MAX_COPIES) {
      setCopiesError(`Copies must be between 1 and ${MAX_COPIES}.`);
      bad = true;
    }
    if (bad) return;
    setSaving(true);
    setSaveError('');
    try {
      await onSave({ title, author, illustrator, publisher, language, ageGroups: ages, copyCount: count, note });
    } catch (err) {
      setSaveError(messageOf(err));
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      open
      onClose={onClose}
      title={editing ? 'Edit book' : 'Add book'}
      description={editing ? undefined : 'It goes into your library on this device.'}
      initialFocusRef={editing ? undefined : titleRef}
      footer={
        <div className="flex flex-col gap-2">
          {saveError ? (
            <p role="alert" className="text-sm font-semibold text-crimson">
              {saveError}
            </p>
          ) : null}
          <Button size="lg" onClick={() => void submit()} disabled={saving}>
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Add to library'}
          </Button>
        </div>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-3 pb-1" noValidate>
        <TextField
          label="Title"
          requiredMark
          value={title}
          onChange={(v) => {
            setTitle(v);
            setTitleError('');
          }}
          inputRef={titleRef}
          error={titleError}
          autoCapitalize="words"
        />
        <TextField label="Author" value={author} onChange={setAuthor} autoCapitalize="words" />
        <TextField label="Illustrator" value={illustrator} onChange={setIllustrator} autoCapitalize="words" />
        <TextField label="Publisher" value={publisher} onChange={setPublisher} autoCapitalize="words" list={listId} />
        <datalist id={listId}>
          {publishers.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
        <SelectField label="Language" value={language} onChange={setLanguage} options={LANGUAGES} />
        <AgeGroups value={ages} onChange={setAges} />
        <CopiesField
          value={copies}
          onChange={(v) => {
            setCopies(v);
            setCopiesError('');
          }}
          error={copiesError}
        />
        <TextField label="Note" value={note} onChange={setNote} placeholder="e.g. hard bound" enterKeyHint="done" />
        {/* lets the keyboard's Go/Return key submit */}
        <button type="submit" hidden />
      </form>
    </BottomSheet>
  );
}
