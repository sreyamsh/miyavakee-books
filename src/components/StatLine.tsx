// A row of big mono numbers with small labels under them (counts, tallies).
//   <StatLine items={[{ label: 'owned', value: 709 }, { label: 'in bag', value: 3 }]} />

export interface StatItem {
  label: string;
  value: number | string;
}

export interface StatLineProps {
  items: ReadonlyArray<StatItem>;
  /** 'lg' for a headline row, 'sm' for a compact one (default 'lg') */
  size?: 'sm' | 'lg';
  className?: string;
}

export function StatLine({ items, size = 'lg', className = '' }: StatLineProps) {
  return (
    <dl className={`grid grid-flow-col auto-cols-fr divide-x divide-hairline-strong ${className}`}>
      {items.map((s) => (
        <div key={s.label} className="flex flex-col-reverse items-center px-2 text-center">
          <dt className="text-sm leading-tight text-sepia">{s.label}</dt>
          <dd className={`font-mono tabular font-semibold leading-tight text-ink ${size === 'lg' ? 'text-[1.75rem]' : 'text-xl'}`}>
            {typeof s.value === 'number' ? s.value.toLocaleString('en-US') : s.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
