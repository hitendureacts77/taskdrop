import { useEffect, useState } from 'react';
import { listPromotions } from '../data/api';
import { runningPromotionTaskIds } from './closeTaskText';
import { reportError } from './errors';

/**
 * The caller's posts with a paid promotion running now, for the close dialog's warning (owner, 3 Dec:
 * promotion money is not refunded when the post closes). Read only while a close dialog is open
 * (`askedFor` is that post's id), so the screens make no extra call otherwise and a promotion bought a
 * moment ago is not missed. A failed read leaves the last answer: the warning is words only, the server
 * decides the money.
 */
export function useRunningPromotions(askedFor: string | null): Set<string> {
  const [ids, setIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!askedFor) return;
    let alive = true;
    listPromotions()
      .then((rows) => {
        if (alive) setIds(runningPromotionTaskIds(rows));
      })
      .catch((e) => reportError(e, 'running-promotions'));
    return () => {
      alive = false;
    };
  }, [askedFor]);
  return ids;
}
