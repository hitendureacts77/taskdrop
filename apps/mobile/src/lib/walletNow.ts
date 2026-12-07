import type { MoneyHeldTask, MoneyLedger } from '../data/api';

/**
 * What the Wallet card shows now (owner video notes, 1 Dec, rows H and I), from `my_money_ledger`.
 * Hire: only what TaskDrop holds for the poster now, and for how many tasks. Earn: what TaskDrop holds for the
 * worker, and what is on its way to their bank (approved and asked of Razorpay, or released by it in the last
 * few days). Lifetime totals stay in the record, not on the card. Pure, tested in Node (walletNow.test.ts).
 *
 * A server without migration 295 has no held list and no "on its way" figure: the worker's held figure then falls
 * back to the old one (which also counts approved money still being sent), and `fresh` is false.
 */
export type WalletNow = {
  /** Poster: what TaskDrop holds for their tasks now. */
  posterHeld: number;
  /** Poster: how many tasks that is (null when the server cannot say). */
  posterHeldCount: number | null;
  /** Poster: the held tasks (null when the server cannot list them). */
  heldTasks: MoneyHeldTask[] | null;
  /** Worker: what TaskDrop holds for them in ongoing tasks. */
  workerHeld: number;
  workerHeldCount: number | null;
  /** Worker: on its way to their bank (0 when the server cannot say). */
  onWay: number;
  onWayCount: number | null;
  /** Whether the server sent the 295 figures. */
  fresh: boolean;
};

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function walletNow(d: MoneyLedger | null): WalletNow {
  const fresh = !!d && num(d.on_way_minor) !== null && num(d.held_for_me_now_minor) !== null;
  const heldTasks = d && Array.isArray(d.held_tasks) ? d.held_tasks : null;
  return {
    posterHeld: num(d?.my_money_held_minor) ?? 0,
    posterHeldCount: num(d?.held_count) ?? (heldTasks ? heldTasks.length : null),
    heldTasks,
    workerHeld: (fresh ? num(d?.held_for_me_now_minor) : null) ?? num(d?.on_hold_for_me_minor) ?? 0,
    workerHeldCount: num(d?.held_for_me_count),
    onWay: (fresh ? num(d?.on_way_minor) : null) ?? 0,
    onWayCount: num(d?.on_way_count),
    fresh,
  };
}

/** "1 task" / "3 tasks". */
export const taskCount = (n: number) => `${n} task${n === 1 ? '' : 's'}`;

/** The small line under the poster's held figure. */
export function posterHeldLine(w: Pick<WalletNow, 'posterHeld' | 'posterHeldCount'>): string {
  if (w.posterHeld <= 0) return 'Nothing held right now. Money is held only while a task is under way.';
  if (w.posterHeldCount === null || w.posterHeldCount <= 0) return 'Released only when you approve the work';
  return `For ${taskCount(w.posterHeldCount)} · will be released after you approve`;
}

/** The small line under the worker's held figure. */
export function workerHeldLine(w: Pick<WalletNow, 'workerHeld' | 'workerHeldCount'>): string {
  if (w.workerHeld <= 0) return 'Nothing held for you right now';
  if (w.workerHeldCount === null || w.workerHeldCount <= 0) return 'In your ongoing tasks';
  return `In ${taskCount(w.workerHeldCount)} you are doing`;
}

/** The small line under "On its way to your bank". */
export function onWayLine(w: Pick<WalletNow, 'onWay' | 'onWayCount'>): string {
  if (w.onWay <= 0) return 'Sent here once the work is approved';
  return 'Approved · usually 2 working days';
}
