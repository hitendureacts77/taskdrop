const ENDED = ['OPEN', 'COMPLETED', 'AUTO_COMPLETED', 'CANCELLED'];

/**
 * What blocking does to a task the two people have together, said where "Also block" is ticked. Blocking stops
 * messages and calls only: a hire, its time limits and its held money go on. `status` is that task's status when the
 * screen knows it; without one (a profile) the line says "if".
 */
export function blockWarning(status?: string | null): string {
  const rest = 'messages and calls stop, but the task and any held money go on.';
  const offers = 'Your private chat leaves Messages, and offers between you on open tasks are removed. A group chat stays.';
  return status && !ENDED.includes(status)
    ? `You have a task together now. If you block them, ${rest} Cancel the task or report a problem on it to stop it. ${offers}`
    : `If you have a task together, ${rest} ${offers}`;
}
