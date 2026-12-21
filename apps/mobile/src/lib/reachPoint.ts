/**
 * The one place distances are measured from (plan 1.42 item 11): the place picked to look around, else where you
 * are, else the saved area. Explore sets it as it works that out; the task page reads it, so a task says the same
 * km on the list and when opened. Held in memory only (it can be a live position), and cleared with sign-out
 * because the app restarts its screens.
 */
export type ReachPoint = { lat: number; lng: number };

let current: ReachPoint | null = null;

/** Explore calls this whenever its centre changes; null when there is none. */
export function setReachPoint(p: ReachPoint | null): void {
  current = p && Number.isFinite(p.lat) && Number.isFinite(p.lng) ? { lat: p.lat, lng: p.lng } : null;
}

export function getReachPoint(): ReachPoint | null {
  return current;
}

/** The point to measure from: the shared one, else `fallback` (the saved home) when none is set yet. */
export function measureFrom<F extends { lat: number | null; lng: number | null } | null>(fallback: F): ReachPoint | F {
  return current ?? fallback;
}
