// The library at a glance, in mono: titles, copies and the biggest languages.

import { StatLine } from './StatLine';

export interface LibraryStatsHeaderProps {
  titles: number;
  copies: number;
  languages: ReadonlyArray<{ language: string; count: number }>;
}

export function LibraryStatsHeader({ titles, copies, languages }: LibraryStatsHeaderProps) {
  return (
    <section aria-label="Library totals" className="rounded-xl border border-hairline bg-linen py-3">
      <StatLine
        size="sm"
        items={[
          { label: 'titles', value: titles },
          { label: 'copies', value: copies },
          ...languages.slice(0, 3).map((l) => ({ label: l.language, value: l.count })),
        ]}
      />
    </section>
  );
}
