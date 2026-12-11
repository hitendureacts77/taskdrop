export const WHEN_OPTIONS = [
  { key: 'now', label: 'Right now', hours: 2 },
  { key: 'today', label: 'Today', hours: 0 },
  { key: 'tomorrow', label: 'Tomorrow', hours: 0 },
  { key: '2days', label: '2 days', hours: 48 },
  { key: 'weekend', label: 'This weekend', hours: 0 },
  { key: 'week', label: 'This week', hours: 24 * 7 },
] as const;
export type WhenKey = (typeof WHEN_OPTIONS)[number]['key'];

/** The due time for a "when" choice. "Today" means by 9 pm, or in 3 hours if later. */
export function dueFor(key: WhenKey, from = new Date()): Date {
  if (key === 'today') {
    const ninePm = new Date(from);
    ninePm.setHours(21, 0, 0, 0);
    const soonest = new Date(from.getTime() + 3 * 3600000);
    return ninePm > soonest ? ninePm : soonest;
  }
  if (key === 'tomorrow') {
    // The next calendar day by 9 pm, whatever the clock says now (12 Dec: 2:11 AM "tomorrow" is the 13th, not now + 48 h).
    const end = new Date(from);
    end.setDate(end.getDate() + 1);
    end.setHours(21, 0, 0, 0);
    return end;
  }
  if (key === 'weekend') {
    // Sunday 9 pm of this weekend (Sunday itself counts); past that, in 3 hours.
    const end = new Date(from);
    end.setDate(end.getDate() + ((7 - end.getDay()) % 7));
    end.setHours(21, 0, 0, 0);
    const soonest = new Date(from.getTime() + 3 * 3600000);
    return end > soonest ? end : soonest;
  }
  const opt = WHEN_OPTIONS.find((o) => o.key === key)!;
  return new Date(from.getTime() + opt.hours * 3600000);
}

/**
 * The date a post goes out with, worked out at the moment Post is tapped (poster bug hunt): "Right now" picked
 * and left on Review for two hours used to send a time already past, which the server refuses. null = an open
 * task. A date the poster picked by hand stays exactly as picked; `pickedHasPassed` says when it no longer works.
 */
export function postingDue(key: WhenKey | 'custom' | 'open', custom: Date | null, now = new Date()): Date | null {
  if (key === 'open') return null;
  if (key === 'custom') return custom ?? dueFor('week', now);
  return dueFor(key, now);
}

/** A hand-picked date that is already behind us (the server allows 5 minutes of clock difference, this allows none). */
export function pickedHasPassed(due: Date | null, now = new Date()): boolean {
  return due !== null && due.getTime() <= now.getTime();
}
