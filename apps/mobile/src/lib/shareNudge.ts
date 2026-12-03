/**
 * The "Know someone who needs a hand?" card after a review (I7) shows at most once a week.
 * Pure rule here (tested in Node); the screen keeps the last-shown time on the device.
 */
export const SHARE_NUDGE_GAP_MS = 7 * 24 * 60 * 60 * 1000;

/** True when the card was never shown, or was shown a week or more ago. A bad stored value counts as never. */
export function shareNudgeDue(lastShownMs: number | null | undefined, nowMs: number): boolean {
  if (typeof lastShownMs !== 'number' || !Number.isFinite(lastShownMs)) return true;
  return nowMs - lastShownMs >= SHARE_NUDGE_GAP_MS;
}
