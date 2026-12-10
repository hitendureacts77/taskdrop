import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { getMoneyMode, type MoneyMode } from '../data/api';
import { useAuth } from '../providers/AuthProvider';
import { useFocusTick } from '../providers/NavProvider';

/**
 * What the server says about this person's money (`my_money_mode`): the payment company that is on, whether
 * payments are paused, and their bank or UPI set-up. Kept for the session, shared by every screen, and asked again
 * whenever a screen comes back into view. Pay per task is the only flow: with no answer (`mode` null) screens still
 * speak of pay per task, but nothing starts a payment and nobody's bank or UPI is called missing.
 */
type State = { forUser: string | null; mode: MoneyMode | null; loaded: boolean };

let state: State = { forUser: null, mode: null, loaded: false };
const listeners = new Set<() => void>();
let inflight: Promise<void> | null = null;

function set(next: State) {
  state = next;
  for (const l of listeners) l();
}

async function load(userId: string): Promise<void> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const mode = await getMoneyMode();
      if (state.forUser === userId) set({ forUser: userId, mode, loaded: true });
    } catch {
      // Keep what we had; the first failure counts as loaded with no answer, so nothing waits forever.
      if (state.forUser === userId && !state.loaded) set({ forUser: userId, mode: null, loaded: true });
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/**
 * M1: whether the last answer said payments are off, read without a hook or a new request. Used in a tap that
 * would open a blank payment tab on web: no tab while payments are off. No answer yet counts as not off.
 */
export function moneyPausedNow(): boolean {
  return state.mode?.paused === true;
}

export type MoneyModeView = {
  mode: MoneyMode | null;
  /** False until the first answer for this person. */
  loaded: boolean;
  refresh: () => Promise<void>;
};

export function useMoneyMode(): MoneyModeView {
  const { userId, guest } = useAuth();
  const focusTick = useFocusTick();
  const snap = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    () => state,
    () => state,
  );

  const who = guest ? null : userId ?? null;
  const refresh = useCallback(async () => {
    if (!who) return;
    if (state.forUser !== who) set({ forUser: who, mode: null, loaded: false });
    await load(who);
  }, [who]);

  useEffect(() => {
    if (!who) {
      if (state.forUser !== null) set({ forUser: null, mode: null, loaded: true });
      return;
    }
    void refresh();
  }, [who, focusTick, refresh]);

  const mine = snap.forUser === who;
  const mode = mine ? snap.mode : null;
  return {
    mode,
    loaded: who === null ? true : mine && snap.loaded,
    refresh,
  };
}
