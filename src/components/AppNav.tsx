// Main navigation. Phone: fixed bottom bar in the thumb zone (4 tabs, icon + label, >= 60px tall,
// safe-area aware, hidden while the keyboard is open). md and up: a vertical rail on the left.

import { Archive, Bookmark, Library, SearchCheck, type LucideIcon } from 'lucide-react';

export type TabId = 'check' | 'wishlist' | 'library' | 'backup';

export const TABS: ReadonlyArray<{ id: TabId; label: string; Icon: LucideIcon }> = [
  { id: 'check', label: 'Check', Icon: SearchCheck },
  { id: 'wishlist', label: 'Wishlist', Icon: Bookmark },
  { id: 'library', label: 'Library', Icon: Library },
  { id: 'backup', label: 'Backup', Icon: Archive },
];

interface NavProps {
  tab: TabId;
  onChange: (tab: TabId) => void;
}

export function BottomNav({ tab, onChange }: NavProps) {
  return (
    <nav
      aria-label="Main"
      className="app-bottom-nav fixed inset-x-0 bottom-0 z-40 border-t border-hairline-strong bg-paper pb-safe px-safe md:hidden"
    >
      <ul className="mx-auto grid max-w-lg grid-cols-4">
        {TABS.map(({ id, label, Icon }) => {
          const current = id === tab;
          return (
            <li key={id}>
              <button
                type="button"
                aria-current={current ? 'page' : undefined}
                onClick={() => onChange(id)}
                className={`press relative flex h-[var(--nav-h)] w-full flex-col items-center justify-center gap-0.5 text-[0.875rem] leading-none active:bg-linen ${
                  current ? 'font-extrabold text-navy' : 'font-semibold text-sepia'
                }`}
              >
                <span aria-hidden="true" className={`absolute inset-x-5 top-0 h-[3px] rounded-b ${current ? 'bg-navy' : 'bg-transparent'}`} />
                <Icon aria-hidden="true" size={24} strokeWidth={current ? 2.5 : 2} />
                {label}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function SideRail({ tab, onChange }: NavProps) {
  return (
    <nav aria-label="Main" className="hidden w-44 shrink-0 md:block">
      <ul className="sticky top-28 flex flex-col gap-1 py-4">
        {TABS.map(({ id, label, Icon }) => {
          const current = id === tab;
          return (
            <li key={id}>
              <button
                type="button"
                aria-current={current ? 'page' : undefined}
                onClick={() => onChange(id)}
                className={`press flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-base ${
                  current ? 'bg-navy font-bold text-white' : 'font-semibold text-ink hover:bg-linen active:bg-linen'
                }`}
              >
                <Icon aria-hidden="true" size={22} />
                {label}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
