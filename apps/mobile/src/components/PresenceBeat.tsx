import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { useAuth } from '../providers/AuthProvider';
import { touchPresence } from '../data/extras';
import { inFront } from '../lib/inFront';
import { afterDraw } from '../lib/afterDraw';

const BEAT_MS = 60_000;

/**
 * Keeps "Active now" true while TaskDrop is open and in front: writes
 * last_seen_at once a minute, and straight away on coming back. When the app
 * is closed or in the background the beats stop, and others see "Away · N min".
 * The beat carries no position (the People map layer was removed in task 1.21 row A).
 * Renders nothing.
 */
export function PresenceBeat() {
  const { userId } = useAuth();

  useEffect(() => {
    if (!userId) return;
    const beat = () => {
      if (!inFront()) return;
      void touchPresence(userId);
    };
    // The first beat waits until the first screen is drawn (J2); coming back to the app still beats at once.
    const cancelFirst = afterDraw(beat);
    const id = setInterval(beat, BEAT_MS);

    let offWeb = () => {};
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', beat);
      offWeb = () => document.removeEventListener('visibilitychange', beat);
    }
    const sub = AppState.addEventListener('change', (s) => s === 'active' && beat());

    return () => {
      cancelFirst();
      clearInterval(id);
      offWeb();
      sub.remove();
    };
  }, [userId]);

  return null;
}
