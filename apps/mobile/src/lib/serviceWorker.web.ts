import { useEffect, useState } from 'react';
import { browserInfo, isAndroidWeb } from './appDownload';
import { showInstallOffer } from './installOffer';

/**
 * The website's service worker and install prompt (full app review D15). Imported once by App.tsx, so both start
 * before the first screen draws.
 *
 * The worker (/sw.js, written by apps/mobile/scripts/service-worker.mjs at build time) only shows the offline page
 * when a page cannot load, and keeps this build's own fingerprinted files. Pages and API data always come from the
 * network, and every deploy replaces the worker and empties its cache, so an open tab is never held on an old build.
 * Not in development: the dev server has no sw.js.
 */
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

let deferred: InstallEvent | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((fn) => fn());

function standalone(): boolean {
  try {
    return window.matchMedia?.('(display-mode: standalone)').matches === true;
  } catch {
    return false;
  }
}

if (typeof window !== 'undefined') {
  // The browser's own offer to install the site. Kept (and its mini bar held back) so the app's card can ask.
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallEvent;
    changed();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    changed();
  });
  if (!__DEV__ && 'serviceWorker' in navigator && window.isSecureContext) {
    const register = () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
        // No worker means no offline page; the site itself works as before.
      });
    };
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
  }
}

/** Whether to show "Install TaskDrop" here, and the tap that opens the browser's install dialog. */
export function useInstallPrompt(): { canInstall: boolean; install: () => Promise<void> } {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((n) => n + 1);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);
  const canInstall = showInstallOffer({ promptReady: deferred !== null, androidWeb: isAndroidWeb(browserInfo().ua), standalone: standalone() });
  const install = async () => {
    const e = deferred;
    if (!e) return;
    // The browser lets a saved offer be used once.
    deferred = null;
    try {
      await e.prompt();
      await e.userChoice;
    } catch {
      // Closed or refused by the browser: nothing to undo.
    } finally {
      changed();
    }
  };
  return { canInstall, install };
}
