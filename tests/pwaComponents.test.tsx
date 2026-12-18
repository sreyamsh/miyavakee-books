import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstallPrompt } from '../src/components/InstallPrompt';
import OfflineBadge from '../src/components/OfflineBadge';
import UpdateToast from '../src/components/UpdateToast';
import { dismissNeedRefresh, dismissOfflineReady, registerPwa } from '../src/lib/pwa';
import { KEEP_AWAKE_KEY, setKeepAwake } from '../src/lib/wakeLock';
import { KeepAwakeRow } from '../src/views/backup/KeepAwakeRow';

// The registration callbacks of vite-plugin-pwa are captured so a test can play 'offline ready'
// and 'new version waiting' without a real service worker.
const updater = vi.fn(async () => undefined);
let callbacks: { onNeedRefresh?: () => void; onOfflineReady?: () => void } = {};
vi.mock('virtual:pwa-register', () => ({
  registerSW: (opts: typeof callbacks) => {
    callbacks = opts;
    return updater;
  },
}));

const original = {
  userAgent: navigator.userAgent,
  matchMedia: window.matchMedia,
};

function setUserAgent(ua: string) {
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });
}

afterEach(() => {
  cleanup();
  Object.defineProperty(navigator, 'userAgent', { value: original.userAgent, configurable: true });
  window.matchMedia = original.matchMedia;
  delete (navigator as { standalone?: boolean }).standalone;
  updater.mockClear();
  act(() => {
    dismissNeedRefresh();
    dismissOfflineReady();
  });
});

describe('OfflineBadge', () => {
  it('says nothing while online and not yet cached', () => {
    render(<OfflineBadge />);
    expect(screen.queryByTestId('offline-badge')).toBeNull();
  });

  it('reassures, without alarm, when the connection drops, and goes away when it returns', () => {
    render(<OfflineBadge />);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    const badge = screen.getByTestId('offline-badge');
    expect(badge).toHaveTextContent('Offline - all lists on this phone');
    expect(badge).toHaveAttribute('role', 'status');
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByTestId('offline-badge')).toBeNull();
  });

  it("shows a quiet 'Ready offline' once the service worker has cached everything", async () => {
    Object.defineProperty(navigator, 'serviceWorker', { value: { ready: new Promise(() => undefined) }, configurable: true });
    render(<OfflineBadge />);
    await act(async () => {
      await registerPwa();
    });
    act(() => callbacks.onOfflineReady?.());
    expect(screen.getByTestId('offline-badge')).toHaveTextContent('Ready offline');
  });
});

describe('UpdateToast', () => {
  it('stays hidden until a new version is waiting, then offers Refresh and applies it only on tap', async () => {
    Object.defineProperty(navigator, 'serviceWorker', { value: { ready: new Promise(() => undefined) }, configurable: true });
    render(<UpdateToast />);
    expect(screen.queryByText('New version ready')).toBeNull();

    await act(async () => {
      await registerPwa();
    });
    act(() => callbacks.onNeedRefresh?.());
    expect(screen.getByText('New version ready')).toBeInTheDocument();
    expect(updater).not.toHaveBeenCalled(); // nothing reloads by itself

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(updater).toHaveBeenCalledWith(true);
  });

  it('can be dismissed for now', async () => {
    Object.defineProperty(navigator, 'serviceWorker', { value: { ready: new Promise(() => undefined) }, configurable: true });
    render(<UpdateToast />);
    await act(async () => {
      await registerPwa();
    });
    act(() => callbacks.onNeedRefresh?.());
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss new version notice' }));
    expect(screen.queryByText('New version ready')).toBeNull();
  });
});

describe('InstallPrompt', () => {
  it('offers a real Install app button once the browser has offered the install prompt', async () => {
    render(<InstallPrompt />);
    expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull();

    const prompt = vi.fn(async () => undefined);
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    });
    act(() => {
      window.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true); // the browser's own mini-bar is held back for our button

    fireEvent.click(await screen.findByRole('button', { name: 'Install app' }));
    await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Installed\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull(); // the event works once
  });

  it('shows the Share, Add to Home Screen steps on an iPhone', () => {
    setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1');
    render(<InstallPrompt />);
    const steps = screen.getByRole('list', { name: 'How to add Book Fair to your home screen' });
    expect(steps).toHaveTextContent('Share');
    expect(steps).toHaveTextContent('Add to Home Screen');
    expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull();
  });

  it('gives a menu hint in other browsers', () => {
    render(<InstallPrompt />);
    expect(screen.getByText(/browser menu/)).toBeInTheDocument();
  });

  it('is hidden when the app already runs from the home screen', () => {
    window.matchMedia = ((q: string) => ({ matches: q.includes('standalone'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
    const { container } = render(<InstallPrompt />);
    expect(container).toBeEmptyDOMElement();
  });

  it('is hidden in iOS home-screen mode (navigator.standalone)', () => {
    setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15');
    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
    const { container } = render(<InstallPrompt />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Keep screen on', () => {
  interface FakeLock {
    release: ReturnType<typeof vi.fn>;
    fireRelease: () => void;
    addEventListener: (type: string, l: () => void) => void;
  }
  let locks: FakeLock[];
  let request: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    locks = [];
    request = vi.fn(async () => {
      let onRelease: (() => void) | undefined;
      const lock: FakeLock = {
        release: vi.fn(async () => undefined),
        fireRelease: () => onRelease?.(),
        addEventListener: (_t, l) => {
          onRelease = l;
        },
      };
      locks.push(lock);
      return lock;
    });
    localStorage.clear();
  });

  afterEach(async () => {
    await setKeepAwake(false);
    delete (navigator as { wakeLock?: unknown }).wakeLock;
    localStorage.clear();
  });

  it('is hidden where the browser has no Screen Wake Lock API', () => {
    const { container } = render(<KeepAwakeRow />);
    expect(container).toBeEmptyDOMElement();
  });

  it('is off by default, turns on with one tap, and is remembered', async () => {
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    render(<KeepAwakeRow />);
    const toggle = screen.getByRole('switch', { name: /Keep screen on at the fair/ });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(request).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(toggle);
    });
    expect(request).toHaveBeenCalledWith('screen');
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(localStorage.getItem(KEEP_AWAKE_KEY)).toBe('1');
    expect(screen.getByText(/will not dim/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(toggle);
    });
    expect(locks[0].release).toHaveBeenCalled();
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(localStorage.getItem(KEEP_AWAKE_KEY)).toBeNull();
  });

  it('takes the lock again when the page comes back to the front (the browser drops it when hidden)', async () => {
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    render(<KeepAwakeRow />);
    await act(async () => {
      fireEvent.click(screen.getByRole('switch'));
    });
    expect(request).toHaveBeenCalledTimes(1);

    // the page is hidden: the browser releases the lock on its own
    act(() => locks[0].fireRelease());
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/will not dim/)).toBeInTheDocument();
  });

  it('explains calmly when the phone refuses (battery saver)', async () => {
    request.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'));
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    render(<KeepAwakeRow />);
    await act(async () => {
      fireEvent.click(screen.getByRole('switch'));
    });
    expect(await screen.findByText(/Battery saver can block this/)).toBeInTheDocument();
  });
});
