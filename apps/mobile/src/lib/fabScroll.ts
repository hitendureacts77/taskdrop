import { useSyncExternalStore } from 'react';

/**
 * Whether the Home pill (+ Post / + Offer a service) is slid out of the way (review fix J3-B): it goes while the
 * list scrolls down and comes back on scrolling up, or when the scrolling stops. Home's scroll views report here;
 * the pill reads it. Pure of react-native so the rule is tested in node.
 */
export const FAB_MOVE_MIN = 6;
export const FAB_TOP_ZONE = 48;
export const FAB_REST_MS = 220;

/** The next hidden state for one scroll step. */
export function nextHidden(hidden: boolean, prevY: number, y: number): boolean {
  if (y <= FAB_TOP_ZONE) return false;
  const dy = y - prevY;
  if (dy >= FAB_MOVE_MIN) return true;
  if (dy <= -FAB_MOVE_MIN) return false;
  return hidden;
}

let hidden = false;
let lastY = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function set(next: boolean) {
  if (next === hidden) return;
  hidden = next;
  listeners.forEach((l) => l());
}

/** Called from a scroll view's onScroll with its vertical offset. */
export function reportFabScroll(y: number) {
  set(nextHidden(hidden, lastY, y));
  lastY = y;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => set(false), FAB_REST_MS);
}

export function useFabHidden(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => hidden,
    () => false,
  );
}
