// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { liveRound, payWait } from '../taskMoney.ts';
import type { BoardTask } from './status.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { posterTabOf, openDatePassed } from './posterStages.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { ratedLabel } from './pills.ts';

export type PosterActKey = 'choose' | 'invites' | 'open' | 'newDate' | 'topUp' | 'again' | 'pay' | 'reviewWork' | 'track' | 'review' | 'rated' | 'notify';
/** One button of a posted task: `primary` filled (the next step is mine), `outline` waiting, `quiet` a side door. */
export type PosterAct = { key: PosterActKey; label: string; kind: 'primary' | 'outline' | 'quiet' };

/**
 * The buttons of a posted task, main one first. A finished task leads with Leave a review until I have reviewed it;
 * after that it shows my rating (tap: read it back) and Notify helper (or Post again) becomes the main button.
 * `myRating` undefined = not known yet (still loading): the review button shows, and the server refuses a repeat.
 */
export function posterActions(
  task: Pick<BoardTask, 'status' | 'funded_at' | 'due_at' | 'due_lapsed_at' | 'money' | 'hunt_until'>,
  x: { offers: number; now: number; myRating?: number | null; canNotify: boolean; canNewDate: boolean; canTopUp: boolean },
): PosterAct[] {
  const tab = posterTabOf(task.status);
  if (tab === 3) return [{ key: 'again', label: 'Post again', kind: 'outline' }];
  if (tab === 2) {
    const follow: PosterAct = x.canNotify ? { key: 'notify', label: 'Notify worker', kind: 'outline' } : { key: 'again', label: 'Post again', kind: 'outline' };
    if (x.myRating == null) return [{ key: 'review', label: 'Leave a review', kind: 'primary' }, follow];
    return [{ ...follow, kind: 'primary' }, { key: 'rated', label: ratedLabel(x.myRating), kind: 'quiet' }];
  }
  if (tab === 0) {
    // The finds, not offers, are on the task page.
    if (task.hunt_until) return [{ key: 'open', label: 'See the finds', kind: 'outline' }];
    const passed = openDatePassed(task, x.now);
    const round = liveRound(task);
    if (round) return [{ key: 'invites', label: 'See invites', kind: round === 'awaiting_payment' ? 'primary' : 'outline' }];
    if (x.offers > 0) {
      const side: PosterAct | null =
        passed && x.canNewDate ? { key: 'newDate', label: 'Set a new date', kind: 'quiet' } : x.canTopUp ? { key: 'topUp', label: 'Top up', kind: 'quiet' } : null;
      return [{ key: 'choose', label: `Choose an offer (${x.offers})`, kind: 'primary' }, ...(side ? [side] : [])];
    }
    if (passed) return [x.canNewDate ? { key: 'newDate', label: 'Set a new date', kind: 'outline' } : { key: 'again', label: 'Post again', kind: 'primary' }];
    return [{ key: 'open', label: 'Open task', kind: 'outline' }, ...(x.canTopUp ? [{ key: 'topUp', label: 'Top up', kind: 'quiet' } as PosterAct] : [])];
  }
  const wait = payWait(task);
  if (wait) return [wait === 'pay' ? { key: 'pay', label: task.hunt_until ? 'Pay to open the find' : 'Pay to start', kind: 'primary' } : { key: 'open', label: 'Open task', kind: 'outline' }];
  if (task.status === 'WORK_DONE') return [{ key: 'reviewWork', label: task.hunt_until ? 'See the find' : 'Review the work', kind: 'primary' }];
  // Paid, but the find did not open by itself: the page this opens has the button that opens it.
  if (task.hunt_until && task.status === 'LOCKED') return [{ key: 'track', label: 'Open the find', kind: 'primary' }];
  // A reported problem is with TaskDrop now: nothing to track, the task page shows where it stands.
  if (task.status === 'DISPUTED') return [{ key: 'open', label: 'See the report', kind: 'outline' }];
  return [{ key: 'track', label: 'Track work', kind: 'outline' }];
}

/** The fields of the hired person these words read. */
export type HiredPerson = { display_name: string; worker_rating_avg: number; worker_rating_count: number };

/**
 * The person row of a hired or finished task. `worker` undefined = not loaded yet; null = looked up and nobody is
 * there. `hired` false with a null worker means the hire itself is missing. Never "Done" as a name.
 */
export function hiredPersonLine(x: {
  done: boolean;
  worker: HiredPerson | null | undefined;
  hired?: boolean;
  /** "Active now" etc. for a task still running; ignored once done. */
  presence?: string | null;
}): { name: string; sub: string | null; known: boolean } {
  const w = x.worker;
  const stars = w && w.worker_rating_count > 0 ? `★ ${Number(w.worker_rating_avg).toFixed(1)} (${w.worker_rating_count})` : w ? 'No ratings yet' : null;
  if (w) return { name: w.display_name, sub: x.done ? stars : [stars, x.presence].filter(Boolean).join(' · ') || null, known: true };
  if (w === null) return { name: x.hired === false ? 'Worker not found' : 'Worker account deleted', sub: null, known: true };
  return { name: x.done ? 'Your worker' : 'Hired', sub: null, known: false };
}

/**
 * A closed post whose hired worker walked off after the customer paid, and the customer then closed it. The database
 * marks it without a new column: cancel_task (a worker walking away) sets their assignment to 'refunded' and puts the
 * task back to OPEN with funded_at and locked_minor cleared, so a closed post that has a hire on record (myTaskPeople
 * `hired`) yet no payment and no locked price was one. A hire the customer dropped before paying keeps its locked price.
 * With the recorded money known, that decides instead: only a hire that was paid for counts.
 */
export function workerWalkedOff(task: Pick<BoardTask, 'funded_at' | 'started_at' | 'money'> & { locked_minor?: number | null }, hired?: boolean): boolean {
  if (task.money) return task.money.worker_left === true;
  return hired === true && !task.funded_at && !task.started_at && task.locked_minor == null;
}

/** Who a closed post's row names: closing after hiring is not "before anyone was hired". */
export function closedWho(task: Pick<BoardTask, 'funded_at' | 'started_at' | 'money'> & { locked_minor?: number | null }, hired?: boolean): string {
  if (workerWalkedOff(task, hired)) return 'Closed after your worker left';
  if (task.started_at) return 'Closed after the work started';
  if (task.funded_at) return 'Closed after you paid';
  // `money` with nothing paid: someone was hired and the hire ended before the payment.
  if (task.locked_minor != null || task.money?.status) return 'Closed before you paid';
  return 'Closed before anyone was hired';
}
