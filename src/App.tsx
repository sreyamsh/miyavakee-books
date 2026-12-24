// App shell: compact sticky header, four tabs (state-based, no router), bottom nav on phones and
// a left rail on wider screens. Check is bundled for first paint; the other views load on demand
// and, once opened, stay mounted (hidden) so filters and scroll positions survive tab switches.

import { TriangleAlert } from 'lucide-react';
import { lazy, Suspense, useCallback, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { AppHeader } from './components/AppHeader';
import { BottomNav, SideRail, TABS, type TabId } from './components/AppNav';
import { Button } from './components/Button';
import { ErrorBoundary } from './components/ErrorBoundary';
import { EmptyState } from './components/EmptyState';
import { LoadingState } from './components/LoadingState';
import { HeaderSlotContext, TabActiveContext } from './components/StickyToolbar';
import { ToastProvider } from './components/Toast';
import { useVisualViewportSync } from './components/viewport';
import { PASSING_FAILURES } from './lib/sync/transport';
import { useCatalog } from './state';
import CheckView from './views/CheckView';

const WishlistView = lazy(() => import('./views/WishlistView'));
const LibraryView = lazy(() => import('./views/LibraryView'));
const BackupView = lazy(() => import('./views/BackupView'));
const LAZY: Record<Exclude<TabId, 'check'>, ComponentType> = {
  wishlist: WishlistView,
  library: LibraryView,
  backup: BackupView,
};

// Optional plug-ins, picked up automatically when the files exist (each default-exports a
// prop-less component): <OfflineBadge/> sits in the header, <UpdateToast/> is mounted once.
const plugins = import.meta.glob<ComponentType>('./components/{OfflineBadge,UpdateToast}.tsx', { eager: true, import: 'default' });
const OfflineBadge = plugins['./components/OfflineBadge.tsx'];
const UpdateToast = plugins['./components/UpdateToast.tsx'];

function Shell() {
  useVisualViewportSync();
  const { status, error, persistent, writeError, dismissWriteError, stats, sheet } = useCatalog();
  const [tab, setTab] = useState<TabId>('check');
  const [opened, setOpened] = useState<ReadonlySet<TabId>>(() => new Set<TabId>(['check']));
  const [query, setQuery] = useState('');
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const scrollMemo = useRef<Partial<Record<TabId, number>>>({});
  const current = useRef(tab);
  current.current = tab;

  const go = useCallback((next: TabId) => {
    if (next === current.current) {
      if (window.scrollY > 0) window.scrollTo({ top: 0 });
      return;
    }
    scrollMemo.current[current.current] = window.scrollY;
    setTab(next);
    setOpened((prev) => (prev.has(next) ? prev : new Set(prev).add(next)));
  }, []);

  // each tab reopens where it was left
  useLayoutEffect(() => {
    const y = scrollMemo.current[tab] ?? 0;
    if (window.scrollY !== y) window.scrollTo(0, y);
  }, [tab]);

  const ready = status === 'ready';
  const sheetNeedsYou =
    sheet.mode === 'connected' &&
    (sheet.held.length > 0 ||
      sheet.removed.length > 0 ||
      sheet.notices.length > 0 ||
      (sheet.error !== null && !PASSING_FAILURES.includes(sheet.error.reason)));

  return (
    <HeaderSlotContext.Provider value={slot}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-lg focus:bg-navy focus:px-4 focus:py-3 focus:font-bold focus:text-white"
      >
        Skip to content
      </a>
      <AppHeader haul={stats.haul} slotRef={setSlot} badge={OfflineBadge ? <OfflineBadge /> : null} />
      <div className="mx-auto flex max-w-6xl px-safe md:gap-6 md:px-4">
        <SideRail tab={tab} onChange={go} />
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 px-4 pb-nav outline-none md:px-0 md:pb-10">
          {!persistent ? (
            <p role="status" className="mt-3 flex items-start gap-2 rounded-lg bg-crimson-tint px-3 py-2 text-sm font-semibold leading-snug text-crimson">
              <TriangleAlert aria-hidden="true" size={18} className="mt-px shrink-0" />
              <span>Saved in memory only. Your bag will be lost when you close this tab.</span>
            </p>
          ) : null}
          {writeError ? (
            <div role="alert" className="mt-3 flex items-center gap-2 rounded-lg bg-crimson-tint py-1 pl-3 pr-1 text-sm font-semibold leading-snug text-crimson">
              <TriangleAlert aria-hidden="true" size={18} className="shrink-0" />
              <span className="min-w-0 flex-1">Last change not saved: {writeError}</span>
              <button
                type="button"
                onClick={dismissWriteError}
                className="press min-h-11 shrink-0 rounded-lg px-3 font-bold underline underline-offset-4 active:bg-crimson/10"
              >
                Dismiss
              </button>
            </div>
          ) : null}
          {sheetNeedsYou ? (
            <div role="status" className="mt-3 flex items-center gap-2 rounded-lg bg-crimson-tint py-1 pl-3 pr-1 text-sm font-semibold leading-snug text-crimson">
              <TriangleAlert aria-hidden="true" size={18} className="shrink-0" />
              <span className="min-w-0 flex-1">Google Sheet sync needs attention.</span>
              <button
                type="button"
                onClick={() => go('backup')}
                className="press min-h-11 shrink-0 rounded-lg px-3 font-bold underline underline-offset-4 active:bg-crimson/10"
              >
                View
              </button>
            </div>
          ) : null}
          {TABS.filter((t) => opened.has(t.id)).map(({ id, label }) => {
            const View = id === 'check' ? null : LAZY[id];
            return (
              <TabActiveContext.Provider key={id} value={id === tab}>
                <section hidden={id !== tab} aria-label={label}>
                  {View === null ? (
                    <ErrorBoundary label="Check">
                      <CheckView query={query} onQueryChange={setQuery} />
                    </ErrorBoundary>
                  ) : status === 'error' ? (
                    <EmptyState
                      tone="caution"
                      title="The library would not open"
                      description={error ?? 'Reload the page to try again.'}
                      action={<Button onClick={() => window.location.reload()}>Reload</Button>}
                    />
                  ) : ready ? (
                    <ErrorBoundary label={label}>
                      <Suspense fallback={<LoadingState label={`Opening ${label}…`} />}>
                        <View />
                      </Suspense>
                    </ErrorBoundary>
                  ) : (
                    <LoadingState />
                  )}
                </section>
              </TabActiveContext.Provider>
            );
          })}
        </main>
      </div>
      <BottomNav tab={tab} onChange={go} />
      {UpdateToast ? <UpdateToast /> : null}
    </HeaderSlotContext.Provider>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <Shell />
    </ToastProvider>
  );
}
