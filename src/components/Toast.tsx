// One toast at a time (a new one replaces the old), 5 s by default, announced politely.
// It docks ABOVE the bottom nav and the on-screen keyboard and never covers either.
//   const toast = useToast();
//   toast.show({ message: 'Marked bought', action: { label: 'Undo', onClick: undo } });
// Outside a <ToastProvider> useToast() is a harmless no-op (handy for isolated view tests).

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  message: string;
  /** main action, usually 'Undo' */
  action?: ToastAction;
  /** optional second action, e.g. 'Add stall / price' */
  secondaryAction?: ToastAction;
  /** default 5000 */
  durationMs?: number;
  /** 'error' announces assertively and keeps the toast a little longer */
  tone?: 'info' | 'error';
}

export interface ToastApi {
  show: (options: ToastOptions) => number;
  dismiss: (id?: number) => void;
}

const NOOP: ToastApi = { show: () => 0, dismiss: () => undefined };
const ToastContext = createContext<ToastApi>(NOOP);

export function useToast(): ToastApi {
  return useContext(ToastContext);
}

interface Active extends ToastOptions {
  id: number;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<Active | null>(null);
  const nextId = useRef(1);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const dismiss = useCallback((id?: number) => {
    setActive((cur) => (cur && (id === undefined || cur.id === id) ? null : cur));
  }, []);

  const show = useCallback((options: ToastOptions) => {
    const id = nextId.current++;
    setActive({ ...options, id });
    return id;
  }, []);

  useEffect(() => {
    clearTimeout(timer.current);
    if (!active) return;
    const ms = active.durationMs ?? (active.tone === 'error' ? 7000 : 5000);
    timer.current = setTimeout(() => dismiss(active.id), ms);
    return () => clearTimeout(timer.current);
  }, [active, dismiss]);

  const api = useMemo<ToastApi>(() => ({ show, dismiss }), [show, dismiss]);

  const run = (a: ToastAction) => {
    dismiss(active?.id);
    a.onClick();
  };

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-3 bottom-dock z-[60] flex justify-center md:inset-x-auto md:right-6"
        role={active?.tone === 'error' ? 'alert' : 'status'}
        aria-live={active?.tone === 'error' ? 'assertive' : 'polite'}
        aria-atomic="true"
      >
        {active ? (
          <div
            key={active.id}
            className="pointer-events-auto relative w-full max-w-md animate-toast-in overflow-hidden rounded-xl bg-ink text-paper shadow-lg md:w-96"
          >
            <p className="px-4 pb-2 pt-3 text-base font-semibold leading-snug [overflow-wrap:anywhere] short:pb-1 short:pt-2">{active.message}</p>
            {active.action || active.secondaryAction ? (
              <div className="flex gap-2 px-3 pb-3 short:pb-2">
                {active.action ? (
                  <button
                    type="button"
                    onClick={() => run(active.action!)}
                    className="press on-dark min-h-12 flex-1 rounded-lg bg-paper px-3 text-base font-extrabold text-ink active:bg-linen"
                  >
                    {active.action.label}
                  </button>
                ) : null}
                {active.secondaryAction ? (
                  <button
                    type="button"
                    onClick={() => run(active.secondaryAction!)}
                    className="press on-dark min-h-12 flex-1 rounded-lg border-2 border-paper/50 px-3 text-base font-bold text-paper active:bg-paper/15"
                  >
                    {active.secondaryAction.label}
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="pb-1" />
            )}
            <span
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-1 origin-left bg-paper/60"
              style={{ animation: `toast-countdown ${active.durationMs ?? (active.tone === 'error' ? 7000 : 5000)}ms linear forwards` }}
            />
          </div>
        ) : null}
      </div>
    </ToastContext.Provider>
  );
}
