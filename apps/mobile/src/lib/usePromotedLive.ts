import { useEffect, useRef, useState } from 'react';
import { promotedLive, type PromotedLive } from '../data/api';

/** How long the filtered set must stay the same before the auction is asked (each ask can charge the winners). */
const SETTLE_MS = 600;

/** How long an auction answer that came inside another reply (Home's feed) stands in for the first ask. */
const PRIMED_MS = 60_000;

type Near = { lat: number; lng: number; radiusKm?: number } | null;
const primed = new Map<string, { at: number; rows: PromotedLive[] }>();

/** The question the hook would send, as one key: kind, place, radius (as promotedLive rounds it), surface, the ids. */
export function promoKey(kind: string, near: Near, surface: string, taskIds?: readonly string[]): string {
  const ids = taskIds ? [...taskIds].sort().join(',') : '*';
  return JSON.stringify([kind, near?.lat ?? null, near?.lng ?? null, Math.round(near?.radiusKm ?? 10), surface, ids]);
}

/**
 * The server already ran this exact auction inside another answer (Home's feed, speed review J2): the hook's first
 * ask for the same question uses it instead of asking again. Used once, and only for a minute.
 */
export function primePromotedLive(kind: 'request' | 'service', near: Near, surface: string, taskIds: readonly string[], rows: PromotedLive[]): void {
  primed.set(promoKey(kind, near, surface, taskIds), { at: Date.now(), rows });
}

/** The primed answer for this question, taken (so it stands in once), or null. */
export function takePrimed(key: string, now = Date.now()): PromotedLive[] | null {
  const hit = primed.get(key);
  primed.delete(key);
  for (const [k, v] of primed) if (now - v.at > PRIMED_MS) primed.delete(k);
  return hit && now - hit.at <= PRIMED_MS ? hit.rows : null;
}

/**
 * The auction for the top places, run when a list opens: 'request' for the Earn side (promoted tasks), 'service'
 * for the Hire side (promoted services). Every returned row is a live promotion to badge; `top` ones lift.
 *
 * `taskIds` is the list the viewer is looking at after their filters: only those can win. An empty list does not
 * call at all. It asks once per open and again only when that set or the place really changes (debounced), never
 * per render or keystroke. Empty while loading, for guests and when nothing is promoted: screens render as normal.
 */
export function usePromotedLive(
  kind: 'request' | 'service',
  near: { lat: number; lng: number; radiusKm?: number } | null,
  opts: { surface: 'list' | 'home' | 'map' | 'search'; taskIds?: readonly string[]; enabled?: boolean },
): PromotedLive[] {
  const [rows, setRows] = useState<PromotedLive[]>([]);
  const lat = near?.lat ?? null;
  const lng = near?.lng ?? null;
  const radiusKm = near?.radiusKm ?? null;
  const { surface, taskIds, enabled = true } = opts;
  const idsKey = taskIds ? [...taskIds].sort().join(',') : '*';
  const idsRef = useRef(taskIds);
  idsRef.current = taskIds;
  const off = !enabled || (taskIds !== undefined && taskIds.length === 0);
  useEffect(() => {
    if (off) {
      setRows((r) => (r.length === 0 ? r : []));
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      const ids = idsRef.current;
      const near = lat !== null && lng !== null ? { lat, lng, radiusKm: radiusKm ?? undefined } : null;
      const ready = takePrimed(promoKey(kind, near, surface, ids));
      if (ready) {
        if (alive) setRows(ready);
        return;
      }
      void promotedLive(kind, lat !== null && lng !== null ? { lat, lng, radiusKm: radiusKm ?? undefined } : null, {
        surface,
        ...(ids ? { taskIds: [...ids] } : {}),
      })
        .then((r) => alive && setRows(Array.isArray(r) ? r : []))
        .catch(() => {});
    }, SETTLE_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [kind, lat, lng, radiusKm, surface, idsKey, off]);
  return rows;
}
