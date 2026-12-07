/**
 * The quiet line on a worker's profile: how often they left a task after starting it (migration 340; owner, 7 Dec 2026:
 * no fine, just a count customers can see). Null at zero, and when the server does not send the number yet.
 */
export function leftTasksLine(count: number | null | undefined): string | null {
  if (typeof count !== 'number' || !(count >= 1)) return null;
  return `Left ${count} ${count === 1 ? 'task' : 'tasks'} after starting`;
}
