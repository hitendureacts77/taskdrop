import type { MoneyLedgerRow, PayeeStatus, Payout, TaskHoldStatus } from '../data/api';

/**
 * Plain words for Plan B money (pay per task). No React Native imports, so this can be tested from Node.
 */

/**
 * Whether one job's money still goes through the old wallet. A task keeps the flow it was paid under
 * (migration 195): with a Plan B hold the worker is paid to their bank or UPI; one paid with no hold (before
 * the switch) is still credited to the wallet. Not paid yet, or the hold not read: the flow in force now.
 * `hold` is null when the task has none and undefined when that is not known.
 */
export function jobOnWallet(
  flow: 'wallet' | 'plan_b' | null,
  hold: { status: TaskHoldStatus } | null | undefined,
  funded: boolean,
): boolean {
  if (hold && hold.status !== 'expired') return false;
  if (flow === 'wallet') return true;
  return funded && hold !== undefined;
}

/** What the worker is told about their earnings once the job is approved. */
export function earningsNote(wallet: boolean): string {
  return wallet ? 'Your earnings are on the way to your wallet.' : 'Your earnings go to your bank or UPI.';
}

/** "What happens next" for a worker whose job is not approved yet. */
export function afterWorkNote(wallet: boolean, reviewDays: number, clearingDays: number): string {
  const first = `The customer has ${reviewDays} days to approve. If they don’t, the payment is released to you automatically`;
  return wallet
    ? `${first}. Earnings clear after ${clearingDays} days, then withdraw to UPI or bank.`
    : `${first}, to your bank or UPI.`;
}

/** The line under "Earned so far". Anything still left in the old wallet is always named. */
export function earningsStatusLine(
  wallet: boolean,
  availableMinor: number,
  clearingMinor: number,
  money: (minor: number) => string,
): string {
  if (wallet) return `${money(availableMinor)} ready to withdraw · ${money(clearingMinor)} still on the way`;
  const line = 'Released to your bank or UPI when each task is approved';
  const left = availableMinor + clearingMinor;
  return left > 0 ? `${line} · ${money(left)} left in your old wallet` : line;
}

/** The line for one row of the money record. */
export function ledgerLabel(row: Pick<MoneyLedgerRow, 'kind' | 'task_title'>): string {
  const task = row.task_title?.trim() || 'your task';
  switch (row.kind) {
    case 'paid':
      return `Paid for ${task}`;
    case 'on_hold':
      return 'Held for you';
    case 'released':
      return 'Sent to your bank or UPI';
    case 'fine_paid':
      return 'For your time (cancelled after start)';
    case 'refunded':
      return 'Refunded to your card or UPI';
    case 'hold_cancelled':
      return 'Hold ended';
    default:
      return 'Money update';
  }
}

/**
 * Whose side of a task a ledger row is (poster sweep, 2 Dec 2026): the poster pays and is refunded; the worker has
 * money held for them, released, paid as a fine, or a hold that ended. One account can be both, so the Money
 * screen's "All" list shows the side the person is in now (Hire or Earn) instead of mixing the two.
 */
export function ledgerSide(kind: MoneyLedgerRow['kind']): 'poster' | 'worker' {
  return kind === 'paid' || kind === 'refunded' ? 'poster' : 'worker';
}

/** Whether a row adds to what the person has received (earning side) rather than what they paid. */
export function ledgerIncoming(kind: MoneyLedgerRow['kind']): boolean {
  return kind === 'released' || kind === 'fine_paid' || kind === 'refunded';
}

/**
 * One status line for a task's hold, or '' when nothing needs saying. A refund or a split is said from the reader's
 * side; `split` has the recorded amounts, as money words.
 */
export function holdLine(status: TaskHoldStatus, stuck: boolean, mine: 'poster' | 'worker', split?: { worker: string; back: string }): string {
  if (stuck) return 'Taking longer than usual. Our team is on it.';
  switch (status) {
    case 'awaiting_payment':
      return 'Waiting for payment';
    case 'held':
      return 'Paid and held by Razorpay';
    case 'release_asked':
      return mine === 'worker' ? 'Being sent to your bank or UPI' : 'Releasing to the worker';
    case 'released':
      return mine === 'worker' ? 'Sent to your bank or UPI' : "Sent to the worker's bank or UPI";
    case 'refund_asked':
      return mine === 'worker' ? 'The customer’s money is going back to them' : 'Refund on its way';
    case 'split_asked':
      if (mine === 'worker') return `${split?.worker ?? 'Your part'} is being sent to your bank or UPI`;
      return split ? `${split.back} is coming back to you · ${split.worker} to the worker` : 'Part of it is coming back to you, the rest goes to the worker';
    case 'split':
      if (mine === 'worker') return `${split?.worker ?? 'Your part'} was sent to your bank or UPI`;
      return split ? `${split.back} refunded to you · ${split.worker} to the worker` : 'Part was refunded to you, the rest went to the worker';
    case 'refunded':
      return mine === 'worker' ? 'The customer was refunded' : 'Refunded';
    case 'expired':
      // Also a hire the customer dropped or cancelled before paying, not only one that ran out of time.
      return 'This hire ended. Nothing was charged.';
    default:
      return '';
  }
}

/** The worker's "Get paid" card, by payee state. Null when they are set up (nothing to show). */
export function payeeCard(
  payee: { status: PayeeStatus; note: string | null } | null,
): { title: string; body: string; action: string | null } | null {
  if (!payee) {
    return {
      title: 'Get paid',
      body: 'Add your bank or UPI once. Customers can hire you after that.',
      action: 'Set up',
    };
  }
  switch (payee.status) {
    case 'active':
      return null;
    case 'pending':
      return { title: 'Being checked by Razorpay', body: 'This can take a little while. You can be hired once it is done.', action: null };
    case 'rejected':
      return {
        title: 'Razorpay could not accept your details',
        body: payee.note?.trim() || 'Check the details and try again.',
        action: 'Try again',
      };
    default:
      return {
        title: 'Payouts are paused for your account',
        body: payee.note?.trim() || 'Our team is looking at it.',
        action: null,
      };
  }
}

/** Said before a set-up worker changes their bank or UPI: what stays with the old details, and what waits. */
export const CHANGE_PAYEE_LINE =
  'Money for tasks already paid for still goes to your current details. Razorpay checks the new ones first, and customers can pay you for new tasks once that is done.';

/** The server's answer when the poster tries to pay before the worker has added a UPI or bank (migration 281). */
export function isWaitingForPayee(message: string): boolean {
  return /waiting for the worker/i.test(message);
}

/** A refusal when hiring or paying, in words for the poster. Other messages pass through unchanged. */
export function hireRefusal(message: string): string {
  if (isWaitingForPayee(message)) return 'Waiting for the worker to add their UPI or bank. You can pay as soon as they do.';
  // An older server still refuses the hire itself.
  return /not set up payments/i.test(message) ? 'They need to add their UPI or bank before you can pay.' : message;
}

/** True when the poster must wait: the hire is waiting for payment and the worker cannot be paid yet. */
export function waitingOnWorkerPayee(hold: { status: TaskHoldStatus; payee_ready?: boolean } | null | undefined): boolean {
  return !!hold && hold.status === 'awaiting_payment' && hold.payee_ready === false;
}

/** How a withdrawal reads on the Wallet: Waiting, Paid, Returned (the team gave it back) or Cancelled. */
export type WithdrawalTone = 'waiting' | 'paid' | 'returned' | 'cancelled';

/**
 * One withdrawal (a payout from the old wallet) in plain words for the worker: the status chip and the line
 * under it. Paid shows the day it was sent and the UPI or bank reference (UTR) the team typed; Returned shows
 * the team's reason. `day` formats a date; passed in so this stays testable from Node.
 */
export function withdrawalLine(
  p: Pick<Payout, 'status' | 'reference' | 'failure_note' | 'created_at' | 'updated_at' | 'sent_at'>,
  day: (iso: string) => string,
): { tone: WithdrawalTone; label: string; detail: string } {
  switch (p.status) {
    case 'paid': {
      const ref = p.reference?.trim();
      const on = `Sent ${day(p.sent_at ?? p.updated_at)}`;
      // The admin keeps the channel with the reference ("UPI · 6241…"); a bare reference gets the UTR label.
      if (!ref) return { tone: 'paid', label: 'Paid', detail: on };
      return { tone: 'paid', label: 'Paid', detail: `${on} · ${ref.includes('·') ? ref : `UTR ${ref}`}` };
    }
    case 'failed': {
      const why = p.failure_note?.trim();
      return { tone: 'returned', label: 'Returned', detail: why ? `Given back ${day(p.updated_at)} · ${why}` : `Given back ${day(p.updated_at)}` };
    }
    case 'cancelled':
      return { tone: 'cancelled', label: 'Cancelled', detail: `Cancelled ${day(p.updated_at)}` };
    default:
      return { tone: 'waiting', label: 'Waiting', detail: `Asked ${day(p.created_at)} · our team sends it soon` };
  }
}
