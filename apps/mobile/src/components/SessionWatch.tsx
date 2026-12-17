import { useEffect, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '../providers/AuthProvider';
import { useNav } from '../providers/NavProvider';
import { useActions } from '../providers/AppStateProvider';
import { useMode } from '../providers/ModeProvider';
import { getProfile } from '../data/api';
import { hasPendingAccountAction } from '../lib/guest';
import { MODE_OWNER_KEY, modeBelongsToOtherPerson } from '../lib/modeOwner';

/**
 * When a session ends underneath the app -- signed out elsewhere, or a
 * refresh token that expired -- go back to the start instead of leaving the
 * person on a screen whose every request now fails. Also shows the auth
 * layer's one-off notices (e.g. "that Google account already exists").
 * Renders nothing.
 */
export function SessionWatch() {
  const { session, notice, clearNotice } = useAuth();
  const { reset, screen, forgetBehind } = useNav();
  const { flash } = useActions();
  const { setMode } = useMode();
  const had = useRef(Boolean(session));
  const screenRef = useRef(screen);
  screenRef.current = screen;

  useEffect(() => {
    // The public Support page works signed out: someone the age check refused is sent there and then
    // signed out (AgeGate), and must stay to read how to reach the team. The browser's Back must still not lead the
    // next person on this computer to the pages from before the sign-out (R16).
    if (had.current && !session) {
      if (screenRef.current === 'support') forgetBehind();
      else reset('splash');
    }
    had.current = Boolean(session);
  }, [session, reset, forgetBehind]);

  // Earn needs a worker profile. An account without one starts on Post
  // (the app otherwise opens on Earn); switching over runs worker setup. Not for a guest who made
  // the account to finish something (an offer from Earn): the mode they were in stays, or the
  // screen holding that offer would be swapped out before it is sent.
  const userId = session?.user.id ?? null;

  // Hire / Earn is remembered per device. When a different person signs in on it, they start on the default side
  // instead of the last person's (the same person signing in again keeps theirs). Then a person who has not set up
  // Earn starts on Hire. One effect, in this order, so the two never race. Skipped while a guest finishes the action
  // they made the account for (an offer from Earn, a post from Hire): the side they were on stays.
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    const pending = hasPendingAccountAction();
    void (async () => {
      try {
        const owner = await AsyncStorage.getItem(MODE_OWNER_KEY);
        await AsyncStorage.setItem(MODE_OWNER_KEY, userId);
        if (alive && !pending && modeBelongsToOtherPerson(owner, userId)) setMode('worker');
      } catch {
        /* storage unavailable: the saved side stays as it is */
      }
      if (!alive || pending) return;
      try {
        const p = await getProfile(userId);
        if (alive && p && !p.worker_onboarded_at) setMode('poster');
      } catch {
        /* profile not readable: keep the side */
      }
    })();
    return () => {
      alive = false;
    };
  }, [userId, setMode]);

  useEffect(() => {
    if (!notice) return;
    flash(notice);
    clearNotice();
  }, [notice, flash, clearNotice]);

  return null;
}
