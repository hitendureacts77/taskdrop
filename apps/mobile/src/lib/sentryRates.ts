/**
 * How much of a phone's session Sentry watches (review C12).
 *
 * Session replay costs battery and frames on a cheap phone, and "replay on error" is not free: with any
 * on-error rate above 0 the native recorder keeps a rolling buffer for the whole session. So the on-error
 * share is decided here, once per app start: a chosen session buffers every error, the others record
 * nothing. A build can raise either share with EXPO_PUBLIC_SENTRY_REPLAY_RATE (whole sessions; the
 * preview builds set 1) and EXPO_PUBLIC_SENTRY_ERROR_REPLAY_RATE (sessions that buffer for errors).
 */

/** Share of sessions recorded whole. */
export const REPLAY_SESSION_RATE = 0.05;
/** Share of sessions that keep the rolling buffer, so an error in them comes with its replay. */
export const REPLAY_ERROR_RATE = 0.2;
/** Of the traced sessions (10%), the share that also records where the time went. */
export const PROFILE_RATE = 0.1;

/** A rate from the build's environment, or the default when it is missing or not a number from 0 to 1. */
export function rateFrom(raw: string | undefined, fallback: number): number {
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : fallback;
}

/** The two replay rates Sentry is started with. `roll` is a number from 0 to 1, fresh for each start. */
export function replayRates(
  sessionRaw: string | undefined,
  errorRaw: string | undefined,
  roll: number,
): { replaysSessionSampleRate: number; replaysOnErrorSampleRate: number } {
  return {
    replaysSessionSampleRate: rateFrom(sessionRaw, REPLAY_SESSION_RATE),
    replaysOnErrorSampleRate: roll < rateFrom(errorRaw, REPLAY_ERROR_RATE) ? 1 : 0,
  };
}
