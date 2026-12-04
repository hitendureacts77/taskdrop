/**
 * What the worker's money card on a job says (owner video notes, 4 Dec 2026, V09).
 *
 *   * Until the job is completed (approved, or approved by itself after the review window) it shows only
 *     "You earn ₹X" and where the money is. The TaskDrop fee line comes back once it is completed: the fee is in
 *     the terms, and the worker saw "You get ₹X after the N% fee" before sending the offer.
 *   * Where the money is has ONE answer. The card said "The customer has not paid yet" and, under it, "Paid and
 *     held by Razorpay" at once: the first read tasks.funded_at, the second the Plan B hold, which knows the
 *     payment first. A paid hold counts as paid, and when a hold exists its own line (HoldLine) is the only one.
 *
 * No React Native imports, so it is tested from Node.
 */
import type { TaskHoldStatus } from '../data/api';

/** Statuses after the customer's payment came in (or the money already moved on from there). */
const PAID_HOLD: ReadonlySet<TaskHoldStatus> = new Set(['held', 'release_asked', 'released', 'refund_asked', 'refunded', 'split_asked', 'split']);

/** Whether the customer has paid for the job: the task says so, or its Plan B hold does. */
export function jobPaid(funded: boolean, hold: { status: TaskHoldStatus } | null | undefined): boolean {
  return funded || Boolean(hold && PAID_HOLD.has(hold.status));
}

/** The fee breakdown (offer, TaskDrop fee, you earn) shows only on a completed job. */
export function showWorkerFee(status: string | null | undefined): boolean {
  return status === 'COMPLETED' || status === 'AUTO_COMPLETED';
}

/**
 * The money card's own status line for a job still under way: 'held', 'unpaid', or null when the Plan B hold
 * line says it instead (or the hold is still being read), so the two can never disagree.
 */
export function workerHeldNote(paid: boolean, hold: { status: TaskHoldStatus } | null | undefined): 'held' | 'unpaid' | null {
  if (hold === undefined) return paid ? 'held' : null;
  if (hold !== null) return null;
  return paid ? 'held' : 'unpaid';
}
