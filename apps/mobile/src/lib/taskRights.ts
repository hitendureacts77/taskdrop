/**
 * What the people on a hired task may do, the same rules the database enforces (open_dispute and set_task_due,
 * migration 331), so a button never shows for something the server refuses. Pure, tested from Node.
 */

type RightsTask = { status: string; due_at?: string | null; started_at?: string | null };

/** A started task with no date never turns OVERDUE: after this long with nothing sent the customer may report it. */
export const SILENT_DAYS = 3;

/** May this person report a problem now? Before the work is sent, the customer waits for the date (or 3 days). */
export function canReportTask(viewer: 'poster' | 'worker', task: RightsTask, now: number): boolean {
  if (task.status === 'WORK_DONE' || task.status === 'REVISION_REQUESTED' || task.status === 'OVERDUE') return true;
  if (task.status !== 'TASK_STARTED') return false;
  if (viewer === 'worker') return true;
  return !task.due_at && Boolean(task.started_at) && Date.parse(task.started_at as string) < now - SILENT_DAYS * 86_400_000;
}

/** May the customer move the agreed date later? Only once someone is hired, and only when there is a date. */
export function canGiveMoreTime(task: RightsTask): boolean {
  return Boolean(task.due_at) && ['LOCKED', 'TASK_STARTED', 'OVERDUE', 'REVISION_REQUESTED'].includes(task.status);
}

/** The date the "Give more time" sheet opens on: a day after the agreed one, or a day from now if that has passed. */
export function moreTimeStart(task: RightsTask, now: number): Date {
  return new Date(Math.max(now, task.due_at ? Date.parse(task.due_at) : now) + 86_400_000);
}
