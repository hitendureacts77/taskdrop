/**
 * A person's experience in one short line: their rating and the tasks they finished ("★ 4.8 (12) · 14 tasks done").
 * The owner's choice of 19 Dec 2026, in place of a "verified" mark. `done` is null when the number did not load; it is
 * then left out, never shown as 0.
 */
export function experienceLine(ratingAvg: number | string | null | undefined, ratingCount: number | null | undefined, done: number | null | undefined): string {
  const parts: string[] = [];
  if ((ratingCount ?? 0) > 0) parts.push(`★ ${Number(ratingAvg ?? 0).toFixed(1)} (${ratingCount})`);
  if ((done ?? 0) > 0) parts.push(`${done} ${done === 1 ? 'task' : 'tasks'} done`);
  return parts.length > 0 ? parts.join(' · ') : 'New worker';
}
