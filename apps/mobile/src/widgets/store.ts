import AsyncStorage from '@react-native-async-storage/async-storage';
import { parseSnapshot, type WidgetSnapshot } from './snapshot';

/**
 * The last widget snapshot, on this device only. It holds what the widgets draw (totals, task titles, first names
 * with an initial), never a token. Written signed-out on sign-out, so nothing of the last person stays on the home
 * screen.
 */
export const WIDGET_SNAPSHOT_KEY = 'taskdrop.widgets.snapshot.v1';

export async function loadSnapshot(): Promise<WidgetSnapshot | null> {
  return parseSnapshot(await AsyncStorage.getItem(WIDGET_SNAPSHOT_KEY).catch(() => null));
}

export async function saveSnapshot(s: WidgetSnapshot): Promise<void> {
  await AsyncStorage.setItem(WIDGET_SNAPSHOT_KEY, JSON.stringify(s)).catch(() => {});
}
