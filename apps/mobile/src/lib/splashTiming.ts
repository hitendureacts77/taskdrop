/** How long the splash shows. The phone app keeps its drop and rings, shortened; the website shows it briefly. */
export const SPLASH_MS_APP = 1600;
export const SPLASH_MS_WEB = 1000;
/** The animation was drawn for this long; everything on its clock is scaled to the real length. */
export const SPLASH_DRAWN_MS = 2600;

export const SPLASH_SEEN_KEY = 'taskdrop.splashSeen';

/** The splash length for a platform. */
export function splashMs(os: string): number {
  return os === 'web' ? SPLASH_MS_WEB : SPLASH_MS_APP;
}

/** Time scale for the animation (1 = as drawn). */
export function splashScale(os: string): number {
  return splashMs(os) / SPLASH_DRAWN_MS;
}

/** The website shows the splash on the first visit of a session only; the phone app always does. */
export function skipSplash(os: string, seenThisSession: boolean): boolean {
  return os === 'web' && seenThisSession;
}

/**
 * When to leave: once the splash has run its length and the app is ready; or at once when the app is ready and the
 * website has shown it already. A slow start never holds the page more than `capMs` past the splash.
 */
export function leaveDelay(os: string, elapsedMs: number, ready: boolean, capMs = 1500): number | null {
  const need = splashMs(os);
  if (elapsedMs >= need + capMs) return 0;
  if (!ready) return null;
  return Math.max(0, need - elapsedMs);
}
