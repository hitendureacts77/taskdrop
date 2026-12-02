/**
 * A code that never reached the phone (review F4, 30 Nov 2026). The send path writes the new code, the
 * 60-second wait and the per-number count before calling the SMS provider. When the provider fails, the person
 * got nothing, so this gives back what that send took:
 * - the per-number count (one of five per hour) goes back to what it was;
 * - the code and its expiry go back to the earlier one, so a code that did arrive before still works;
 * - the 60-second wait shrinks to a short pause (FAILED_SEND_PAUSE_SEC). The pause is kept on purpose: a number
 *   the provider always refuses must not become a free loop. The per-address, per-device and daily caps are
 *   not touched here and still count every try.
 *
 * Pure: the caller writes the patch only where the row still holds this send's code and time, so a send that
 * succeeded in the meantime is never undone.
 */

export const FAILED_SEND_PAUSE_SEC = 10;

export type PriorCodeRow = {
  code: string | null;
  expires_at: string | null;
  sends_in_window: number;
  window_started_at: string;
  last_sent_at: string | null;
};

export type UndoPatch = {
  code?: string;
  expires_at?: string;
  sends_in_window: number;
  last_sent_at: string;
};

/**
 * @param prior    the row before this send, or null when there was none
 * @param fresh    whether `prior` was inside the current window (the send then added one to its count)
 * @param now      ms since epoch at the time of the send
 * @param cooldownSec the normal wait between sends
 */
export function undoFailedSend(prior: PriorCodeRow | null, fresh: boolean, now: number, cooldownSec: number): UndoPatch {
  // last_sent_at set so that exactly FAILED_SEND_PAUSE_SEC of the normal wait is left.
  const pauseFrom = new Date(now - Math.max(0, cooldownSec - FAILED_SEND_PAUSE_SEC) * 1000).toISOString();
  const patch: UndoPatch = {
    // Not fresh: the send opened a new window with a count of 1; giving it back leaves 0.
    sends_in_window: fresh && prior ? Math.max(0, prior.sends_in_window) : 0,
    last_sent_at: pauseFrom,
  };
  // Only a code that is still valid is worth restoring; an expired one would only fail the person later.
  if (prior?.code && prior.expires_at && new Date(prior.expires_at).getTime() > now) {
    patch.code = prior.code;
    patch.expires_at = prior.expires_at;
  }
  return patch;
}
