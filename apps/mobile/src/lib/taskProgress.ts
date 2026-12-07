/**
 * Where a hired task stands, as the customer's task page draws it (owner video notes, 4 Dec 2026, V06 + V07):
 * the activity timeline in life-cycle order, the work tracker (Hired -> Paid and held -> Work started ->
 * Work sent -> Approved and paid) and the report stepper (Reported -> TaskDrop is reviewing -> Decision).
 * Pure, tested in Node (taskProgress.test.ts). The words only repeat what the server does: the money is held
 * once paid, an unreviewed delivery is approved automatically at auto_complete_at, and only TaskDrop's team
 * decides a reported problem (admin_resolve_dispute: the worker is paid, or the customer gets the money back).
 */

// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { clockBits, jobClock, jobDeadline, whenText } from './jobClock.ts';

/** The life-cycle stages, in the order they happen. Time sorts only within one stage (seeded data has odd times). */
export const TIMELINE_STAGES = ['created', 'offer', 'accepted', 'paid', 'started', 'submitted', 'reported', 'end'] as const;
export type TimelineStage = (typeof TIMELINE_STAGES)[number];

export type TimelineItem = { at: string | null | undefined; stage: TimelineStage };

function ms(at: string | null | undefined): number {
  const n = at ? new Date(at).getTime() : NaN;
  return Number.isNaN(n) ? 0 : n;
}

/** Oldest first, top to bottom: Task created, the offers by time, accepted, paid, started, submitted, then the end. */
export function orderTimeline<T extends TimelineItem>(items: readonly T[]): T[] {
  const rank = (s: TimelineStage) => TIMELINE_STAGES.indexOf(s);
  return items
    .map((it, i) => ({ it, i }))
    .sort((a, b) => rank(a.it.stage) - rank(b.it.stage) || ms(a.it.at) - ms(b.it.at) || a.i - b.i)
    .map((x) => x.it);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Sun, 6 Dec, 9:03 am": the shared formatter (lib/jobClock.ts), so every screen writes a time the same way. */
export function dayTime(d: Date): string {
  return whenText(d.getTime());
}

/** "6 Dec" for the small dates beside each step. */
export function dayShort(d: Date): string {
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export type TrackTask = {
  status: string;
  funded_at?: string | null;
  started_at?: string | null;
  work_done_at?: string | null;
  completed_at?: string | null;
  due_at?: string | null;
  auto_complete_at?: string | null;
  /** Set on a Hunt: the find is the work, and the payment opens it. */
  hunt_until?: string | null;
};

export type TrackStep = { key: string; label: string; at: string | null; state: 'done' | 'now' | 'next' };

/** Statuses that get the work tracker on the customer's task page (a reported task gets the report card). */
export const TRACK_STATUSES = ['LOCKED', 'TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED', 'COMPLETED', 'AUTO_COMPLETED'];

export function showsWorkTracker(status: string): boolean {
  return TRACK_STATUSES.includes(status);
}

/** The five steps with their dates; the first one not reached yet is "now" (none once approved). */
export function workTrackSteps(task: TrackTask, hiredAt: string | null | undefined): TrackStep[] {
  const approved = task.status === 'COMPLETED' || task.status === 'AUTO_COMPLETED';
  const raw: { key: string; label: string; at: string | null; done: boolean }[] = [
    { key: 'hired', label: 'Hired', at: hiredAt ?? null, done: true },
    { key: 'paid', label: 'Paid and held', at: task.funded_at ?? null, done: Boolean(task.funded_at) },
    { key: 'started', label: 'Work started', at: task.started_at ?? null, done: Boolean(task.started_at) },
    // Asked for changes: the work goes back, so "Work sent" is the step in progress again.
    { key: 'sent', label: 'Work sent', at: task.work_done_at ?? null, done: Boolean(task.work_done_at) && task.status !== 'REVISION_REQUESTED' },
    { key: 'approved', label: 'Approved and paid', at: approved ? task.completed_at ?? null : null, done: approved },
  ];
  if (task.hunt_until) {
    raw[0]!.label = 'Find accepted';
    raw[2]!.label = 'Find opened';
    raw.splice(3, 1);
  }
  // A later step can only be done if the earlier ones are (old rows may lack a date): fill forward from the last done.
  let last = -1;
  raw.forEach((s, i) => {
    if (s.done) last = i;
  });
  if (task.status === 'REVISION_REQUESTED') last = Math.min(last, 2);
  return raw.map((s, i) => ({
    key: s.key,
    label: s.label,
    at: i <= last ? s.at : null,
    state: i <= last ? 'done' : i === last + 1 ? 'now' : 'next',
  }));
}

/**
 * One plain line: only what the rest of the task page does not already say (owner, 4 Dec 2026: each fact once a
 * screen). The status chip, the steps above ("Paid and held", "Work started", "Approved and paid"), the deadline
 * line and the bottom button ("Pay ₹X now", "Review the work and release") are not repeated. Empty when nothing
 * is left to add, and the box is then left out.
 */
export function workNowLine(task: TrackTask, name: string, x: { autoDays: number }): string {
  // "the worker" when the name is unknown: capitalised where it starts a sentence.
  const Name = name ? name.charAt(0).toUpperCase() + name.slice(1) : name;
  if (task.hunt_until && task.status === 'LOCKED') return task.funded_at ? 'Your find is ready to open.' : 'The find opens once you pay.';
  const or = task.hunt_until ? 'report a problem' : 'ask for changes';
  switch (task.status) {
    case 'LOCKED':
      return task.funded_at ? 'Phone numbers are shared once the work starts.' : 'Nobody starts until your money is held.';
    case 'TASK_STARTED':
      return 'You will get a notification when the work is sent.';
    case 'OVERDUE':
      return `Message ${name} to check in. The task menu has Give more time and Report a problem.`;
    case 'WORK_DONE':
      return task.auto_complete_at
        ? `If you do not approve or ${or} by ${dayTime(new Date(task.auto_complete_at))}, it is approved automatically and ${name} is paid.`
        : `If you do not approve or ${or} within ${x.autoDays} days, it is approved automatically and ${name} is paid.`;
    case 'REVISION_REQUESTED':
      return `${Name} will send the work again.`;
    case 'AUTO_COMPLETED':
      return `Approved automatically after the ${x.autoDays}-day check window.`;
    default:
      return '';
  }
}

/** The deadline line for work not sent yet: "Submit by …" with what is left, or how late it is. Null when none. */
export function workDeadline(task: TrackTask, now: number): { text: string; late: boolean } | null {
  if (!['LOCKED', 'TASK_STARTED', 'OVERDUE', 'REVISION_REQUESTED'].includes(task.status)) return null;
  if (task.hunt_until) return null;
  // The same deadline and words as the worker's My Work card and job page (lib/jobClock.ts, V10).
  const deadline = jobDeadline(task);
  if (deadline === null) return null;
  const c = jobClock({ deadline, startedAt: null, now });
  return { text: clockBits(c).map((b) => b.t).join(''), late: c.kind === 'overdue' || task.status === 'OVERDUE' };
}

/** The report card's three steps and what has happened. `outcome` is read from the task's status after a decision. */
export type ReportOutcome = 'open' | 'worker' | 'customer';

export function reportOutcome(status: string): ReportOutcome {
  if (status === 'DISPUTED') return 'open';
  if (status === 'COMPLETED' || status === 'AUTO_COMPLETED') return 'worker';
  return 'customer';
}

export function reportSteps(outcome: ReportOutcome): { label: string; state: 'done' | 'now' | 'next' }[] {
  const decided = outcome !== 'open';
  return [
    { label: 'Reported', state: 'done' },
    { label: 'TaskDrop is reviewing', state: decided ? 'done' : 'now' },
    { label: 'Decision', state: decided ? 'done' : 'next' },
  ];
}
