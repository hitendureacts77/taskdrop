/**
 * "Forgot password?" on the sign-in page: the person proves who they are with WhatsApp or Google, then picks a new
 * password (components/NewPasswordPrompt). This remembers, for one sign-in, that they came for that.
 *
 * Kept in memory, and in the tab's own storage because Google reloads the website on the way back. It holds only a
 * time. It decides nothing: the server allows a new password without the old one only within 15 minutes of a sign-in
 * that was not a password (functions/password-auth).
 */
const KEY = 'td:forgot-password';

/** A little under the server's 15 minutes, so the question never opens too late to be answered. */
export const FORGOT_WINDOW_MS = 13 * 60_000;

let markedAt = 0;
let next: (() => void) | null = null;

export const forgotPassword = {
  mark(now = Date.now()): void {
    markedAt = now;
    try {
      globalThis.sessionStorage.setItem(KEY, String(now));
    } catch {
      /* phones, or storage blocked: the copy in memory is enough unless the page reloads */
    }
  },
  pending(now = Date.now()): boolean {
    let at = markedAt;
    try {
      at = at || Number(globalThis.sessionStorage.getItem(KEY)) || 0;
    } catch {
      /* as above */
    }
    return at > 0 && now >= at && now - at < FORGOT_WINDOW_MS;
  },
  /** What a guest was doing when they signed in: it carries on once the new password is saved or skipped. */
  then(run: () => void): void {
    next = run;
  },
  /** The new password is saved or skipped. */
  finish(): void {
    const run = next;
    this.clear();
    run?.();
  },
  clear(): void {
    markedAt = 0;
    next = null;
    try {
      globalThis.sessionStorage.removeItem(KEY);
    } catch {
      /* as above */
    }
  },
};
