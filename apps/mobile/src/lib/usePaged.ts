import { useCallback, useState } from 'react';
import { LIST_CAP, PAGE, hasMore, nextWanted } from './pagedPast';

/**
 * How much of one history list to ask for. A load reads `wanted` rows and reports what came with `done`;
 * `next` asks for a page more and `all` for everything (a search). Calling either again while that load is
 * still on its way changes nothing.
 */
export function usePaged() {
  const [wanted, setWanted] = useState(PAGE);
  const [read, setRead] = useState({ wanted: PAGE, more: false });
  const done = useCallback((forWanted: number, got: number) => setRead({ wanted: forWanted, more: hasMore(got, forWanted) }), []);
  const next = useCallback(() => {
    if (read.more) setWanted((w) => Math.max(w, nextWanted(read.wanted)));
  }, [read]);
  const all = useCallback(() => {
    if (read.more) setWanted(LIST_CAP);
  }, [read]);
  return { wanted, more: read.more, done, next, all };
}
