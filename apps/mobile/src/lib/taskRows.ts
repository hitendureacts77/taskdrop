import { posterEscrowCharge } from '@taskdrop/rules';
import { formatINR } from '../components/ui';
import type { Theme } from '../theme';
import type { Task, Bid, Assignment } from '../data/api';
import type { NavParams, ScreenName } from '../providers/NavProvider';
import type { TaskCtx } from '../providers/AppStateProvider';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { liveRound, payWait, settledMoney, type PayWait } from './taskMoney.ts';

/**
 * What a task looks like in someone's own lists, and where tapping it goes.
 *
 * Lifted out of OrdersScreen so the My Tasks / My Work screens label and route
 * a task exactly the way the orders list always has. Status decides the label,
 * tone, tab and action; the server re-checks every action anyway.
 */

/** Tone keys shared with `useApp().myBids` so both sources render identically. */
export type Tone = 'accent' | 'gold' | 'signal' | 'blue' | 'violet' | 'neutral';
/** 'view': the task's public page (a worker not on the task). 'manage': the customer's own task page. */
export type Act = 'compare' | 'quotes' | 'confirm' | 'review' | 'active' | 'start' | 'pay' | 'view' | 'manage' | null;

export type ViewRow = {
  taskId?: string;
  bucket?: number;
  state: string;
  tone: Tone;
  title: string;
  priceLabel: string;
  priceMinor: number;
  meta: string;
  act: Act;
  escrowLabel?: string;
  escrowMinor?: number;
  /** Whether withdrawing is still possible — the server checks this too. */
  cancellable?: boolean;
  who?: string;
  payMeta?: string;
  /** Hired and not paid yet, and it is not the customer's turn (lib/taskMoney payWait). */
  wait?: Exclude<PayWait, 'pay'>;
  /** The customer asked for changes: the worker's move. */
  changes?: boolean;
  /** An accepted find waiting for its payment: there is no work to start. */
  hunt?: boolean;
  /** The worker's offer did not become the job (someone else was picked, or the task closed): "Not accepted". */
  lost?: boolean;
  /** A customer's invite waiting for the worker's answer (lib/offerResults). */
  invited?: boolean;
};

export function toneDot(tone: Tone, colors: Theme['colors']): string {
  switch (tone) {
    case 'gold':
      return colors.gold;
    case 'signal':
      return colors.signal;
    case 'blue':
      return colors.blue;
    case 'violet':
      return colors.purple;
    case 'accent':
      return colors.accent;
    default:
      return colors.muted;
  }
}

export function toneInk(tone: Tone, colors: Theme['colors']): string {
  switch (tone) {
    case 'gold':
      return colors.goldInk;
    case 'signal':
      return colors.signalDeep;
    case 'blue':
      return colors.blueDeep;
    case 'violet':
      return colors.purple;
    case 'accent':
      return colors.accentDeep;
    default:
      return colors.muted;
  }
}

/** Bucket-index rule from the design: an explicit bucket wins, otherwise the
 * status text is classified per-mode. Mirrors `_design_source.jsx` lines 162-174. */
export function bucketOf(row: { bucket?: number; state: string }, worker: boolean): number {
  if (typeof row.bucket === 'number') return row.bucket;
  const s = row.state;
  if (worker) {
    if (/LISTING|QUOTES ON MY SERVICE/.test(s)) return 0;
    if (/ACCEPTED|ACTIVE|WORK DONE/.test(s)) return 1;
    if (/PENDING/.test(s)) return 2;
    return 3;
  }
  if (/OPEN|PENDING/.test(s)) return 0;
  if (/ACTIVE/.test(s)) return 1;
  return 2;
}

/** A task the signed-in user posted. Status decides label, tone, tab and tap. */
export function posterRow(task: Task, quoteCount = 0): ViewRow {
  const priceMinor = task.locked_minor ?? task.benchmark_minor;
  const base = {
    taskId: task.id,
    title: task.title,
    priceLabel: formatINR(priceMinor),
    priceMinor,
    // Once work is submitted it is a dispute, not a cancellation.
    cancellable: ['OPEN', 'LOCKED', 'TASK_STARTED', 'OVERDUE'].includes(task.status),
  };
  switch (task.status) {
    case 'OPEN':
      // A Hunt takes finds, not offers: they are on its own page.
      if (task.hunt_until) return { ...base, bucket: 0, state: 'OPEN', tone: 'blue', meta: 'Tap to see the finds', act: 'manage' };
      return {
        ...base,
        bucket: 0,
        state: quoteCount > 0 ? 'OPEN · ' + quoteCount + (quoteCount === 1 ? ' OFFER' : ' OFFERS') : 'OPEN',
        tone: 'blue',
        meta: liveRound(task) ? 'Tap to see your invites' : quoteCount > 0 ? 'Tap to compare and choose one' : 'Waiting for offers',
        act: 'compare',
      };
    case 'LOCKED':
      // "Escrow funded" used to be printed here unconditionally, which was a
      // claim the data did not support: a locked task with funded_at null has
      // had nothing collected, and the worker cannot start until it does. Nor is it the customer's turn while the
      // worker's UPI is missing or an accepted invite's payment is still being collected.
      if (payWait(task) === 'confirming')
        return { ...base, bucket: 0, state: 'PAYMENT BEING CONFIRMED', tone: 'gold', meta: 'Nothing more to pay', act: 'manage' };
      if (payWait(task) === 'upi' || payWait(task) === 'checking')
        return { ...base, bucket: 0, state: 'WAITING FOR THEIR UPI', tone: 'gold', meta: 'You can pay once the worker’s UPI or bank is ready', act: 'manage' };
      if (task.hunt_until)
        return task.funded_at
          ? { ...base, bucket: 0, state: 'PAID · OPEN THE FIND', tone: 'accent', meta: 'Tap to open the find', act: 'active' }
          : { ...base, bucket: 0, state: 'WAITING FOR YOUR PAYMENT', tone: 'signal', meta: 'Pay to open the find', act: 'pay' };
      return task.funded_at
        ? { ...base, bucket: 0, state: 'PAID · WORKER STARTS NEXT', tone: 'accent', meta: 'Paid · worker starts next', act: 'manage' }
        : { ...base, bucket: 0, state: 'WAITING FOR YOUR PAYMENT', tone: 'signal', meta: 'Pay so the worker can start', act: 'pay' };
    case 'TASK_STARTED':
      return { ...base, bucket: 1, state: 'ACTIVE · TIMER RUNNING', tone: 'gold', meta: 'Work is underway', act: 'active' };
    case 'OVERDUE':
      return { ...base, bucket: 1, state: 'OVERDUE', tone: 'signal', meta: 'Past the agreed time', act: 'active' };
    case 'WORK_DONE':
      return { ...base, bucket: 1, state: 'MARKED DONE · REVIEW THE PROOF', tone: 'gold', meta: 'Tap to see the proof and release', act: 'active' };
    case 'REVISION_REQUESTED':
      return { ...base, bucket: 1, state: 'CHANGES ASKED', tone: 'blue', meta: 'Waiting for the worker to send it again', act: 'active' };
    case 'COMPLETED':
    case 'AUTO_COMPLETED':
      // What was paid (offer + service fee), the figure the card and the review screen both show.
      return { ...base, bucket: 2, state: 'DONE · PAID', tone: 'accent', meta: 'Tap to review the worker', act: 'review', escrowLabel: formatINR(task.funded_minor ?? posterEscrowCharge(priceMinor)) };
    default:
      return { ...base, bucket: 2, state: String(task.status), tone: 'neutral', meta: '', act: 'manage' };
  }
}

/** A quote this worker sent that hasn't been locked yet. */
export function workerBidRow(bid: Bid & { tasks: Task | null; invited?: boolean; invite_minor?: number | null }): ViewRow {
  // Once the poster has locked a worker -- this one or another -- the offer can
  // no longer be changed, so it leaves the Offers tab instead of inviting an edit.
  if (bid.is_locked || (bid.tasks && bid.tasks.status !== 'OPEN')) {
    // A request the customer cancelled before picking anyone is not "chose another worker" (sweep 2 Dec).
    const cancelled = !bid.is_locked && bid.tasks?.status === 'CANCELLED';
    return {
      taskId: bid.task_id,
      bucket: 3,
      state: bid.is_locked ? 'OFFER ACCEPTED' : cancelled ? 'CLOSED' : 'NOT SELECTED',
      tone: 'neutral',
      title: bid.tasks?.title ?? 'Task',
      priceLabel: formatINR(bid.price_minor),
      priceMinor: bid.price_minor,
      ...(bid.is_locked ? {} : { lost: true }),
      meta: bid.is_locked
        ? 'The customer accepted this offer'
        : cancelled
          ? 'The customer closed this task'
          : 'The customer chose another worker',
      act: 'view',
    };
  }
  // A customer paid once and invited several offers: the first invited worker to accept gets the task. Waiting for me.
  if (bid.invited) {
    const price = bid.invite_minor ?? bid.price_minor;
    return {
      taskId: bid.task_id,
      bucket: 2,
      state: 'INVITED',
      tone: 'accent',
      title: bid.tasks?.title ?? 'Task',
      priceLabel: formatINR(price),
      priceMinor: price,
      meta: 'The customer invited you. The first to accept gets the task.',
      act: 'view',
      invited: true,
    };
  }
  return {
    taskId: bid.task_id,
    bucket: 2,
    state: 'PENDING',
    tone: 'blue',
    title: bid.tasks?.title ?? 'Task',
    priceLabel: formatINR(bid.price_minor),
    priceMinor: bid.price_minor,
    meta: 'Offer sent · waiting for the customer',
    act: 'view',
  };
}

/**
 * The worker's whole list: their hires, then the offers no hire came from. A hire is priced at the worker's own
 * offer when the task no longer carries one (it went back to offers): the hold amount it fell back to includes
 * the customer's fee, so a ₹100 offer read ₹103 (sweep 2 Dec).
 */
export function workerRows(
  assignments: (Assignment & { tasks: Task | null; bids?: { price_minor: number } | null })[],
  bids: (Bid & { tasks: Task | null; hired?: boolean; invited?: boolean; invite_minor?: number | null })[],
): ViewRow[] {
  // A hire that ended while the task went back to offers: an offer still in is live again and shows instead.
  const live = new Set(bids.filter((b) => !b.is_locked && b.tasks?.status === 'OPEN').map((b) => b.task_id));
  const hires = assignments.filter((a) => !(a.status === 'refunded' && a.tasks?.status === 'OPEN' && live.has(a.task_id)));
  const assigned = new Set(hires.map((a) => a.task_id));
  const offered = new Map(bids.map((b) => [b.id, b.price_minor]));
  return [
    // A paged hire brings its own offer price, and a paged offer says when a hire not yet loaded covers it.
    ...hires.map((a) => workerAssignmentRow(a, offered.get(a.bid_id) ?? a.bids?.price_minor)),
    ...bids.filter((b) => !assigned.has(b.task_id) && !b.hired).map(workerBidRow),
  ];
}

/** A task this worker was picked for. `offerMinor` is the worker's own offer, when known. */
export function workerAssignmentRow(a: Assignment & { tasks: Task | null }, offerMinor?: number): ViewRow {
  const task = a.tasks;
  const priceMinor = task?.locked_minor ?? offerMinor ?? a.escrow_minor;
  const base = {
    taskId: a.task_id,
    title: task?.title ?? 'Task',
    priceLabel: formatINR(priceMinor),
    priceMinor,
    escrowMinor: a.escrow_minor,
    cancellable:
      (a.status === 'assigned' || a.status === 'started') &&
      (task?.status === 'LOCKED' || task?.status === 'TASK_STARTED' || task?.status === 'OVERDUE'),
  };
  // A cancelled job sets the hire to 'refunded' too (cancel_task), so the task's own status is read first:
  // "Another worker started first" was shown for a job the customer cancelled (sweep 2 Dec).
  if (task?.status === 'CANCELLED') {
    const forTime = settledMoney(task.money)?.workerMinor ?? 0;
    const meta = !task.money ? 'This task was cancelled. Any pay for your time shows in Wallet.' : forTime > 0 ? `This task was cancelled. ${formatINR(forTime)} is yours for your time.` : 'This task was cancelled.';
    return { ...base, bucket: 3, state: 'CANCELLED', tone: 'neutral', meta, act: 'active' };
  }
  if (a.status === 'refunded') {
    // Taken off a job that went back to offers (the worker stepped back, or the customer dropped an unpaid hire).
    if (task?.status === 'OPEN')
      return { ...base, bucket: 3, state: 'NO LONGER HIRED', tone: 'neutral', meta: task.hunt_until ? 'The customer is choosing again' : 'This task went back to offers', act: 'view' };
    return { ...base, bucket: 3, state: 'NOT SELECTED', tone: 'neutral', meta: 'Another worker started first', act: 'view', lost: true };
  }
  if (a.status === 'released' || task?.status === 'COMPLETED' || task?.status === 'AUTO_COMPLETED')
    return { ...base, bucket: 3, state: 'DONE · PAID', tone: 'accent', meta: 'Earnings on the way', act: 'active' };
  // A dispute keeps the hire 'started'; it read "ACTIVE · TIMER RUNNING" before.
  if (task?.status === 'DISPUTED')
    return { ...base, bucket: 1, state: 'IN REVIEW · TASKDROP TEAM', tone: 'signal', meta: 'A problem was reported. Our team is looking at it.', act: 'active' };
  if (task?.status === 'REVISION_REQUESTED')
    return { ...base, bucket: 1, state: 'WORK DONE · WAITING FOR CUSTOMER', tone: 'gold', meta: 'The customer asked for changes. Fix it and send it again.', act: 'active', changes: true };
  if (task?.status === 'WORK_DONE')
    return { ...base, bucket: 1, state: 'WORK DONE · WAITING FOR CUSTOMER', tone: 'gold', meta: 'Customer confirms next', act: 'active' };
  if (task?.status === 'TASK_STARTED' || task?.status === 'OVERDUE' || a.status === 'started')
    return { ...base, bucket: 1, state: 'ACTIVE · TIMER RUNNING', tone: 'gold', meta: 'Task started · timer running', act: 'active' };
  // Sliding to start now fails server-side on an unfunded task, so say so here
  // rather than letting someone swipe into a refusal.
  if (!task?.funded_at) {
    const wait = payWait(task);
    const meta = { pay: 'The customer has not paid yet', upi: 'The customer can pay once you add your UPI or bank', checking: 'Your UPI or bank is being checked', confirming: 'The payment is being confirmed' }[wait ?? 'pay'];
    return { ...base, bucket: 1, state: 'WAITING ON PAYMENT', tone: 'gold', meta, act: 'active', ...(wait && wait !== 'pay' ? { wait } : {}), ...(task?.hunt_until ? { hunt: true } : {}) };
  }
  // The payment opens the find by itself: the finder has nothing to start.
  if (task.hunt_until) return { ...base, bucket: 1, state: 'WORK DONE · WAITING FOR CUSTOMER', tone: 'gold', meta: 'Paid · the customer opens your find next', act: 'active' };
  return { ...base, bucket: 1, state: 'ACCEPTED · SWIPE TO START', tone: 'accent', meta: 'Paid · you can start now', act: 'start' };
}

/** Statuses where the live tracker, not the overview, is what the poster needs. */
const TRACKED = ['TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED'];

/**
 * Open one of my posted tasks from a list. Work underway, or waiting on my
 * review, goes straight to the tracker -- that is the screen with the thing to
 * do on it. Everything else opens the task's overview.
 */
export function openPostedTask(
  task: Pick<Task, 'id' | 'status' | 'title' | 'locked_minor' | 'benchmark_minor'>,
  go: (s: ScreenName, p?: NavParams) => void,
  opts?: { offers?: boolean },
): void {
  if (TRACKED.includes(task.status)) {
    return go('active', { taskId: task.id, title: task.title, priceMinor: task.locked_minor ?? task.benchmark_minor });
  }
  // An open post with offers lands straight on the Worker offers tab.
  go('taskManage', opts?.offers && task.status === 'OPEN' ? { taskId: task.id, tab: 'offers' } : { taskId: task.id });
}

/** Open a row: the same switch OrdersScreen always used. */
export function openRow(
  row: ViewRow,
  ctx: {
    go: (s: ScreenName, p?: NavParams) => void;
    flash: (m: string) => void;
    setOpenTask: (t: TaskCtx | null) => void;
  },
): void {
  const { go, flash, setOpenTask } = ctx;
  const task: TaskCtx = { title: row.title, price: row.priceLabel };
  const p = {
    title: row.title,
    priceMinor: row.priceMinor,
    taskId: row.taskId,
    escrowMinor: row.escrowMinor,
    payMeta: row.payMeta ?? row.priceLabel,
  };
  setOpenTask(task);
  switch (row.act) {
    case 'pay':
      return go('escrow', { ...p, priceMinor: row.priceMinor, escrowMinor: row.escrowMinor });
    case 'compare':
      return go('compare', p);
    case 'quotes':
      return go('myQuotes', p);
    case 'confirm':
      return go('confirm', p);
    case 'review':
      // Only the customer's rows have this act.
      return go('review', { ...p, side: 'hire', price: row.escrowLabel ?? row.priceLabel });
    case 'active':
      return go('active', p);
    case 'view':
      return go('taskDetail', { taskId: row.taskId });
    case 'manage':
      return go('taskManage', { taskId: row.taskId });
    case 'start':
      // The row's own state says it has not started; two tasks can share a title, so the title never decides.
      return go('swipe', p);
    default:
      return flash(`${row.title} · ${row.priceLabel}`);
  }
}
