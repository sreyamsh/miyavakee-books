// A sheet that slides up from the bottom on phones (centered modal from md up).
// Focus is trapped, Esc and the backdrop close it, background content is inert, focus returns
// to whatever opened it, and the panel follows the visual viewport so the keyboard never covers
// the footer (put the primary action in `footer`).

import { X } from 'lucide-react';
import { useEffect, useId, useRef, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useBackClose } from './useBackClose';

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  /** visible heading, also the dialog's accessible name */
  title: string;
  description?: string;
  children: ReactNode;
  /** sticky footer, e.g. a full-width primary 'Save' button */
  footer?: ReactNode;
  /** element to focus on open (e.g. an empty title input); default is the dialog itself */
  initialFocusRef?: RefObject<HTMLElement | null>;
}

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function BottomSheet({ open, onClose, title, description, children, footer, initialFocusRef }: BottomSheetProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useBackClose(open, onClose);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const body = document.body;
    const prevOverflow = body.style.overflow;
    body.style.overflow = 'hidden';

    // everything behind the sheet becomes inert (not focusable, hidden from screen readers)
    const hushed: Element[] = [];
    for (const el of Array.from(body.children)) {
      if (el === hostRef.current || el.hasAttribute('inert')) continue;
      el.setAttribute('inert', '');
      hushed.push(el);
    }

    const focusTimer = requestAnimationFrame(() => {
      const target = initialFocusRef?.current ?? panelRef.current;
      target?.focus({ preventScroll: true });
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', onKey, true);

    return () => {
      cancelAnimationFrame(focusTimer);
      document.removeEventListener('keydown', onKey, true);
      body.style.overflow = prevOverflow;
      hushed.forEach((el) => el.removeAttribute('inert'));
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, initialFocusRef]);

  if (!open) return null;

  const trapTab = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !panelRef.current) return;
    const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (items.length === 0) {
      e.preventDefault();
      panelRef.current.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === panelRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  // keep a focused field visible once the keyboard has finished sliding in
  const revealField = (e: ReactFocusEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (!/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    window.setTimeout(() => t.scrollIntoView?.({ block: 'nearest' }), 260);
  };

  return createPortal(
    <div ref={hostRef} className="fixed inset-0 z-50 md:flex md:items-center md:justify-center md:p-6">
      <div aria-hidden="true" onClick={onClose} className="absolute inset-0 animate-fade-in bg-ink/50" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        onKeyDown={trapTab}
        onFocus={revealField}
        style={{ bottom: 'var(--kb, 0px)', maxHeight: 'calc(var(--vvh, 100dvh) - 0.5rem)' }}
        className="absolute inset-x-0 flex animate-sheet-in flex-col overflow-hidden rounded-t-2xl border-t border-hairline-strong bg-paper pb-safe shadow-2xl outline-none md:static md:inset-auto md:w-full md:max-w-lg md:rounded-2xl md:border md:pb-0"
      >
        <div aria-hidden="true" className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-hairline-strong md:hidden" />
        <div className="flex shrink-0 items-start gap-2 px-4 pb-2 pt-2">
          <div className="min-w-0 flex-1 pt-1.5">
            <h2 id={titleId} className="font-display text-xl font-semibold leading-tight">
              {title}
            </h2>
            {description ? (
              <p id={descId} className="mt-1 text-sm text-sepia short:hidden">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="press -mr-1 flex size-12 shrink-0 items-center justify-center rounded-lg text-ink active:bg-linen"
          >
            <X aria-hidden="true" size={26} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-3">{children}</div>
        {footer ? <div className="shrink-0 border-t border-hairline bg-paper px-4 pb-4 pt-3">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
