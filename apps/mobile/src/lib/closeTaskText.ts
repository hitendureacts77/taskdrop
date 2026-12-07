/**
 * What "Close task" says before the poster confirms (W2-3). Once the worker has started (TASK_STARTED or
 * OVERDUE, the same statuses cancel_task fines on the server), closing costs the poster a fine that goes to
 * the worker, so "everything comes back" would be wrong. A late worker gets no fine (owner, 6 Dec 2026).
 * Pure, tested in Node (closeTaskText.test.ts).
 */

// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { deleteTaskWords, type AlertWords, type DeleteTaskInput } from './consequences.ts';

const STARTED = ['TASK_STARTED', 'OVERDUE'];

/**
 * The same rule as private.worker_is_late (migration 335): work has started and free_cancel_at has passed. The server
 * sets that moment: the agreed date, or later when the customer made the delay. Then cancelling gives everything back.
 */
export function workerIsLate(task: { status: string; free_cancel_at?: string | null }, now = Date.now()): boolean {
  return STARTED.includes(task.status) && !!task.free_cancel_at && Date.parse(task.free_cancel_at) < now;
}

/** What cancelling costs the customer now, in paise: the fine once work has started, nothing when the worker is late. */
export function cancelFineNow(
  task: { status: string; locked_minor?: number | null; free_cancel_at?: string | null; funded_at?: string | null },
  pct: number,
  now = Date.now(),
): number {
  if (!task.funded_at || !STARTED.includes(task.status)) return 0;
  if (workerIsLate(task, now)) return 0;
  return Math.round((task.locked_minor ?? 0) * pct);
}

/** What the close row and the delete question need; the words of the question are lib/consequences deleteTaskWords. */
export type CloseTaskInput = DeleteTaskInput;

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

/** `sub`: the line under "Delete task" in a menu. `alert`: the question asked before it happens. */
export function closeTaskText(x: CloseTaskInput): { sub: string; alert: AlertWords } {
  return { sub: closeSub(x), alert: deleteTaskWords(x) };
}

function closeSub(x: CloseTaskInput): string {
  if (!x.funded) return 'Take it down; no more offers';
  if (STARTED.includes(x.status) && x.fineMinor > 0) return `The worker has started: a ${x.finePct}% fine (${x.money(x.fineMinor)}) goes to them`;
  return x.promotionRunning ? 'Everything you paid for the task comes back, fee included' : 'Everything you paid comes back, fee included';
}
