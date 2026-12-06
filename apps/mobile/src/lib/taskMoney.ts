/**
 * The recorded money of a hire, as the lists and the task page read it (`task.money`, migration 334), and the words
 * that depend on it. Nothing here works an amount out again from the price: a split decision, a cancel or a full
 * refund shows exactly what was recorded. Pure, tested in Node (taskMoney.test.ts).
 */
export type TaskMoney = {
  /** The hold's status (lib/moneyText TaskHoldStatus); null when there is only an invite round. */
  status?: string | null;
  paid_at?: string | null;
  charged_minor?: number | null;
  worker_share_minor?: number | null;
  /** Once a release, refund or split is asked: what goes to the worker, and what goes back to the customer. */
  release_minor?: number | null;
  refund_minor?: number | null;
  /** While the hire waits for payment: the worker's UPI or bank. */
  payee?: string | null;
  /** The accepted invite's payment is still being collected: the customer has nothing more to pay. */
  by_invite?: boolean | null;
  /** Customer only: they had paid, and the worker then left. */
  worker_left?: boolean | null;
  /** Customer only, open task: the live invite round (awaiting_payment | authorized). */
  round?: string | null;
};

type Paying = { status: string; funded_at?: string | null; money?: TaskMoney | null };

/** Who an unpaid hire waits on: 'pay' the customer, 'upi' the worker, 'checking' Razorpay, 'confirming' the payment. */
export type PayWait = 'pay' | 'upi' | 'checking' | 'confirming';

/** Null when the task is not a hire waiting for its payment. */
export function payWait(task: Paying | null | undefined): PayWait | null {
  if (!task || task.status !== 'LOCKED' || task.funded_at) return null;
  if (task.money?.by_invite) return 'confirming';
  if (task.money?.payee === 'missing') return 'upi';
  if (task.money?.payee === 'checking') return 'checking';
  return 'pay';
}

/** The live invite round of an open task, or null. */
export function liveRound(task: Paying | null | undefined): 'awaiting_payment' | 'authorized' | null {
  const r = task?.status === 'OPEN' ? task.money?.round : null;
  return r === 'awaiting_payment' || r === 'authorized' ? r : null;
}

const ASKED = ['release_asked', 'refund_asked', 'split_asked'];
const ENDED = ['released', 'refunded', 'split'];

/** Where a paid hire's money went (or is going), or null while it is held, unpaid or not known. */
export function settledMoney(money: TaskMoney | null | undefined): { backMinor: number; workerMinor: number; paidMinor: number; done: boolean } | null {
  const status = money?.status ?? '';
  if (!money?.paid_at || !(ASKED.includes(status) || ENDED.includes(status))) return null;
  const backMinor = money.refund_minor ?? 0;
  return { backMinor, workerMinor: money.release_minor ?? 0, paidMinor: Math.max(0, (money.charged_minor ?? 0) - backMinor), done: ENDED.includes(status) };
}

/** What the worker gets for a job that ended: the recorded amount, else the fallback the screen worked with before. */
export function workerGetsMinor(money: TaskMoney | null | undefined, fallbackMinor: number): number {
  return settledMoney(money)?.workerMinor ?? fallbackMinor;
}
