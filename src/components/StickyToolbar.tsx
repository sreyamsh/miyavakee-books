// The compact sticky block under the app name (search field, filters). Views render
// <StickyToolbar> and the App portals it into the sticky header, so the app name, the haul counter
// and the search field stay ONE block of <= ~96px. Rendered on its own (tests, storybook) it is
// simply a sticky bar at the top of the page.

import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** undefined = no App around (render inline); null = App header not mounted yet; element = portal target. */
export const HeaderSlotContext = createContext<HTMLElement | null | undefined>(undefined);
/** false while a kept-alive view is hidden behind another tab. */
export const TabActiveContext = createContext(true);

export function useTabActive(): boolean {
  return useContext(TabActiveContext);
}

export interface StickyToolbarProps {
  children: ReactNode;
  className?: string;
}

export function StickyToolbar({ children, className = '' }: StickyToolbarProps) {
  const slot = useContext(HeaderSlotContext);
  const active = useContext(TabActiveContext);
  if (!active) return null;
  if (slot === undefined) {
    return <div className={`sticky top-0 z-20 bg-paper pb-2 pt-1 ${className}`}>{children}</div>;
  }
  if (slot === null) return null;
  return createPortal(<div className={`pb-2 ${className}`}>{children}</div>, slot);
}
