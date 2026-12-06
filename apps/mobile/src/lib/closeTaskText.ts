/**
 * What "Close task" says before the poster confirms (W2-3). Once the worker has started (TASK_STARTED or
 * OVERDUE, the same statuses cancel_task fines on the server), closing costs the poster a fine that goes to
 * the worker, so "everything comes back" would be wrong. A late worker gets no fine (owner, 6 Dec 2026).
 * Pure, tested in Node (closeTaskText.test.ts).
 */

const STARTED = ['TASK_STARTED', 'OVERDUE'];

/**
 * The same rule as private.worker_is_late (migration 335): work has started, the agreed date has passed, and the
 * customer had paid before it. Then cancelling gives the customer everything back.
 */
export function workerIsLate(x: { status: string; dueAt?: string | null; fundedAt?: string | null }, now = Date.now()): boolean {
  if (!STARTED.includes(x.status) || !x.dueAt) return false;
  const due = Date.parse(x.dueAt);
  return due < now && (!x.fundedAt || Date.parse(x.fundedAt) < due);
}

/** What cancelling costs the customer now, in paise: the fine once work has started, nothing when the worker is late. */
export function cancelFineNow(
  task: { status: string; locked_minor?: number | null; due_at?: string | null; funded_at?: string | null },
  pct: number,
  now = Date.now(),
): number {
  if (!task.funded_at || !STARTED.includes(task.status)) return 0;
  if (workerIsLate({ status: task.status, dueAt: task.due_at, fundedAt: task.funded_at }, now)) return 0;
  return Math.round((task.locked_minor ?? 0) * pct);
}

export type CloseTaskInput = {
  title: string;
  status: string;
  funded: boolean;
  /** What cancelling costs now, in paise (cancelFineNow); used only once work has started. */
  fineMinor: number;
  /** The fine as a whole percent, for the words ("5%"). */
  finePct: number;
  /** "₹47.50": how money is written on screen. */
  money: (minor: number) => string;
  /** Where a refund lands: the card or UPI paid with (Plan B, or a task paid that way) or the wallet. */
  refundTo: 'source' | 'wallet';
  /** A paid promotion is running on this post: closing stops it and its money is not refunded (owner, 3 Dec). */
  promotionRunning?: boolean;
};

/** The words added to the close dialog when a paid promotion is running on the post. */
export const PROMOTION_STOPS = 'Your promotion stops and its money isn’t refunded.';

/** The posts with a paid promotion running now (status 'active' means it was paid and switched on). */
export function runningPromotionTaskIds(rows: ReadonlyArray<{ task_id: string; status: string }>): Set<string> {
  return new Set(rows.filter((p) => p.status === 'active').map((p) => p.task_id));
}

/**
 * One honest sentence for the hire dialog and the pay screen (W3-6): what cancelling costs, in rupees, before
 * it can happen. The fine applies only once the worker has started (the server fines on TASK_STARTED and
 * OVERDUE); before that everything comes back. `fineMinor` is the fine on the offer price, in paise.
 */
export function hireFineNote(x: { fineMinor: number; finePct: number; money: (minor: number) => string }): string {
  if (x.fineMinor <= 0) return 'If the task is cancelled before the worker starts, all of it comes back.';
  return `If the task is cancelled before the worker starts, all of it comes back. Once they have started, cancelling costs a ${x.finePct}% fine (${x.money(x.fineMinor)} on this offer) that goes to the worker; the rest still comes back. If they are late, all of it comes back.`;
}

export function closeTaskText(x: CloseTaskInput): { sub: string; message: string } {
  const words = closeWords(x);
  if (!x.promotionRunning) return words;
  // Before "This can’t be undone." so the dialog still ends on it.
  const end = ' This can’t be undone.';
  const message = words.message.endsWith(end)
    ? `${words.message.slice(0, -end.length)} ${PROMOTION_STOPS}${end}`
    : `${words.message} ${PROMOTION_STOPS}`;
  return { sub: words.sub, message };
}

function closeWords(x: CloseTaskInput): { sub: string; message: string } {
  const dest = x.refundTo === 'source' ? 'the card or UPI you paid with' : 'your wallet';
  if (!x.funded) {
    return {
      sub: 'Take it down; no more offers',
      message: `“${x.title}” will be taken down and workers can no longer send offers for it. This can’t be undone.`,
    };
  }
  if (STARTED.includes(x.status) && x.fineMinor > 0) {
    const fine = x.money(x.fineMinor);
    return {
      sub: `The worker has started: a ${x.finePct}% fine (${fine}) goes to them`,
      message: `“${x.title}” will be cancelled and the worker taken off it. The worker has already started, so ${fine} (${x.finePct}% of the price) goes to them as a cancellation fine; the rest of what you paid, service fee included, goes back to ${dest}. This can’t be undone.`,
    };
  }
  return {
    sub: x.promotionRunning ? 'Everything you paid for the task comes back, fee included' : 'Everything you paid comes back, fee included',
    message: `“${x.title}” will be cancelled and the worker taken off it. Everything you paid, service fee included, goes back to ${dest}. This can’t be undone.`,
  };
}
