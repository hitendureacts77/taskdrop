// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { payWait, type PayWait, type TaskMoney } from '../taskMoney.ts';

/** The fields of a posted task these words read. */
export type BoardTask = {
  id: string;
  status: string;
  title: string;
  due_at?: string | null;
  /** The date an open post had when it passed with nobody picked (migration 216). */
  due_lapsed_at?: string | null;
  funded_at?: string | null;
  auto_complete_at?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  wallet_refunded_at?: string | null;
  /** The recorded money (lib/taskMoney.ts). */
  money?: TaskMoney | null;
  /** Set on a Hunt: it takes finds, its end is not a date to move, and the payment opens the find. */
  hunt_until?: string | null;
};

/** An unpaid hire that is not waiting on the customer: what the customer's card calls it, and why. */
export const PAY_WAITS: Record<Exclude<PayWait, 'pay'>, { label: string; hint: (who: string) => string }> = {
  upi: { label: 'Waiting for their UPI', hint: (who) => `You can pay once ${who} adds a UPI or bank.` },
  checking: { label: 'Their UPI is being checked', hint: () => 'You can pay once Razorpay has checked it.' },
  confirming: { label: 'Payment being confirmed', hint: (who) => `Nothing more to pay. ${who === 'the worker' ? 'The worker' : who} can start once it is confirmed.` },
};

/** The same, or null when there is nothing to pay or it is the customer's turn. */
export function payWaitWords(task: Pick<BoardTask, 'status' | 'funded_at' | 'money'>) {
  const wait = payWait(task);
  return wait && wait !== 'pay' ? PAY_WAITS[wait] : null;
}

/**
 * `accent` = moving (soft mode colour), `you` = waiting on YOU (the mode colour with a ring), `signal` = a problem
 * (coral), `neutral` = waiting on the other person or closed (grey). Gold means verified only (1.19 row G).
 */
export type Tone = 'accent' | 'you' | 'gold' | 'signal' | 'blue' | 'neutral';

/** Status pill of a posted task (shared with Home's sections and the task page). */
export function statusBadge(task: Pick<BoardTask, 'status' | 'funded_at' | 'money' | 'hunt_until'>): { label: string; tone: Tone } {
  const wait = payWaitWords(task);
  if (wait) return { label: wait.label, tone: 'neutral' };
  switch (task.status) {
    case 'OPEN':
      return { label: 'Open', tone: 'accent' };
    case 'LOCKED':
      return task.funded_at ? (task.hunt_until ? { label: 'Open the find', tone: 'you' } : { label: 'Worker to start', tone: 'accent' }) : { label: 'Waiting for payment', tone: 'you' };
    case 'TASK_STARTED':
      return { label: 'In progress', tone: 'accent' };
    case 'OVERDUE':
      return { label: 'Overdue', tone: 'signal' };
    case 'WORK_DONE':
      return { label: task.hunt_until ? 'Check the find' : 'Review work', tone: 'you' };
    case 'REVISION_REQUESTED':
      return { label: 'Revision asked', tone: 'neutral' };
    case 'COMPLETED':
    case 'AUTO_COMPLETED':
      return { label: 'Completed', tone: 'accent' };
    case 'DISPUTED':
      return { label: 'Problem reported', tone: 'signal' };
    default:
      return { label: 'Cancelled', tone: 'neutral' };
  }
}

