import type { ScreenName } from '../providers/navTypes';

/**
 * Where the app opens: the tabs when someone is signed in, otherwise the
 * splash (or worker setup, for a sign-in that is not finished). Decided once
 * at start-up and used once, by the tabs layout, so a later trip back to the
 * tabs is never redirected again.
 */
let target: ScreenName | null | undefined;

export function decideStart(next: ScreenName | null): void {
  if (target === undefined) target = next;
}

/** The account whose first-time setup still has to open, set when it is sent there. */
let setupFor: string | null = null;

/**
 * A new account is on its way to setup. On a phone the birth-date page (AgeGate) takes the whole stack away, the
 * setup page with it, and the stack that comes back starts at the tabs: without this the person landed on Home and
 * never saw setup (found 20 Dec 2026 with a real Google sign-up).
 */
export function expectSetup(userId: string): void {
  setupFor = userId;
}

/** Setup is finished: a later start never goes back to it. */
export function setupDone(): void {
  setupFor = null;
}

/** Where the tabs open first. `userId` is who is signed in now: setup is only ever opened for the account it is for. */
export function takeStart(userId: string | null): ScreenName | null {
  const t = target ?? (userId !== null && userId === setupFor ? 'setup' : null);
  target = null;
  setupFor = null;
  return t;
}
