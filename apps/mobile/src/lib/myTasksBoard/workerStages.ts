// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { settledMoney } from '../taskMoney.ts';
import type { BoardTask } from './status.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { deadline, dueShort } from './timeWords.ts';
import type { BoardRow } from './workerNeeds.ts';
import type { NextStep } from './posterNextStep.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { workerWalkedOff } from './actions.ts';

/** The worker's track, left to right. */
export const WORKER_STAGES = ['Offer sent', 'Accepted', 'Paid', 'Working', 'Approved'] as const;
/** The finder's: nothing to work on after the find is paid for. */
export const FINDER_STAGES = ['Find sent', 'Accepted', 'Paid', 'Being checked', 'Approved'] as const;

/** Steps reached on the worker's track (1-5); 0 for rows that show none (offers not picked). */
export function workerStage(state: string): number {
  if (state === 'PENDING') return 1;
  if (state === 'WAITING ON PAYMENT') return 2;
  if (state === 'ACCEPTED · SWIPE TO START') return 3;
  if (state === 'ACTIVE · TIMER RUNNING' || state === 'WORK DONE · WAITING FOR CUSTOMER') return 4;
  if (state === 'DONE · PAID') return 5;
  return 0;
}

/**
 * The worker's "Next step" box. `timer` means the box shows the running clock (the card ticks it) with the due
 * time after it.
 */
export function workerNextStep(
  row: BoardRow,
  task: { status?: string; due_at?: string | null; auto_complete_at?: string | null } | null,
  now: number,
): (NextStep & { timer?: boolean }) | null {
  switch (row.state) {
    case 'ACCEPTED · SWIPE TO START':
      // Not "Paid.": the money on the card says "held until approval".
      return { tone: 'accent', text: 'The first worker to start gets the task.' };
    case 'WAITING ON PAYMENT':
      if (row.hunt) return row.wait === 'upi' ? { tone: 'signal', text: 'The customer can pay once you add it.' } : null;
      // Not "The customer has not paid yet": the pill says Waiting for payment.
      if (row.wait === 'upi') return { tone: 'signal', text: 'The customer can pay once you add it. Don’t start until it says Paid.' };
      if (row.wait === 'checking') return { tone: 'signal', text: 'The customer can pay after the check. Don’t start until it says Paid.' };
      return { tone: 'signal', text: 'Don’t start until it says Paid.' };
    case 'ACTIVE · TIMER RUNNING':
      // Overdue: the pill says Overdue, the date line when it was due, the button Finish and send proof; no hint.
      if (task?.status === 'OVERDUE') return { tone: 'signal', timer: true, text: '' };
      return { tone: 'gold', timer: true, text: task?.due_at ? ` · due ${dueShort(task.due_at, now)}` : '' };
    case 'WORK DONE · WAITING FOR CUSTOMER':
      if (task?.status === 'REVISION_REQUESTED') return { tone: 'gold', text: 'The customer asked for changes. Open the task to see them.' };
      return {
        tone: 'gold',
        text: task?.auto_complete_at
          ? `Sent. The customer has until ${deadline(task.auto_complete_at)} to approve, then it is released automatically.`
          : 'Sent. Waiting for the customer to approve.',
      };
    default:
      return null;
  }
}

/** The worker card's one button, standing for the row's live action; null when there is nothing to press. */
export function workerButton(state: string, wait?: BoardRow['wait']): { label: string; kind: 'swipe' | 'primary' | 'quiet' } | null {
  // The job page it opens has the "Add UPI or bank" card.
  if (state === 'WAITING ON PAYMENT' && wait === 'upi') return { label: 'Add UPI or bank', kind: 'primary' };
  switch (state) {
    case 'ACCEPTED · SWIPE TO START':
      return { label: 'Swipe to start', kind: 'swipe' };
    case 'ACTIVE · TIMER RUNNING':
      return { label: 'Finish and send proof', kind: 'primary' };
    case 'WORK DONE · WAITING FOR CUSTOMER':
      return { label: 'Open task', kind: 'quiet' };
    case 'PENDING':
      return { label: 'Edit offer', kind: 'quiet' };
    default:
      return null;
  }
}

/** What a worker's row is called on screen ("PENDING" is an offer still out). */
export function workerStateLabel(state: string): string {
  return state === 'PENDING' ? 'OFFER SENT' : state;
}

/** The customer may be named to the worker only once the job has started (privacy rule). */
export function customerShown(task: { started_at?: string | null; status?: string } | null): boolean {
  if (!task) return false;
  if (task.started_at) return true;
  return ['TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED', 'COMPLETED', 'AUTO_COMPLETED'].includes(task.status ?? '');
}

// ---------------------------------------------------------------- closed -----

/**
 * The money line of a closed post. Nothing paid: nothing charged. Paid: what came back and what the worker got, as
 * recorded (a fine is never worked out here: a report decided for the customer takes none). Until the refund is
 * recorded it is "being processed".
 */
export function closedLine(
  task: BoardTask & { funded_minor?: number | null; locked_minor?: number | null },
  x: { money: (minor: number) => string; hired?: boolean },
): string {
  const ended = settledMoney(task.money);
  const processing = 'Closed · your refund is being processed';
  if (workerWalkedOff(task, x.hired)) return ended && !ended.done ? processing : `${x.money(0)} charged · all your money came back`;
  if (!task.funded_at) return `${x.money(0)} charged · closed before you paid`;
  if (ended) {
    if (!ended.done) return processing;
    return `${x.money(ended.backMinor)} refunded to you${ended.workerMinor > 0 ? ` · ${x.money(ended.workerMinor)} to the worker` : ''}`;
  }
  if (!task.wallet_refunded_at) return processing;
  // No record to read: after a start part of it may have gone to the worker, so no amount is claimed.
  return task.started_at ? 'Refunded to you' : `${x.money(task.funded_minor ?? 0)} refunded to you`;
}

// ------------------------------------------------------------ task cards -----
// The new My tasks / My work cards (1.19 row G): pill, title + where, person + money, track, date, hint, button.

