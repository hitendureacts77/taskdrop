import { useEffect } from 'react';
import { useAuth } from '../providers/AuthProvider';
import { useNav } from '../providers/NavProvider';
import { markNotificationsRead, subscribeToNotifications } from '../data/extras';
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
      void showLocal(n);
      void syncWidgets({ force: true });
    });
    return () => {
      cancelDevice();
      off();
    };
  }, [userId]);

  // A message opens its chat (and that alert is read); everything else opens the alerts list, where the row says
  // what happened and opens the right page. The tap used to drop the task and always land on the list (sweep, 2 Dec).
  useEffect(
    () =>
      onNotificationTap((data) => {
        if (data.kind === 'message' && data.taskId) {
          if (data.notificationId) void markNotificationsRead([data.notificationId]).catch(() => {});
          return go('chat', { taskId: data.taskId });
        }
        go('notifications');
      }),
    [go],
  );

  return null;
}
