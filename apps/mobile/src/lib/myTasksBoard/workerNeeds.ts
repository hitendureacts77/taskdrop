import type { PayWait } from '../taskMoney.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { dueShort } from './timeWords.ts';
import type { Need } from './posterNeeds.ts';

/** The fields of a worker's row (lib/taskRows ViewRow) these words read. */
export type BoardRow = {
  taskId?: string;
  state: string;
  title: string;
  act: string | null;
  meta: string;
  /** Hired and not paid yet, and it is not the customer's turn. */
  wait?: Exclude<PayWait, 'pay'>;
  /** The customer asked for changes: the worker's move. */
  changes?: boolean;
  /** An accepted find waiting for its payment: there is no work to start. */
  hunt?: boolean;
};

/**
 * The worker's list: jobs paid and ready to start, jobs under way that need finishing
 * with proof, changes the customer asked for, hires that cannot be paid until the worker adds a UPI or bank, and the
 * offers still waiting for an answer (one row; it opens the Offers tab). The tab badge counts the same
 * (supabase/functions/api/needs.ts).
 */
export function workerNeeds(rows: BoardRow[], x: { dueOf: (taskId?: string) => string | null | undefined; pendingOffers: number; now: number }): Need[] {
  const out: Need[] = [];
  for (const row of rows) {
    if (row.act === 'start') {
      out.push({ key: 'start-' + row.taskId, kind: 'start', taskId: row.taskId, lead: 'Swipe to start', rest: row.title, hint: row.meta, tone: 'accent', action: 'Swipe to start', primary: true });
    }
  }
  for (const row of rows) {
    if (row.state === 'ACTIVE · TIMER RUNNING') {
      const due = x.dueOf(row.taskId);
      out.push({
        key: 'finish-' + row.taskId,
        kind: 'finish',
        taskId: row.taskId,
        lead: 'Finish and send proof',
        rest: row.title,
        hint: due ? (new Date(due).getTime() < x.now ? 'Past the agreed time' : `Due ${dueShort(due, x.now)}`) : 'Timer running',
        tone: 'gold',
        action: 'Finish and send proof',
        primary: true,
      });
    }
  }
  for (const row of rows) {
    if (row.changes)
      out.push({ key: 'changes-' + row.taskId, kind: 'finish', taskId: row.taskId, lead: 'Changes asked', rest: row.title, hint: 'Open the task to see them', tone: 'gold', action: 'Open task', primary: true });
  }
  for (const row of rows) {
    if (row.wait === 'upi')
      out.push({ key: 'upi-' + row.taskId, kind: 'accepted', taskId: row.taskId, lead: row.hunt ? 'Find accepted' : 'Offer accepted', rest: row.title, hint: 'The customer can pay once you add your UPI or bank', tone: 'signal', action: 'Add UPI or bank', primary: true });
  }
  if (x.pendingOffers > 0) {
    out.push({
      key: 'offers',
      kind: 'offers',
      lead: `${x.pendingOffers} ${x.pendingOffers === 1 ? 'offer' : 'offers'} waiting for an answer`,
      hint: 'Opens the Offers tab',
      tone: 'accent',
      action: 'See offers',
      primary: false,
    });
  }
  return out;
}

/**
 * Earn Home's "Your jobs" strip (review B9): the list above, plus the jobs that are waiting on the customer, so a
 * helper sees every live job and its next step without opening My work. In order: start, finish, changes asked,
 * UPI to add, accepted but not paid, sent and waiting for approval (with what they will be paid), then offers still out.
 */
export function workerHomeNeeds<R extends BoardRow>(
  rows: R[],
  x: {
    dueOf: (taskId?: string) => string | null | undefined;
    /** What this row pays the helper, as money words. */
    earnsOf: (row: R) => string;
    pendingOffers: number;
    now: number;
  },
): Need[] {
  const base = workerNeeds(rows, x);
  const accepted: Need[] = [];
  const waiting: Need[] = [];
  for (const row of rows) {
    if (row.state === 'WAITING ON PAYMENT' && row.wait !== 'upi') {
      accepted.push({ key: 'accepted-' + row.taskId, kind: 'accepted', taskId: row.taskId, lead: row.hunt ? 'Find accepted' : 'Offer accepted', rest: row.title, hint: row.hunt ? row.meta : `${row.meta}. Don’t start until it says Paid.`, tone: 'gold', action: 'Open My work', primary: false });
    } else if (row.state === 'WORK DONE · WAITING FOR CUSTOMER' && !row.changes) {
      waiting.push({ key: 'waiting-' + row.taskId, kind: 'waiting', taskId: row.taskId, lead: `Waiting for approval: ${x.earnsOf(row)}`, rest: row.title, hint: 'Sent. This is what you get when it is approved.', tone: 'accent', action: 'Open task', primary: false });
    }
  }
  return [...base.filter((n) => n.kind !== 'offers'), ...accepted, ...waiting, ...base.filter((n) => n.kind === 'offers')];
}

// ------------------------------------------------------------- next step -----

