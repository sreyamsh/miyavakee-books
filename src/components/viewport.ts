// Keeps CSS variables in step with the visual viewport so the on-screen keyboard never hides
// the active input, a sheet's primary action, or a toast:
//   --vvh            visible height in px (shrinks while the keyboard is open)
//   --kb             keyboard height in px (0 when closed)
//   html[data-keyboard='open'|'closed']
// Call useVisualViewportSync() once, near the app root.

import { useEffect } from 'react';

/** A keyboard is assumed open when more than this many px of the layout viewport are covered. */
const KEYBOARD_MIN_PX = 120;

export function useVisualViewportSync(): void {
  useEffect(() => {
    const root = document.documentElement;
    const vv = window.visualViewport;
    let raf = 0;
    let baseline = window.innerHeight;
    let lastWidth = window.innerWidth;
    let last = '';

    const apply = () => {
      raf = 0;
      // a rotation changes the baseline; a shrinking innerHeight alone is treated as a keyboard
      if (window.innerWidth !== lastWidth) {
        lastWidth = window.innerWidth;
        baseline = window.innerHeight;
      }
      baseline = Math.max(baseline, window.innerHeight);
      const height = vv ? vv.height : window.innerHeight;
      const top = vv ? vv.offsetTop : 0;
      const covered = Math.max(0, baseline - height - top);
      const open = covered > KEYBOARD_MIN_PX;
      // the layout viewport itself may have shrunk (resizes-content): fixed elements already follow it
      const kb = open ? Math.max(0, window.innerHeight - height - top) : 0;
      const key = `${Math.round(height)}|${Math.round(kb)}|${open}`;
      if (key === last) return;
      last = key;
      root.style.setProperty('--vvh', `${Math.round(height)}px`);
      root.style.setProperty('--kb', `${Math.round(kb)}px`);
      root.dataset.keyboard = open ? 'open' : 'closed';
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(apply);
    };

    apply();
    vv?.addEventListener('resize', schedule);
    vv?.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', schedule);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      vv?.removeEventListener('resize', schedule);
      vv?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('orientationchange', schedule);
    };
  }, []);
}

/** Short haptic tick where supported (feature-detected; never required). */
export function haptic(ms = 15): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(ms);
  } catch {
    /* vibration is a nicety, never an error */
  }
}
