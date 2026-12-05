/**
 * The website's service worker and install prompt (full app review D15) are web only: see serviceWorker.web.ts.
 * The phone apps have nothing to register.
 */
export function useInstallPrompt(): { canInstall: boolean; install: () => Promise<void> } {
  return { canInstall: false, install: async () => {} };
}
