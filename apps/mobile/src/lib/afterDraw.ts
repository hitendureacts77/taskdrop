/**
 * Run bookkeeping once the first screen is drawn, not beside the reads that draw it (speed review J2): the
 * device record and the first presence beat used to leave in the same moment as Home's reads and wait in the
 * same queue. Returns a cancel function.
 *
 * No React Native imports on purpose, so this can be tested from Node.
 */
export const AFTER_DRAW_MS = 2_500;

type Idle = (cb: () => void, opts?: { timeout: number }) => number;

export function afterDraw(fn: () => void, ms = AFTER_DRAW_MS): () => void {
  let cancelled = false;
  const run = () => {
    if (!cancelled) fn();
  };
  const timer = setTimeout(() => {
    // Then a quiet moment, when the platform can say (web and the new React Native both have it), at most 2 s on.
    const idle = (globalThis as { requestIdleCallback?: Idle }).requestIdleCallback;
    if (typeof idle === 'function') idle(run, { timeout: 2_000 });
    else run();
  }, ms);
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}
