/**
 * My tasks / My work the Upwork way (D31 v11, boards MyTasks, MyWork and WebMyTasks): the words for the
 * "Needs you now" card, the 5-step tracks and the "Next step" box, built only from states the lists already
 * load. Pure, tested in Node (myTasksBoard.test.ts); the look lives in components/myTasks.
 *
 * Nothing here decides money: amounts arrive already worked out (packages/rules previews) and formatted.
 */

// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { liveRound, payWait, settledMoney, type PayWait, type TaskMoney } from './taskMoney.ts';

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
const PAY_WAITS: Record<Exclude<PayWait, 'pay'>, { label: string; hint: (who: string) => string }> = {
  upi: { label: 'Waiting for their UPI', hint: (who) => `You can pay once ${who} adds a UPI or bank.` },
  checking: { label: 'Their UPI is being checked', hint: () => 'You can pay once Razorpay has checked it.' },
  confirming: { label: 'Payment being confirmed', hint: (who) => `Nothing more to pay. ${who === 'the worker' ? 'The worker' : who} can start once it is confirmed.` },
};

/** The same, or null when there is nothing to pay or it is the customer's turn. */
function payWaitWords(task: Pick<BoardTask, 'status' | 'funded_at' | 'money'>) {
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

/** The poster's tabs: Open, In progress, Completed, Closed. */
export function posterTabOf(status: string): number {
  switch (status) {
    case 'OPEN':
      return 0;
    case 'LOCKED':
    case 'TASK_STARTED':
    case 'OVERDUE':
    case 'WORK_DONE':
    case 'REVISION_REQUESTED':
    case 'DISPUTED':
      return 1;
    case 'COMPLETED':
    case 'AUTO_COMPLETED':
      return 2;
    default:
      return 3;
  }
}

/** What the list tab of a task reads: its status, and whether the customer filed a finished one under Closed. */
export type ListTabTask = { status: string; poster_closed_at?: string | null };

/**
 * The tab a task's card sits in. A completed task the customer moved to Closed (owner video notes 5 Dec, migration
 * 325) sits under Closed; its status, and so its card, stays Completed. Everything else is posterTabOf.
 */
export function posterListTab(task: ListTabTask): number {
  const tab = posterTabOf(task.status);
  return tab === 2 && task.poster_closed_at ? 3 : tab;
}

/** "Move to Closed" (true), "Move back to Completed" (false), or neither (null) for this task's ⋯ menu. */
export function closeMoveOf(task: ListTabTask): boolean | null {
  if (posterTabOf(task.status) !== 2) return null;
  return !task.poster_closed_at;
}

/** Someone was picked for it: the card shows who, the money and a next step. */
export function isHired(status: string): boolean {
  return posterTabOf(status) === 1 || posterTabOf(status) === 2;
}

export const POSTER_STAGES = ['Posted', 'Offers received', 'Hired', 'Working', 'Done'] as const;
/** The same five places for a Hunt: finds come in, one is accepted, the payment opens it. */
export const HUNT_STAGES = ['Posted', 'Finds', 'Accepted', 'Find open', 'Done'] as const;

/**
 * How far along the 5-step track a task is (1-5); 0 for closed tasks, which show no track. Only steps that have
 * happened count (owner, 4 Dec 2026): an open task waiting for offers is at "Posted" only; "Offers received"
 * fills once at least one offer came in.
 */
export function posterStage(status: string, offers: number): number {
  switch (status) {
    case 'OPEN':
      return offers > 0 ? 2 : 1;
    case 'LOCKED':
      return 3;
    case 'TASK_STARTED':
    case 'OVERDUE':
    case 'WORK_DONE':
    case 'REVISION_REQUESTED':
    case 'DISPUTED':
      return 4;
    case 'COMPLETED':
    case 'AUTO_COMPLETED':
      return 5;
    default:
      return 0;
  }
}

/**
 * An open post whose date passed with nobody picked (plan 1.19 J): the server switches it to no fixed
 * date within 15 minutes and keeps the old date in due_lapsed_at. Still open; said calmly, in gold.
 */
export function openDatePassed(task: Pick<BoardTask, 'status' | 'due_at' | 'due_lapsed_at' | 'hunt_until'>, now: number): boolean {
  if (task.status !== 'OPEN' || task.hunt_until) return false;
  if (task.due_at) return new Date(task.due_at).getTime() < now;
  return !!task.due_lapsed_at;
}

/** "22 Nov": the date an open post had before it passed (plan 1.19 J). */
export function lapsedDay(task: Pick<BoardTask, 'due_at' | 'due_lapsed_at'>): string | null {
  const at = task.due_lapsed_at ?? task.due_at;
  return at ? dayMonth(at) : null;
}

/** Top line of an open post card: "GETTING OFFERS" once someone has offered, "WAITING FOR OFFERS" before. */
export function postLine(offers: number): string {
  return offers > 0 ? 'GETTING OFFERS' : 'WAITING FOR OFFERS';
}

// ------------------------------------------------------------------ dates ---

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "5:25 pm", "1 pm". */
export function clock(d: Date): string {
  const h = d.getHours() % 12 || 12;
  const m = d.getMinutes();
  return `${h}${m ? ':' + String(m).padStart(2, '0') : ''} ${d.getHours() < 12 ? 'am' : 'pm'}`;
}

/** "Tue 25 Nov, 5:25 pm": a deadline someone has to act by. */
export function deadline(iso: string): string {
  const d = new Date(iso);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}, ${clock(d)}`;
}

/** "12 Nov". */
export function dayMonth(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** "today 1 pm", "tomorrow 9:30 am", "22 Nov": when a job is due. */
export function dueShort(iso: string, now: number): string {
  const d = new Date(iso);
  const today = new Date(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (sameDay(d, today)) return `today ${clock(d)}`;
  if (sameDay(d, tomorrow)) return `tomorrow ${clock(d)}`;
  return dayMonth(iso);
}

/** "in 2 days", "in 5 h", "in 20 min" or "passed": the DUE cell of a post. */
export function dueIn(iso: string | null | undefined, now: number): string | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - now;
  if (Number.isNaN(ms)) return null;
  if (ms <= 0) return 'passed';
  const h = Math.floor(ms / 3_600_000);
  if (h < 1) return `in ${Math.max(1, Math.floor(ms / 60_000))} min`;
  if (h < 48) return `in ${h} h`;
  const d = Math.floor(h / 24);
  return `in ${d} days`;
}

/** "01:24:10" since a start time. */
export function elapsed(sinceIso: string, now: number): string {
  const s = Math.max(0, Math.floor((now - new Date(sinceIso).getTime()) / 1000));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}

/** "Ravi" from "Ravi Kumar"; "@ravi_k" stays as it is. */
export function firstName(name: string | null | undefined): string | null {
  const n = (name ?? '').trim();
  if (!n) return null;
  return n.startsWith('@') ? n : (n.split(/\s+/)[0] ?? n);
}

// -------------------------------------------------------- needs you now -----

export type NeedKind = 'review' | 'pay' | 'choose' | 'repost' | 'start' | 'finish' | 'offers' | 'accepted' | 'waiting';

/**
 * One row of "Needs you now": `lead` is the bold part ("Review Ravi's work"), `rest` the task's title, `hint`
 * the small line under it (a deadline in gold, a warning in coral), `action` the live button it stands for.
 */
export type Need = {
  key: string;
  kind: NeedKind;
  taskId?: string;
  lead: string;
  rest?: string;
  hint: string;
  tone: 'accent' | 'gold' | 'signal';
  action: string;
  /** The filled button (the one thing to do); the others are outlined. */
  primary: boolean;
  /** A crew post's row (lib/crewCards mergeCrewNeeds): a tap opens the crew page, where each helper is listed. */
  crewId?: string;
};

/**
 * The poster's list, most pressing first: work to review (it releases by itself), payments that hold a hired
 * worker back, offers to choose from, and posts whose date passed with no offers. Only these live states.
 */
export function posterNeeds(
  tasks: BoardTask[],
  x: {
    offersOf: (id: string) => number;
    /** The hired person's name once the app has it, else null. */
    nameOf: (id: string) => string | null;
    /** "₹463.50": what paying would cost (offer + service fee). */
    payText: (task: BoardTask) => string;
    now: number;
  },
): Need[] {
  const review: Need[] = [];
  const pay: Need[] = [];
  const choose: Need[] = [];
  const repost: Need[] = [];
  for (const task of tasks) {
    const who = firstName(x.nameOf(task.id));
    if (task.status === 'WORK_DONE') {
      review.push({
        key: 'review-' + task.id,
        kind: 'review',
        taskId: task.id,
        lead: task.hunt_until ? 'Check your find' : who ? `Review ${who}’s work` : 'Review the work',
        rest: task.title,
        hint: task.auto_complete_at ? `Auto-releases ${deadline(task.auto_complete_at)}` : `Approve it, or ${orElse(task)}`,
        tone: 'gold',
        action: task.hunt_until ? 'See the find' : 'Review the work',
        primary: true,
      });
    } else if (payWait(task) === 'pay') {
      pay.push({
        key: 'pay-' + task.id,
        kind: 'pay',
        taskId: task.id,
        lead: task.hunt_until ? `Pay ${x.payText(task)} to open the find` : `Pay ${x.payText(task)} so ${who ?? 'the worker'} can start`,
        rest: task.title,
        hint: task.hunt_until ? 'TaskDrop holds the money until you approve' : 'Contacts are shared once work starts',
        tone: 'signal',
        action: task.hunt_until ? 'Pay' : 'Pay to start',
        primary: true,
      });
    } else if (task.status === 'OPEN') {
      const n = x.offersOf(task.id);
      const passed = openDatePassed(task, x.now);
      const round = liveRound(task);
      if (round && n > 0) {
        // While invites are live the server takes no other choice: the invites page is where it goes on.
        choose.push({
          key: 'choose-' + task.id,
          kind: 'choose',
          taskId: task.id,
          lead: round === 'awaiting_payment' ? 'Pay to send your invites' : 'Your invites are out',
          rest: task.title,
          hint: round === 'awaiting_payment' ? 'Workers are told once you pay' : 'The first worker to accept gets the task',
          tone: 'accent',
          action: 'See invites',
          primary: round === 'awaiting_payment',
        });
      } else if (n > 0) {
        choose.push({
          key: 'choose-' + task.id,
          kind: 'choose',
          taskId: task.id,
          lead: `${n} ${n === 1 ? 'offer' : 'offers'} to choose from`,
          rest: task.title,
          hint: passed ? `No fixed date now${lapsedDay(task) ? ` (yours was ${lapsedDay(task)})` : ''} · each offer says when they can finish` : 'Compare and pick one',
          tone: 'accent',
          action: 'Choose an offer',
          primary: true,
        });
      } else if (passed) {
        repost.push({
          key: 'repost-' + task.id,
          kind: 'repost',
          taskId: task.id,
          lead: `Your date${lapsedDay(task) ? ` (${lapsedDay(task)})` : ''} passed: still open`,
          rest: task.title,
          hint: 'No fixed date now. Workers can still offer',
          tone: 'gold',
          action: 'Set a new date',
          primary: false,
        });
      }
    }
  }
  return [...review, ...pay, ...choose, ...repost];
}

/** What else the customer can do with sent work: a find cannot be sent back (337). */
function orElse(task: Pick<BoardTask, 'hunt_until'>): string {
  return task.hunt_until ? 'report a problem' : 'ask for changes';
}

/** The box over a single card would only repeat it: that task's row is left out. */
export function needsBesides(items: Need[], onlyCardTaskId: string | undefined): Need[] {
  return onlyCardTaskId ? items.filter((n) => n.taskId !== onlyCardTaskId) : items;
}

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

export type NextStep = { tone: 'accent' | 'gold' | 'signal'; text: string };

/** The tinted "Next step" box of a hired card: one sentence, with the deadline when there is one. */
export function posterNextStep(task: BoardTask, x: { name: string | null; payText: string; now: number }): NextStep | null {
  const who = firstName(x.name);
  const wait = payWaitWords(task);
  if (wait) return { tone: 'accent', text: wait.hint(who ?? 'the worker') };
  switch (task.status) {
    case 'LOCKED':
      if (task.hunt_until) return task.funded_at ? { tone: 'accent', text: 'Paid. Your find is ready to open.' } : { tone: 'signal', text: `Pay ${x.payText} to open the find.` };
      return task.funded_at
        ? { tone: 'accent', text: `Paid. ${who ?? 'The worker'} starts next.` }
        : { tone: 'signal', text: `Pay ${x.payText} so ${who ?? 'the worker'} can start. Contacts are shared once work starts.` };
    case 'TASK_STARTED':
      return { tone: 'accent', text: `${who ?? 'The worker'} is working${task.due_at ? ` · due ${dueShort(task.due_at, x.now)}` : ''}` };
    case 'OVERDUE':
      return { tone: 'gold', text: `Past the agreed time. ${who ?? 'The worker'} is still on it.` };
    case 'WORK_DONE':
      if (task.hunt_until)
        return { tone: 'gold', text: `Your find is open. Approve it, or report a problem${task.auto_complete_at ? `, by ${deadline(task.auto_complete_at)}. After that it is released automatically.` : '.'}` };
      return {
        tone: 'gold',
        text: task.auto_complete_at
          ? `${who ?? 'The worker'} sent the work. Approve, or ask for changes, by ${deadline(task.auto_complete_at)}. After that it is released automatically.`
          : `${who ?? 'The worker'} sent the work. Approve it, or ask for changes.`,
      };
    case 'REVISION_REQUESTED':
      return { tone: 'accent', text: `You asked for changes. ${who ?? 'The worker'} is fixing it.` };
    case 'DISPUTED':
      return { tone: 'signal', text: 'Problem reported. Money stays held until TaskDrop decides.' };
    default:
      return null;
  }
}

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

/** How a status pill is drawn: moving = soft, you = ringed (waiting on you), problem = coral, wait / closed = grey. */
export type PillTone = 'moving' | 'you' | 'problem' | 'wait' | 'closed';

/** A line made of plain and bold parts ("Posted **2 h ago** · due **Sun 30 Nov**"). */
export type Bit = { t: string; b?: boolean };

/** "Sun 30 Nov". */
export function dayDate(iso: string): string {
  const d = new Date(iso);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** The meta line beside the pill: "Home Services · Nearby · Kondapur" or "Home Services · Remote". */
export function whereLine(category: string, area: string | null): string {
  if (area === 'Remote') return `${category} · Remote`;
  if (area) return `${category} · Nearby · ${area}`;
  return category;
}

/** The pill of a posted task: words from statusBadge(), except an open post says how its offers stand. */
export function posterPill(
  task: Pick<BoardTask, 'status' | 'funded_at' | 'due_at' | 'due_lapsed_at' | 'money' | 'hunt_until'>,
  offers: number,
  now: number,
): { label: string; tone: PillTone } {
  if (task.status === 'OPEN') {
    if (task.hunt_until) return { label: Date.parse(task.hunt_until) > now ? 'Hunt is on' : 'Hunt has ended', tone: 'wait' };
    const round = liveRound(task);
    if (round) return round === 'authorized' ? { label: 'Invites sent', tone: 'wait' } : { label: 'Invites not paid yet', tone: 'you' };
    if (offers > 0) return { label: `${offers} ${offers === 1 ? 'offer' : 'offers'} in`, tone: 'you' };
    // A passed date switches the post to no fixed date (plan 1.19 J): still open, waiting for offers.
    return { label: openDatePassed(task, now) ? 'No fixed date' : 'Waiting for offers', tone: 'wait' };
  }
  const b = statusBadge(task);
  if (b.tone === 'neutral') return { label: b.label, tone: task.status === 'REVISION_REQUESTED' || task.status === 'LOCKED' ? 'wait' : 'closed' };
  return { label: b.label, tone: b.tone === 'you' ? 'you' : b.tone === 'signal' ? 'problem' : 'moving' };
}

/** The date line of a posted task's card; `postedAgo` is the "2h ago" words for an open post. */
export function posterDateBits(task: BoardTask, now: number, postedAgo = ''): Bit[] {
  const due = task.due_at ? dueShort(task.due_at, now) : null;
  switch (task.status) {
    case 'OPEN': {
      const bits: Bit[] = [{ t: 'Posted ' }, { b: true, t: postedAgo || 'just now' }];
      if (task.hunt_until) return Date.parse(task.hunt_until) > now ? [...bits, { t: ' · ends ' }, { t: dueShort(task.hunt_until, now), b: true }] : bits;
      if (task.due_at && !openDatePassed(task, now)) bits.push({ t: ' · due ' }, { t: dayDate(task.due_at), b: true });
      else bits.push({ t: ' · ' }, { t: 'No fixed date', b: true });
      return bits;
    }
    case 'WORK_DONE':
      return task.auto_complete_at
        ? [{ t: 'Approve or report by ' }, { t: dayDate(task.auto_complete_at), b: true }]
        : [{ t: `Approve it, or ${orElse(task)}` }];
    case 'COMPLETED':
    case 'AUTO_COMPLETED':
      return task.completed_at ? [{ t: 'Finished ' }, { t: dayMonth(task.completed_at), b: true }] : [{ t: 'Finished' }];
    // The pill says Overdue or Problem reported; the line adds only the date it was due (else nothing).
    case 'OVERDUE':
      return due ? [{ t: 'Was due ' }, { t: due, b: true }] : [];
    case 'DISPUTED':
      return [];
    case 'LOCKED':
    case 'TASK_STARTED':
    case 'REVISION_REQUESTED': {
      if (task.hunt_until) return [{ t: task.funded_at ? 'Paid' : 'Find accepted' }];
      const bits: Bit[] = [];
      if (task.started_at) bits.push({ t: 'Started ' }, { t: dueShort(task.started_at, now), b: true });
      if (due) bits.push({ t: bits.length ? ' · due ' : 'Due ' }, { t: due, b: true });
      return bits.length ? bits : [{ t: task.funded_at ? 'Paid' : 'Hired' }];
    }
    default:
      return [{ t: 'Closed' }];
  }
}

export type CardHint = { tone: 'acc' | 'mut' | 'coral'; text: string };

/** The optional hint line of a posted task's card. */
export function posterHint(task: BoardTask, x: { offers: number; name: string | null; now: number }): CardHint | null {
  const who = firstName(x.name) ?? 'The worker';
  const wait = payWaitWords(task);
  if (wait) return { tone: 'mut', text: wait.hint(firstName(x.name) ?? 'the worker') };
  switch (task.status) {
    case 'OPEN':
      return openDatePassed(task, x.now) ? { tone: 'mut', text: datePassedNote(task, x.offers) } : null;
    case 'LOCKED':
      if (task.hunt_until) return task.funded_at ? null : { tone: 'acc', text: 'The find opens once you pay. TaskDrop holds the money until you approve.' };
      return task.funded_at ? null : { tone: 'acc', text: `${who} starts once you pay. TaskDrop holds the money until you approve.` };
    case 'WORK_DONE':
      return { tone: 'acc', text: `If you say nothing by then, it completes and ${who} is paid.` };
    case 'REVISION_REQUESTED':
      return { tone: 'mut', text: `You asked for changes. ${who} is fixing it.` };
    case 'OVERDUE':
      return { tone: 'coral', text: `${who} is still on it.` };
    case 'DISPUTED':
      return { tone: 'coral', text: 'Money stays held until TaskDrop decides.' };
    default:
      return null;
  }
}

/** The pill of a worker's row (My work): words from the row's state. */
export function workerPill(state: string, taskStatus?: string | null, wait?: BoardRow['wait']): { label: string; tone: PillTone } {
  switch (state) {
    case 'PENDING':
      return { label: 'Offer sent', tone: 'wait' };
    case 'WAITING ON PAYMENT':
      if (wait === 'upi') return { label: 'Your UPI is needed', tone: 'you' };
      if (wait === 'checking') return { label: 'Your UPI is being checked', tone: 'wait' };
      return { label: wait === 'confirming' ? PAY_WAITS.confirming.label : 'Waiting for payment', tone: 'wait' };
    case 'ACCEPTED · SWIPE TO START':
      return { label: 'You’re picked', tone: 'moving' };
    case 'ACTIVE · TIMER RUNNING':
      return taskStatus === 'OVERDUE' ? { label: 'Overdue', tone: 'problem' } : { label: 'Working', tone: 'moving' };
    case 'WORK DONE · WAITING FOR CUSTOMER':
      return taskStatus === 'REVISION_REQUESTED' ? { label: 'Changes asked', tone: 'you' } : { label: 'Waiting for approval', tone: 'wait' };
    case 'DONE · PAID':
      return { label: '✓ Paid', tone: 'moving' };
    // A reported problem is live, not closed: the same words and coral as the customer's card (1.31 row F; it read
    // "In review · taskdrop team" in closed grey).
    case 'IN REVIEW · TASKDROP TEAM':
      return { label: 'Problem reported', tone: 'problem' };
    case 'NOT SELECTED':
      return { label: 'Not picked', tone: 'closed' };
    case 'OFFER ACCEPTED':
      return { label: 'Offer accepted', tone: 'closed' };
    default: {
      const s = state.toLowerCase();
      return { label: s.charAt(0).toUpperCase() + s.slice(1), tone: 'closed' };
    }
  }
}

// ------------------------------------------------------ poster card rules -----
// One set of rules for the phone card (PosterCard) and the desktop row (PosterDeskRow), so the two cannot drift
// (owner's staging video, 2 Dec 2026).

/**
 * The note on an open post whose date passed: always names the old date and always says it is open with no fixed
 * date now, whether or not offers came in (the card's date line says "No fixed date", so the note must agree).
 */
export function datePassedNote(task: Pick<BoardTask, 'due_at' | 'due_lapsed_at'>, offers: number): string {
  const day = lapsedDay(task);
  const base = `Your date${day ? ` (${day})` : ''} passed, so it is open with no fixed date.`;
  return offers > 0 ? `${base} Each offer says when the worker can finish.` : `${base} Workers can still offer.`;
}

/** "You rated ★5": a finished task I already reviewed (one review per task, migration 284). */
export function ratedLabel(rating: number): string {
  return `You rated ★${rating}`;
}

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
