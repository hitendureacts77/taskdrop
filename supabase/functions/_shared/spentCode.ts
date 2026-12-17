/**
 * A code that may no longer be used because it is past its time (account sweep, 2 Dec 2026). A code whose tries are used
 * up stays as it is since migration 412: the tries of one side end, the other side's do not.
 *
 * These paths used to delete the person's auth_codes row. That row also holds this number's send count and the
 * 60-second wait, so deleting it gave both back: five wrong guesses, then a new code at once, as often as the
 * daily cap allowed, and the "five codes an hour" limit never bit. Now the row stays and only the code dies:
 * - the expiry moves to a second ago (not years ago: housekeeping deletes rows a day past their time), so the old code can never be accepted again;
 * - the guess count starts again for the next code (it is a new code, and the per-hour send limit bounds the total);
 * - the send count, the window start and the last send time are left alone, so the resend limits still hold.
 */
export type SpentCodePatch = { attempts: number; expires_at: string };

export function spentCodePatch(): SpentCodePatch {
  return { attempts: 0, expires_at: new Date(Date.now() - 1000).toISOString() };
}
