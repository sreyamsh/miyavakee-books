// Is the data really saved on this phone, and will the browser keep it? A short plain status.

import { HardDrive, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '../../components/Button';
import { requestPersistentStorage } from '../../lib/db';
import { useCatalog } from '../../state';
import { formatBytes } from './download';
import { Section } from './Section';

interface Info {
  /** navigator.storage.persisted(); null when the browser cannot say */
  persisted: boolean | null;
  usage?: number;
  quota?: number;
}

async function readStorage(): Promise<Info> {
  const s = typeof navigator === 'undefined' ? undefined : navigator.storage;
  if (!s) return { persisted: null };
  const persisted = typeof s.persisted === 'function' ? await s.persisted() : null;
  const est = typeof s.estimate === 'function' ? await s.estimate() : undefined;
  return { persisted, usage: est?.usage, quota: est?.quota };
}

export function StorageStatus() {
  const { persistent } = useCatalog();
  const [info, setInfo] = useState<Info>({ persisted: null });
  const [asked, setAsked] = useState<'idle' | 'refused'>('idle');

  useEffect(() => {
    let alive = true;
    readStorage().then(
      (i) => alive && setInfo(i),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [persistent]);

  const canAsk = persistent && info.persisted === false && typeof navigator !== 'undefined' && typeof navigator.storage?.persist === 'function';

  const ask = async () => {
    const granted = await requestPersistentStorage();
    setAsked(granted ? 'idle' : 'refused');
    readStorage().then(setInfo, () => undefined);
  };

  return (
    <Section id="storage" title="Storage on this phone" icon={<HardDrive size={22} />}>
      {persistent ? (
        <p className="flex items-start gap-2 text-base leading-snug">
          <ShieldCheck aria-hidden="true" size={20} className="mt-0.5 shrink-0 text-forest" />
          <span>Saved on this phone. Your bag works with no signal.</span>
        </p>
      ) : (
        <p role="alert" className="flex items-start gap-2 rounded-lg bg-crimson-tint px-3 py-2.5 text-base font-semibold leading-snug text-crimson">
          <TriangleAlert aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
          <span>Memory only. This browser is not letting the app save, so everything is lost when you close it. Download a backup often.</span>
        </p>
      )}

      {persistent && info.persisted === true ? (
        <p className="text-base leading-snug text-sepia">Protected: the browser will not clear it on its own.</p>
      ) : null}
      {persistent && info.persisted === false ? (
        <p className="text-base leading-snug text-sepia">Not protected: the browser may clear it if the phone runs low on space.</p>
      ) : null}
      {asked === 'refused' ? (
        <p className="text-base leading-snug text-sepia">The browser said no. Adding the app to your home screen usually helps.</p>
      ) : null}
      {canAsk ? (
        <Button variant="secondary" onClick={() => void ask()}>
          Ask the browser to protect it
        </Button>
      ) : null}

      {info.usage !== undefined ? (
        <p className="text-sm leading-snug text-sepia">
          Using <span className="font-mono tabular">{formatBytes(info.usage)}</span>
          {info.quota ? (
            <>
              {' '}
              of about <span className="font-mono tabular">{formatBytes(info.quota)}</span> allowed
            </>
          ) : null}
          .
        </p>
      ) : null}
    </Section>
  );
}
