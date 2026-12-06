import { useEffect, useSyncExternalStore } from 'react';
import { platformFees } from '../data/extras';
import { useAuth } from '../providers/AuthProvider';
import { isPlanB } from './moneyFlow';
import { useMoneyMode } from './useMoneyMode';

/**
 * City Hunt is paused while pay per task is on (migration 333): no find can be accepted there, so the server takes no
 * new Hunt and no new find. The app then offers none. `on` and `paused` are both false until the flow is known, so a
 * Hunt entry never flashes up and goes away. A guest has no money mode to read, so it comes with the fees.
 */
let guestFlow: 'wallet' | 'plan_b' | null = null;
let asked: Promise<void> | null = null;
const listeners = new Set<() => void>();

function askGuestFlow(): void {
  if (guestFlow || asked) return;
  asked = platformFees().then((f) => {
    asked = null;
    if (!f.flow) return;
    guestFlow = f.flow;
    for (const l of listeners) l();
  });
}

export function useHuntsOn(): { on: boolean; paused: boolean } {
  const { userId, guest } = useAuth();
  const { mode } = useMoneyMode();
  const signedIn = Boolean(userId) && !guest;
  const seen = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    () => guestFlow,
    () => guestFlow,
  );
  useEffect(() => {
    if (!signedIn) askGuestFlow();
  }, [signedIn]);
  const flow = signedIn ? mode?.flow : seen;
  return { on: flow === 'wallet', paused: flow === 'plan_b' };
}

/** The same answer for a card in a long list: what is known now, with no read of its own. */
export const huntsPausedNow = (): boolean => isPlanB() || guestFlow === 'plan_b';
