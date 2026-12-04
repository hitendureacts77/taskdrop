/**
 * How long a job has left, or how late it is, in days / hours / minutes (owner video notes, 4 Dec 2026, V10).
 *
 * The job page used to count "383:47:11" (hours past the deadline) and the My Work card "407:46:14" (hours
 * since the work started) for the same task. Both now ask this one pure formatter, from the same deadline:
 *
 *   job page   "1d 23h 4m"  + "Submit by Sun, 6 Dec, 9:03 am"
 *              "Overdue by 15d 23h 47m · was due Sun, 6 Dec, 9:03 am"
 *              "Working for 2d 4h"                      (no deadline at all)
 *   card       "Submit by Sun, 6 Dec, 9:03 am · 1d 23h left"   /   "overdue by 3d"
 *
 * Seconds show only in the last hour. No React Native imports, so it is tested from Node.
 */

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Sun, 6 Dec, 9:03 am" in the device's time zone. */
export function whenText(ms: number): string {
  const d = new Date(ms);
  const h24 = d.getHours();
  const h = h24 % 12 === 0 ? 12 : h24 % 12;
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}, ${h}:${m} ${h24 < 12 ? 'am' : 'pm'}`;
}

function parts(ms: number) {
  const s = Math.max(0, Math.floor(Math.abs(ms) / 1000));
  return { d: Math.floor(s / 86400), h: Math.floor((s % 86400) / 3600), m: Math.floor((s % 3600) / 60), s: s % 60 };
}

/** "15d 23h 47m", "4h 5m", "12m 30s" (seconds only under an hour, when asked for), "40s". */
export function spanText(ms: number, withSeconds = false): string {
  const { d, h, m, s } = parts(ms);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  if (!withSeconds) return `${m}m`;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

/** The two biggest units: "1d 23h", "3d", "4h 5m", "12m", "1m" (never "0m"). */
export function shortSpan(ms: number): string {
  const { d, h, m } = parts(ms);
  if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${Math.max(1, m)}m`;
}

type TaskTimes = { due_at?: string | null; started_at?: string | null; time_limit_minutes?: number | null };

/**
 * When the work must be sent: the task's date, or (a task with no date) the start plus the hours the worker
 * agreed. Null when there is neither, or the task has not started and has no date.
 */
export function jobDeadline(task: TaskTimes | null | undefined): number | null {
  if (!task) return null;
  if (task.due_at) {
    const due = new Date(task.due_at).getTime();
    if (!Number.isNaN(due)) return due;
  }
  const started = task.started_at ? new Date(task.started_at).getTime() : NaN;
  if (Number.isNaN(started) || !task.time_limit_minutes || task.time_limit_minutes <= 0) return null;
  return started + task.time_limit_minutes * 60_000;
}

export type JobClock =
  | { kind: 'left'; ms: number; due: number }
  | { kind: 'overdue'; ms: number; due: number }
  | { kind: 'working'; ms: number }
  | { kind: 'none' };

/**
 * Where the clock stands at `now` (or, once the work was sent, frozen at `doneAt`): time left before the
 * deadline, time past it, or (no deadline) time since the work started.
 */
export function jobClock({ deadline, startedAt, now, doneAt }: { deadline: number | null; startedAt: number | null; now: number; doneAt?: number | null }): JobClock {
  const at = doneAt ?? now;
  if (deadline !== null) {
    const ms = deadline - at;
    return ms >= 0 ? { kind: 'left', ms, due: deadline } : { kind: 'overdue', ms: -ms, due: deadline };
  }
  if (startedAt !== null) return { kind: 'working', ms: Math.max(0, at - startedAt) };
  return { kind: 'none' };
}

/** The big number on the job page: "1d 23h 4m", "45m 12s". Empty when there is no clock. */
export function clockBig(c: JobClock): string {
  return c.kind === 'none' ? '' : spanText(c.ms, c.kind === 'left');
}

/** The line under it: "Submit by …", "Overdue by … · was due …", "Working for …". */
export function clockLine(c: JobClock): string {
  if (c.kind === 'left') return `Submit by ${whenText(c.due)}`;
  if (c.kind === 'overdue') return `Overdue by ${spanText(c.ms)} · was due ${whenText(c.due)}`;
  if (c.kind === 'working') return `Working for ${shortSpan(c.ms)}`;
  return '';
}

/** One sentence for the poster's banner and screen readers: "1d 23h 4m left, submit by …". */
export function clockSentence(c: JobClock): string {
  if (c.kind === 'left') return `${spanText(c.ms)} left · submit by ${whenText(c.due)}`;
  return clockLine(c);
}

/** The My Work card's date line, as bold/plain pieces: "Submit by Sun, 6 Dec, 9:03 am · 1d 23h left". */
export function clockBits(c: JobClock): { t: string; b?: boolean }[] {
  if (c.kind === 'left') return [{ t: 'Submit by ' }, { t: whenText(c.due), b: true }, { t: ' · ' }, { t: `${shortSpan(c.ms)} left`, b: true }];
  if (c.kind === 'overdue') return [{ t: 'Overdue by ' }, { t: shortSpan(c.ms), b: true }, { t: ` · was due ${whenText(c.due)}` }];
  if (c.kind === 'working') return [{ t: 'Working for ' }, { t: shortSpan(c.ms), b: true }];
  return [];
}
