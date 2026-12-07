import { useEffect } from 'react';
import { useAuth } from '../providers/AuthProvider';
import { useNav } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useApp } from '../providers/AppStateProvider';
import { openNotification, opensMoneyPage } from '../lib/openNotification';
import { markNotificationsRead, subscribeToNotifications } from '../data/extras';
import { popsUp } from '../lib/notificationKinds';
import { onNotificationTap, setupPush, showLocal } from '../lib/push';
import { appPlatform, appVersion, installId, osVersion } from '../lib/appInfo';
import { callApi } from '../lib/gateway';
import { syncWidgets } from '../widgets/nativeWidgets';
import { afterDraw } from '../lib/afterDraw';

/**
 * Puts TaskDrop's notifications on the phone: a quote arrived, you were
 * picked, the worker started, work was submitted, payment was released, a new
 * message. Renders nothing.
 */
export function PushBridge() {
  const { userId } = useAuth();
  const { go } = useNav();
  const { setMode } = useMode();
  const { flash, setOpenTask } = useApp();

  useEffect(() => {
    if (!userId) return;
    // Which platform, app version and OS this install runs, and that it was just seen (admin panel > Devices).
    // Sent once the first screen is drawn, not beside the reads that draw it (J2).
    const cancelDevice = afterDraw(() => {
      void installId()
        .then((id) => callApi('recordDevice', { installId: id, platform: appPlatform, appVersion, osVersion: osVersion() }))
        .catch(() => {});
    });
    void setupPush();
    // A notification (a new offer, a task picked) may change what the home-screen widgets show (Android only).
    const off = subscribeToNotifications(userId, (n) => {
      if (popsUp(n)) void showLocal(n);
      void syncWidgets({ force: true });
    });
    return () => {
      cancelDevice();
      off();
    };
  }, [userId]);

  // A tapped push opens the task it is about (and is marked read); with no task it opens the list.
  // Only once signed in: on a cold start the tap that opened the app is read once, and must not be spent
  // before the session is back (it would open nothing and never be tried again).
  useEffect(
    () =>
      !userId
        ? undefined
        : onNotificationTap((data) => {
        const target = { kind: data.kind, task_id: data.taskId, ticket_id: data.ticketId };
        if (!data.taskId && !data.ticketId && !opensMoneyPage(target)) return go('notifications');
        if (data.notificationId) void markNotificationsRead([data.notificationId]).catch(() => {});
        void openNotification(
          target,
          { userId, go, flash, setMode, setOpenTask },
        ).catch(() => go('notifications'));
      }),
    [go, userId, flash, setMode, setOpenTask],
  );

  return null;
}
