import type { MoneyLedgerRow, PayeeStatus, TaskHoldStatus } from '../data/api';

/**
 * Plain words for the money of a task (pay per task). No React Native imports, so this can be tested from Node.
 */

/** "What happens next" for a worker whose job is not approved yet. */
export function afterWorkNote(reviewDays: number): string {
  return `The customer has ${reviewDays} days to approve. If they don’t, the payment is approved for you automatically. TaskDrop then sends your share to your UPI or bank, usually within one working day.`;
}

/** The line under "Earned so far". */
export const EARNED_LINE = 'TaskDrop sends your share to your UPI or bank when each task is approved';

/** The status of one payout TaskDrop sends to the worker, in plain words. Empty for a cancelled one. */
export function payoutStatusLine(p: { status: string; utr?: string | null }): string {
  switch (p.status) {
    case 'due':
    case 'sending':
      return 'On its way';
    case 'sent':
      return p.utr ? `Sent · UTR ${p.utr}` : 'Sent';
    case 'failed':
      return 'Delayed, our team is on it';
    default:
      return '';
  }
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
      return 'Approved, TaskDrop sends your share';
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
      return 'Paid and held by TaskDrop';
    case 'release_asked':
      return mine === 'worker' ? 'Approved. TaskDrop is sending your share to your UPI or bank' : 'Approved. TaskDrop is sending the worker’s share';
    case 'released':
      return mine === 'worker' ? 'Approved. TaskDrop sends your share, usually within one working day' : 'Approved. TaskDrop sends the worker’s share';
    case 'refund_asked':
      return mine === 'worker' ? 'The customer’s money is going back to them' : 'Refund on its way';
    case 'split_asked':
      if (mine === 'worker') return `${split?.worker ?? 'Your part'} is being sent to your UPI or bank by TaskDrop`;
      return split ? `${split.back} is coming back to you · ${split.worker} to the worker` : 'Part of it is coming back to you, the rest goes to the worker';
    case 'split':
      if (mine === 'worker') return `${split?.worker ?? 'Your part'} was approved. TaskDrop sends it to your UPI or bank`;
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
      body: 'Add your UPI or bank once. TaskDrop keeps it privately to send you your share. A customer can hire you now, but can pay only once this is added.',
      action: 'Set up',
    };
  }
  switch (payee.status) {
    case 'active':
      return null;
    case 'pending':
      return { title: 'Being checked', body: 'This can take a little while. You can be hired once it is done.', action: null };
    case 'rejected':
      return {
        title: 'We could not accept your details',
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

/** Said before a set-up worker changes their bank or UPI: what the server asks first, and where unsent money goes. */
export const CHANGE_PAYEE_LINE =
  'Sign out and sign in again first, then change them within 15 minutes. This keeps your money safe. Money we have not sent yet goes to the new details.';

/** The server's answer when the poster tries to pay before the worker has added a UPI or bank (migration 281). */
export function isWaitingForPayee(message: string): boolean {
  return /waiting for the worker/i.test(message);
}

/**
 * M1 (launch day): the server's money_paused switch is on, so no payment can start and no payout details can be
 * saved. Only `paused === true` counts: no answer (null) keeps today's screens.
 */
export function paymentsOff(mode: { paused?: boolean } | null | undefined): boolean {
  return mode?.paused === true;
}

/** The money function's words when money is paused (supabase/functions/_shared/money/types.ts). */
export const PAYMENTS_OFF_REFUSAL = 'Payments are switched off on TaskDrop right now. Nothing was charged or saved.';

/** The card shown instead of Pay (or the payout form) while payments are off. Each fact once, no other way to pay. */
export function paymentsOffCard(kind: 'hire' | 'invites' | 'payee'): { title: string; body: string } {
  const title = 'Payments aren’t open yet';
  switch (kind) {
    case 'hire':
      return { title, body: 'Paying in the app is switched off for now, so this task can’t start yet. Nothing was charged. Your hire is kept for 3 days.' };
    case 'invites':
      return { title, body: 'Paying in the app is switched off for now, so these invites can’t be sent yet. Nothing was charged.' };
    case 'payee':
      return { title, body: 'Paying in the app is switched off for now, so there is nothing to set up yet. You can add your UPI or bank when payments open.' };
  }
}

/** True for the server's "money is paused" answers: the money function's code or words, or the older database words. */
export function isPaymentsOff(message: string): boolean {
  return /payments are paused|payments are switched off|MONEY_PAUSED/i.test(message);
}

/** A refusal when hiring or paying, in words for the poster. Other messages pass through unchanged. */
export function hireRefusal(message: string): string {
  // The database's older words promise "a few minutes"; while payments are off that is not true.
  if (isPaymentsOff(message)) return PAYMENTS_OFF_REFUSAL;
  if (isWaitingForPayee(message)) return 'Waiting for the worker to add their UPI or bank. You can pay as soon as they do.';
  // An older server still refuses the hire itself.
  return /not set up payments/i.test(message) ? 'They need to add their UPI or bank before you can pay.' : message;
}

/** True when the poster must wait: the hire is waiting for payment and the worker cannot be paid yet. */
export function waitingOnWorkerPayee(hold: { status: TaskHoldStatus; payee_ready?: boolean } | null | undefined): boolean {
  return !!hold && hold.status === 'awaiting_payment' && hold.payee_ready === false;
}
