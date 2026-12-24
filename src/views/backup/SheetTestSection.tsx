// Temporary card: checks that this phone can reach the owner's Google Sheet script before real
// sync is built. Nothing typed here is saved, and nothing is written to the sheet.

import { CircleAlert, CircleCheck, Sheet } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { TextField } from '../../components/TextField';
import { PING_MESSAGES, pingSheet, type PingResult } from '../../lib/sheetPing';
import { Section } from './Section';

export function SheetTestSection({ className = '' }: { className?: string }) {
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PingResult | null>(null);
  const answer = useRef<HTMLDivElement>(null);

  // the answer appears under the button, which on a small phone is behind the tab bar
  useEffect(() => {
    if (result) answer.current?.scrollIntoView?.({ block: 'nearest' });
  }, [result]);

  async function test(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setResult(null);
    setResult(await pingSheet(url, secret));
    setBusy(false);
  }

  return (
    <Section
      id="sheet-test"
      title="Google Sheet connection test"
      icon={<Sheet size={22} />}
      intro="Temporary. Reads only your sheet's name and tab names; writes nothing and saves nothing."
      className={className}
    >
      <form onSubmit={test} className="flex flex-col gap-3" noValidate>
        <TextField label="Script address" value={url} onChange={setUrl} type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" hint="Ends with /exec" />
        <TextField label="Passphrase" value={secret} onChange={setSecret} type={showSecret ? 'text' : 'password'} autoCapitalize="none" autoCorrect="off" />
        <Button variant="quiet" className="self-start" onClick={() => setShowSecret(!showSecret)}>
          {showSecret ? 'Hide passphrase' : 'Show passphrase'}
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? 'Testing…' : 'Test connection'}
        </Button>
      </form>
      <div ref={answer} role="status" className="scroll-mb-24">
        {result?.ok ? (
          <p className="flex gap-2 text-base font-semibold leading-snug text-forest">
            <CircleCheck aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              Connected to "{result.spreadsheet}". Tabs: {result.tabs.join(', ')}
            </span>
          </p>
        ) : result ? (
          <p className="flex gap-2 text-base font-semibold leading-snug text-crimson">
            <CircleAlert aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{PING_MESSAGES[result.reason]}
              {result.detail ? ` Google said: ${result.detail}` : ''}
            </span>
          </p>
        ) : null}
      </div>
    </Section>
  );
}
