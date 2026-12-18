import { useCallback, useMemo, useState } from 'react';

/** How many rows of a list are open: starts at `first`, grows by `step` on each "Show more". */
export function useShowMore(first: number, step: number = first) {
  const [count, setCount] = useState(first);
  // Stable functions: a screen that lists `reset` in an effect's dependencies must not re-run it on every render.
  // Fresh closures each render made Find work's reset effect fire right after each tap and snap the count back to 5.
  const more = useCallback(() => setCount((c) => c + step), [step]);
  const reset = useCallback(() => setCount(first), [first]);
  return useMemo(() => ({ count, more, reset, less: reset }), [count, more, reset]);
}
