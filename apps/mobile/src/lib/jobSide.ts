/**
 * Which side of a job the caller is on, and when a written proof still has to be sent.
 * Kept apart from ActiveScreen so the rules can be tested without rendering it.
 */

/**
 * True when the caller is the helper on this job. Decided by the job (the caller is not its poster), not by the
 * Hire/Earn switch: a helper can open their job from a chat or a link while the switch says Hire. Until the job has
 * loaded (or when nobody is signed in) the switch is the only clue there is.
 */
export function isWorkerSide(
  task: { poster_id: string } | null | undefined,
  userId: string | null | undefined,
  mode: 'poster' | 'worker',
): boolean {
  if (task && userId) return task.poster_id !== userId;
  return mode === 'worker';
}

/**
 * What a sent proof said, so a retry of "done" can tell whether the proof changed since it went in. Two equal keys
 * mean the same proof: same job, same words, same files in the same order.
 */
export function proofKey(taskId: string, summary: string, files: readonly { path: string; label?: string }[]): string {
  return JSON.stringify([taskId, summary, files.map((f) => [f.path, f.label ?? null])]);
}
