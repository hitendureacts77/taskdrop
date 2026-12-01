/**
 * The web's "get the Android app" prompts (design D17): the little event that
 * tells the one-time sheet a visitor has just done something worth interrupting
 * after (their first offer sent). Harmless on
 * phones: nothing listens there.
 */

const listeners = new Set<() => void>();

/** Call when the visitor's first offer has been sent. */
export function noteFirstAction(): void {
  for (const l of [...listeners]) l();
}

export function subscribeFirstAction(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

// Every offer sent, from any screen: the "add where to send your money" sheet listens (review B2).
type OfferListener = (workerId: string, missedAutoHire: boolean) => void;
const offerListeners = new Set<OfferListener>();

/** `missedAutoHire`: the server could have hired on this offer at once, and did not. */
export function noteOfferSent(workerId: string, missedAutoHire = false): void {
  for (const l of [...offerListeners]) l(workerId, missedAutoHire);
}

export function subscribeOfferSent(fn: OfferListener): () => void {
  offerListeners.add(fn);
  return () => {
    offerListeners.delete(fn);
  };
}

// So a second sheet never opens on top of the web's "get the app" sheet.
let appSheetUp = false;
let afterSheet: (() => void) | null = null;

export function setAppSheetUp(up: boolean): void {
  appSheetUp = up;
  if (up || !afterSheet) return;
  const next = afterSheet;
  afterSheet = null;
  next();
}

/** Runs `fn` now, or once the "get the app" sheet is closed. Returns a cancel. */
export function afterAppSheet(fn: () => void): () => void {
  if (!appSheetUp) {
    fn();
    return () => {};
  }
  afterSheet = fn;
  return () => {
    if (afterSheet === fn) afterSheet = null;
  };
}

/** Web only: a full page load, so /get opens before any sign-in; also starts the APK download. */
export function goTo(url: string): void {
  if (typeof window !== 'undefined') window.location.assign(url);
}
