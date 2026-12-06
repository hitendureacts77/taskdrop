/**
 * Small, pure rules for the money steps (full app review A6-A10, 30 Nov 2026), kept here so they
 * can be tested without a screen. The server still decides every payment; these only stop the
 * screens from saying something untrue or offering a tap that should not be there.
 */

/** How long the payment screen keeps asking whether the money arrived before it says so. */
export const PAY_WAIT_MS = 120_000;

export type PayButtonMode = 'starting' | 'waiting' | 'stale' | 'ready';

/**
 * A7: what the Plan B pay button is doing.
 * - starting: asking the server for the checkout.
 * - waiting: the payment page is open; we are checking for the money. Pay must not be tappable,
 *   or a second tap could start a second try while the first is still landing.
 * - stale: we stopped checking after PAY_WAIT_MS. The screen says so instead of going quiet.
 * - ready: nothing started yet.
 */
export function payButtonMode(s: { busy: boolean; waiting: boolean; stale: boolean }): PayButtonMode {
  if (s.busy) return 'starting';
  if (s.waiting) return 'waiting';
  if (s.stale) return 'stale';
  return 'ready';
}

/** Only a fresh screen may start a payment from the big button. */
export function canTapPay(mode: PayButtonMode): boolean {
  return mode === 'ready';
}

/**
 * 332: "Pick someone else" is there for any unpaid hire, but not while a payment is open or being confirmed.
 * `unpaid` is the server's answer (the hold waits for payment), so a screen that has not heard yet shows nothing.
 */
export function canDropHire(s: { unpaid: boolean; mode: PayButtonMode; sheetOpen: boolean }): boolean {
  return s.unpaid && s.mode === 'ready' && !s.sheetOpen;
}

/** True once the payment screen has waited long enough to tell the person. */
export function payWaitExpired(startedAt: number, now: number): boolean {
  return now - startedAt > PAY_WAIT_MS;
}

/**
 * A10: the release button is live only when the amount held is known from the server.
 * A dash on the screen must never sit next to a live "release payment" button.
 */
export function releaseReady(s: { loading: boolean; failed: boolean; heldMinor: number | null | undefined }): boolean {
  if (s.loading || s.failed) return false;
  return typeof s.heldMinor === 'number' && Number.isFinite(s.heldMinor) && s.heldMinor > 0;
}

export type ListView = 'loading' | 'failed' | 'empty' | 'list';

/**
 * A8, A9: a list that failed to load is not an empty list. `rows` is null until the first answer.
 * When an earlier load worked, keep showing those rows rather than replacing them with an error.
 */
export function listView<T>(rows: readonly T[] | null, failed: boolean): ListView {
  if (rows && rows.length > 0) return 'list';
  if (failed) return 'failed';
  if (rows === null) return 'loading';
  return 'empty';
}

/**
 * After a payment: the task as it is now, with My Tasks under it. Pushing the task on top of the pay screen left
 * the pay screen and the still-open task page below, and Back landed on them (recordings, 4 Dec 2026).
 */
export function openPaidTask(
  nav: { reset: (screen: 'myTasks') => void; go: (screen: 'taskManage', params: { taskId: string }) => void },
  taskId: string,
): void {
  nav.reset('myTasks');
  nav.go('taskManage', { taskId });
}

/**
 * A6: the toast after choosing an offer. Under Plan B nobody is hired until the money is held,
 * so the toast must not say "is hired" before the payment succeeds.
 */
export function offerChosenToast(name: string, planB: boolean): string {
  return planB ? 'Offer chosen. Pay to start the work.' : `${name} is hired · paid from your wallet`;
}

export type PayOutcome = 'held' | 'ended' | 'refunding' | 'checking' | 'open';

/**
 * Poster sweep (2 Dec 2026): what a hold's status means for the Pay screen. It used to understand only
 * "held", so a hire that ended on another device kept a live Pay button, and a payment that landed on an ended
 * hire (sent straight back) or with the wrong amount (kept for staff) left "Waiting…" running for two minutes.
 * - held: paid; go to the task.
 * - ended: the hire ended unpaid (dropped or expired), or there is no hold: nothing to pay, nothing charged.
 * - refunding: money arrived after the hire ended; it is going back.
 * - checking: the amount did not match; staff are checking it. Never invite a second payment.
 * - open: still waiting for the payment.
 */
export function payOutcome(status: string | null | undefined): PayOutcome {
  switch (status) {
    case 'held':
    case 'release_asked':
    case 'released':
      return 'held';
    case 'expired':
    case null:
    case undefined:
      return 'ended';
    case 'refund':
    case 'refund_asked':
    case 'refunded':
    case 'split_asked':
    case 'split':
      return 'refunding';
    case 'amount_mismatch':
      return 'checking';
    default:
      return 'open';
  }
}
