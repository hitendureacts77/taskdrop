import { countBidsByTask, getProfile, listBidsForTask, listMyTasks } from '../data/api';
import { tasksNear } from '../data/extras';
import { areaFromProfile, peekArea } from '../lib/areaCache';
import { currentUserId } from '../lib/supabase';
import {
  SIGNED_OUT,
  SNAPSHOT_VERSION,
  WIDGET_RADIUS_KM,
  WIDGET_TASK_LIMIT,
  buildEarn,
  buildHire,
  pickHireTask,
  type EarnSnapshot,
  type HireSnapshot,
  type WidgetSnapshot,
} from './snapshot';

/**
 * Reads what the widgets show, with the app's existing operations only (tasksNear, listMyTasks, countBidsByTask,
 * listBidsForTask) and the person's saved area (the one Home and the Explore map use; no location is asked for here).
 * Runs in the open app and in the widget task handler, which has the stored session only.
 *
 * A part whose read fails keeps what the last snapshot had (offline: the widget keeps showing it), and the
 * snapshot keeps its old time so the next chance reads again.
 */
export async function readWidgetSnapshot(prev: WidgetSnapshot | null): Promise<WidgetSnapshot> {
  const userId = await currentUserId().catch(() => null);
  if (!userId) return { ...SIGNED_OUT, at: Date.now() };
  const usable = prev && prev.earn.state !== 'signedOut' ? prev : null;
  let failed = false;

  const earn = await (async (): Promise<EarnSnapshot> => {
    try {
      const area = peekArea(userId) ?? areaFromProfile(await getProfile(userId));
      if (!area) return buildEarn(null, null);
      return buildEarn(area, await tasksNear(area, WIDGET_RADIUS_KM, WIDGET_TASK_LIMIT));
    } catch {
      failed = true;
      return usable?.earn ?? { state: 'empty', radiusKm: WIDGET_RADIUS_KM };
    }
  })();

  const hire = await (async (): Promise<HireSnapshot> => {
    try {
      const mine = await listMyTasks(userId, 'request');
      const open = mine.filter((t) => t.status === 'OPEN');
      const counts = await countBidsByTask(open.map((t) => t.id).slice(0, 100));
      const task = pickHireTask(open, counts);
      return buildHire(task, task && (counts.get(task.id) ?? 0) > 0 ? await listBidsForTask(task.id) : []);
    } catch {
      failed = true;
      return usable?.hire ?? { state: 'noOffers', taskId: null, taskTitle: null };
    }
  })();

  return { v: SNAPSHOT_VERSION, at: failed ? (usable?.at ?? 0) : Date.now(), earn, hire };
}
