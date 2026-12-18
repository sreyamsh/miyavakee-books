// A screen that fails to load or render must say so. Without a boundary React unmounts the whole
// tree and the phone shows a blank page (a lazy chunk that cannot be fetched, a render error).
// The lists live in IndexedDB, so a reload is always safe.

import { RotateCw, TriangleAlert } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from './Button';

interface Props {
  /** what failed, e.g. 'Wishlist' */
  label: string;
  children: ReactNode;
}

interface State {
  failed: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`${this.props.label} failed:`, error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="mt-4 rounded-xl border-2 border-crimson bg-crimson-tint px-4 py-4">
        <p className="flex items-center gap-2 font-display text-lg font-semibold text-crimson">
          <TriangleAlert aria-hidden="true" size={22} className="shrink-0" />
          {this.props.label} did not load
        </p>
        <p className="mt-1 text-base leading-snug text-ink/80">
          This can happen on a weak signal. Your bag and lists are saved on this phone. Reload to try again.
        </p>
        <div className="mt-3">
          <Button size="lg" icon={<RotateCw size={22} />} onClick={() => window.location.reload()}>
            Reload
          </Button>
        </div>
      </div>
    );
  }
}
