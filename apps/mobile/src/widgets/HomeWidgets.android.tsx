import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Linking from 'expo-linking';
import { useAuth } from '../providers/AuthProvider';
import { useMode } from '../providers/ModeProvider';
import { useNav } from '../providers/NavProvider';
import { getTask } from '../data/api';
import { onAreaChange } from '../lib/areaCache';
import { roughPlace } from '../lib/place';
import { taskLinkTarget } from '../lib/taskLink';
import { OUTSIDE_APP } from '../navigation/webAddress';
import { clearWidgets, syncWidgets } from './nativeWidgets';
import { parseWidgetLink, type WidgetTarget } from './snapshot';

/** While the app is open and in front, the widgets are read again at most this often. */
const OPEN_REFRESH_MS = 5 * 60 * 1000;

/**
 * Android only, renders nothing (lives in AppProviders' Background):
 *
 * 1. Keeps the home-screen widgets current while the app is open: on sign-in, when the saved area changes, when the
 *    app comes to the front or goes to the back, and every few minutes in front. Sign-out wipes them at once.
 * 2. Opens what a widget tap asked for (<scheme>://widget/...): the Earn side's map/list or one task, or the Hire
 *    side's offers on a task. The side is switched first, as a link to /find-work does on the web
 *    (NavProvider.openRoute). Signed out, the tap just opens the app on the sign-in screen.
 */
export function HomeWidgets() {
  const { ready, userId } = useAuth();
  const { setMode } = useMode();
  const { go, screen } = useNav();

  // ---- 1. keep the widgets current ----
  useEffect(() => {
    if (!ready) return;
    if (!userId) {
      void clearWidgets();
      return;
    }
    void syncWidgets({ force: true });
    const offArea = onAreaChange((who) => {
      if (who === userId) void syncWidgets({ force: true });
    });
    const appSub = AppState.addEventListener('change', (state) => {
      // Back in front: maybe hours later. Going to the back: the last chance to leave the newest numbers behind.
      if (state === 'active' || state === 'background') void syncWidgets();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void syncWidgets();
    }, OPEN_REFRESH_MS);
    return () => {
      offArea();
      appSub.remove();
      clearInterval(timer);
    };
  }, [ready, userId]);

  // ---- 2. widget taps ----
  const [pending, setPending] = useState<WidgetTarget | null>(null);
  useEffect(() => {
    let alive = true;
    void Linking.getInitialURL()
      .then((url) => {
        const t = parseWidgetLink(url);
        if (alive && t) setPending(t);
      })
      .catch(() => {});
    const sub = Linking.addEventListener('url', ({ url }) => {
      const t = parseWidgetLink(url);
      if (t) setPending(t);
    });
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);

  const goRef = useRef(go);
  goRef.current = go;
  const inApp = ready && Boolean(userId) && !OUTSIDE_APP.includes(screen);
  useEffect(() => {
    if (!pending) return;
    if (ready && !userId) {
      // Signed out: the app is already showing sign-in; the tap has done its job.
      setPending(null);
      return;
    }
    if (!inApp) return;
    const target = pending;
    setPending(null);
    setMode(target.side);
    // A moment for the tabs to settle after the start-up screen, so the push lands on top of them. Not cleared on
    // the next run: clearing `pending` re-runs this effect, and the open must still happen.
    setTimeout(() => {
      const go = goRef.current;
      if (target.side === 'worker' && !target.taskId) return go('explore');
      if (target.side === 'poster' && !target.taskId) return go('myTasks');
      const taskId = target.taskId!;
      if (target.side === 'poster') return go('compare', { taskId });
      void getTask(taskId)
        .catch(() => null)
        .then((task) => {
          const to = taskLinkTarget(task, roughPlace);
          goRef.current(to.screen, { ...to.params, taskId });
        });
    }, 300);
  }, [pending, inApp, ready, userId, setMode]);

  return null;
}
