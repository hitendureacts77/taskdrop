/**
 * Find work with no jobs at all in the area (review I14, 30 Nov 2026): say so plainly and give one real next
 * step, instead of "No tasks match these filters" when no filter is on. No promise of an alert we do not send:
 * there is no "new job near you" notification yet, so the copy only points at things that work today.
 */
export type EmptyFeedNext = { title: string; body: string; action: { label: string; km: number } | null };

export function emptyFeedNext(s: { km: number; widerKm: number; located: boolean }): EmptyFeedNext {
  const title = 'No open tasks near you yet';
  if (s.located && s.km < s.widerKm) {
    return {
      title,
      body: `Nothing within ${s.km} km right now. New tasks come in all the time, and online tasks can be done from anywhere.`,
      action: { label: `Look within ${s.widerKm} km`, km: s.widerKm },
    };
  }
  return {
    title,
    body: 'New tasks come in all the time, and online tasks can be done from anywhere. Check back soon.',
    action: null,
  };
}
