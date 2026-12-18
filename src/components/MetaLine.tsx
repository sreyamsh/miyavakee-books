// One compact line of plain-text metadata joined by a middle dot. Zero pills, zero badges.
//   <MetaLine parts={['Picture Book', 'English', { text: '#1042', mono: true }]} />
//   -> Picture Book · English · #1042

import type { ReactNode } from 'react';

export type MetaPart = string | number | null | undefined | false | { text: string; mono?: boolean };

function normalise(parts: ReadonlyArray<MetaPart>): Array<{ text: string; mono: boolean }> {
  const out: Array<{ text: string; mono: boolean }> = [];
  for (const p of parts) {
    if (p === null || p === undefined || p === false) continue;
    const text = String(typeof p === 'object' ? p.text : p).trim();
    if (text) out.push({ text, mono: typeof p === 'object' && !!p.mono });
  }
  return out;
}

export interface MetaLineProps {
  parts: ReadonlyArray<MetaPart>;
  className?: string;
}

export function MetaLine({ parts, className = '' }: MetaLineProps) {
  const items = normalise(parts);
  if (items.length === 0) return null;
  const base = `text-sm leading-snug text-sepia ${className}`;
  if (!items.some((i) => i.mono)) return <p className={base}>{items.map((i) => i.text).join(' · ')}</p>;
  const nodes: ReactNode[] = [];
  items.forEach((item, i) => {
    if (i > 0) nodes.push(' · ');
    nodes.push(
      item.mono ? (
        <span key={i} className="font-mono tabular text-[0.875rem]">
          {item.text}
        </span>
      ) : (
        item.text
      ),
    );
  });
  return <p className={base}>{nodes}</p>;
}
