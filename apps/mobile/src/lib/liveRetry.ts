/**
 * When to open the live channel again after it failed (review C18): after 1 s, then 2, 4, 8, 16 and every
 * 30 s, each a little uneven so many phones do not all come back in the same instant. supabase-js rejoins
 * most drops itself; this covers the ones it gives up on.
 */
const FIRST_MS = 1000;
const MOST_MS = 30_000;

export function retryDelayMs(attempt: number, random: number = Math.random()): number {
  return Math.round(Math.min(MOST_MS, FIRST_MS * 2 ** attempt) * (0.8 + 0.4 * random));
}

type Timers = {
  set: (run: () => void, ms: number) => unknown;
  clear: (id: unknown) => void;
};

const REAL: Timers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/** One retry at a time, each wait longer than the last until `joined` says it worked. */
export function retrier(run: () => void, timers: Timers = REAL) {
  let pending: unknown = null;
  let attempt = 0;
  const cancel = () => {
    if (pending !== null) timers.clear(pending);
    pending = null;
  };
  return {
    /** The channel failed: plan another go (nothing if one is already planned). */
    failed(): void {
      if (pending !== null) return;
      pending = timers.set(() => {
        pending = null;
        run();
      }, retryDelayMs(attempt++));
    },
    /** It is connected again, or nobody needs it any more: forget the plan and start over next time. */
    reset(): void {
      cancel();
      attempt = 0;
    },
  };
}
