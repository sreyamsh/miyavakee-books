// The two small bottom sheets on the Check screen. Mounted only while open, so each starts fresh.

import { useRef, useState, type FormEvent } from 'react';
import { BottomSheet } from '../../components/BottomSheet';
import { Button } from '../../components/Button';
import { TextField } from '../../components/TextField';
import type { FairPurchase, UnlistedDraft } from '../../types';

function messageOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.';
}

/** Log a book that is on neither list. Pre-filled with what was typed in the search box. */
export function LogUnlistedSheet({
  initialTitle,
  onSave,
  onClose,
}: {
  initialTitle: string;
  onSave: (draft: UnlistedDraft) => Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(initialTitle.trim());
  const [author, setAuthor] = useState('');
  const [publisher, setPublisher] = useState('');
  const [stall, setStall] = useState('');
  const [price, setPrice] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (saving) return;
    if (!title.trim()) {
      setError('Enter the book title first.');
      titleRef.current?.focus();
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({ title, author, publisher, stall, price });
    } catch (err) {
      setError(messageOf(err));
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      open
      onClose={onClose}
      title="Log Unlisted Purchase"
      description="For a book that is on neither list. It goes into your bag so you will not buy it twice."
      initialFocusRef={title.trim() ? undefined : titleRef}
      footer={
        <Button size="lg" onClick={() => void submit()} disabled={saving}>
          {saving ? 'Saving…' : 'Save to my bag'}
        </Button>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-3 pb-1" noValidate>
        <TextField
          label="Title"
          requiredMark
          value={title}
          onChange={(v) => {
            setTitle(v);
            setError('');
          }}
          inputRef={titleRef}
          error={error}
          autoCapitalize="words"
        />
        <TextField label="Author" value={author} onChange={setAuthor} autoCapitalize="words" />
        <TextField label="Publisher" value={publisher} onChange={setPublisher} autoCapitalize="words" />
        <div className="grid grid-cols-2 gap-3">
          <TextField label="Stall" value={stall} onChange={setStall} placeholder="e.g. A12" />
          <TextField label="Price" value={price} onChange={setPrice} placeholder="e.g. 250" inputMode="decimal" enterKeyHint="done" />
        </div>
        {/* lets the keyboard's Go/Return key submit */}
        <button type="submit" hidden />
      </form>
    </BottomSheet>
  );
}

/** Add or change the stall and price of something already in the bag. */
export function StallPriceSheet({
  purchase,
  onSave,
  onClose,
}: {
  purchase: FairPurchase;
  onSave: (patch: { stall: string; price: string }) => Promise<void>;
  onClose: () => void;
}) {
  const [stall, setStall] = useState(purchase.stall);
  const [price, setPrice] = useState(purchase.price);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const stallRef = useRef<HTMLInputElement>(null);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await onSave({ stall, price });
    } catch (err) {
      setError(messageOf(err));
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      open
      onClose={onClose}
      title="Stall and price"
      description={purchase.title}
      initialFocusRef={stallRef}
      footer={
        <Button size="lg" onClick={() => void submit()} disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-3 pb-1" noValidate>
        <TextField label="Stall" value={stall} onChange={setStall} inputRef={stallRef} placeholder="e.g. Tulika, A12" />
        <TextField label="Price" value={price} onChange={setPrice} placeholder="e.g. 250" inputMode="decimal" enterKeyHint="done" error={error} />
        <button type="submit" hidden />
      </form>
    </BottomSheet>
  );
}
