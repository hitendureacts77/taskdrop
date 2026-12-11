import type { BoardTask } from './status.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { dayMonth } from './timeWords.ts';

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

