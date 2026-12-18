// The phone's Back button / edge-swipe should close an open sheet, not leave the page (or exit the
// installed app with a half-filled form). While a sheet is open it owns one history entry:
//   Back          -> popstate -> onClose()
//   closed by UI  -> the entry it added is popped again (on the next tick, so a React StrictMode
//                    re-run or a second sheet opening right away keeps its own entry)

import { useEffect, useRef } from 'react';

interface SheetState {
  sheet?: string;
}

export function useBackClose(open: boolean, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open || typeof window === 'undefined' || !window.history?.pushState) return;
    const marker = `sheet-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    try {
      window.history.pushState({ ...(window.history.state as object | null), sheet: marker } satisfies SheetState, '');
    } catch {
      return; // history is not writable (sandboxed frame): the sheet still closes with its own buttons
    }
    let closedByBack = false;
    const onPop = () => {
      closedByBack = true;
      onCloseRef.current();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (closedByBack) return;
      window.setTimeout(() => {
        if ((window.history.state as SheetState | null)?.sheet === marker) window.history.back();
      }, 0);
    };
  }, [open]);
}
