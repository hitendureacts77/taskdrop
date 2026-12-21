/** "1 hr", "2 hrs": the time an offer says it needs, never less than one hour and never "1 hrs". */
export function hoursLabel(minutes: number): string {
  const h = Math.max(1, Math.round((Number(minutes) || 0) / 60));
  return h + (h === 1 ? ' hr' : ' hrs');
}

/** What the app sends when a worker gives no time (the server needs a number). It is never a promise. */
export const NO_TIME_GIVEN_MINUTES = 240;

/**
 * The time a worker gave on an offer, or null when they gave none (task 1.42). A worker who really chose 4 hours also
 * has the "Estimated time" line in the message, where the message can be read.
 */
export function offerTimeLabel(minutes: number, message?: string | null): string | null {
  if (minutes === NO_TIME_GIVEN_MINUTES && !/^Estimated time: 4 hours?$/m.test(message ?? '')) return null;
  return hoursLabel(minutes);
}
