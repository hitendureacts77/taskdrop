import Constants from 'expo-constants';
import { NativeModules, TurboModuleRegistry } from 'react-native';
import type { WidgetTaskHandlerProps } from 'react-native-android-widget';
import { log } from '../lib/monitoring';
import { WIDGET_NAMES, isWidgetName } from './palette';
import { SIGNED_OUT, isStale, type WidgetSnapshot } from './snapshot';
import { snapshotToDraw } from './snapshotToDraw';
import { loadSnapshot, saveSnapshot } from './store';

/**
 * Android home-screen widgets (docs/design/home-widgets): TaskDrop · Earn near you (small, medium) and
 * TaskDrop · Offers (small, medium), declared in app.config.js.
 *
 * - While the app is open, WidgetSync (HomeWidgets.android.tsx) calls syncWidgets() when the data they show may
 *   have changed; that writes a fresh snapshot and redraws every widget.
 * - In the background the launcher wakes the task handler at most every 30 minutes (the platform minimum); it reads
 *   again with the stored session when the snapshot is older than that, else draws the last one.
 */

/**
 * True only in an app build that has the widget library's native part. An update (OTA) can reach an older
 * build made before widgets existed; the library throws as it loads there, so it is loaded on first use and
 * only when this is true. Without it every function below does nothing.
 */
const HAS_NATIVE = (() => {
  try {
    return Boolean(TurboModuleRegistry.get('AndroidWidget') ?? NativeModules.AndroidWidget);
  } catch {
    return false;
  }
})();

const lib = () => require('react-native-android-widget') as typeof import('react-native-android-widget');
const widgetFor: typeof import('./WidgetViews').widgetFor = (...args) =>
  (require('./WidgetViews') as typeof import('./WidgetViews')).widgetFor(...args);

/** The app's link scheme (the staging app has its own), for the links a widget tap opens. */
function scheme(): string {
  const s = Constants.expoConfig?.scheme;
  const one = Array.isArray(s) ? s[0] : s;
  return typeof one === 'string' && one ? one : 'taskdrop';
}

/** The headless task gets 30 s from Android; a read that hangs must still leave time to draw. */
const READ_BUDGET_MS = 20_000;

function withinBudget<T>(p: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('widget read timed out')), READ_BUDGET_MS);
    p.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e: unknown) => (clearTimeout(timer), reject(e)),
    );
  });
}

/** Loaded on first use, so drawing from the stored snapshot never waits for the data layer. */
async function readFresh(prev: WidgetSnapshot | null): Promise<WidgetSnapshot> {
  const { readWidgetSnapshot } = require('./refresh') as typeof import('./refresh');
  return withinBudget(readWidgetSnapshot(prev));
}

// Goes up on every sign-out, so a read that started before it never puts the last person back on the home screen.
let generation = 0;

/** Redraws every widget; stops as soon as `current` says a sign-out has come in between. */
async function drawAll(snap: WidgetSnapshot, current: () => boolean): Promise<void> {
  if (!HAS_NATIVE) return;
  const sch = scheme();
  const { requestWidgetUpdate } = lib();
  for (const name of WIDGET_NAMES) {
    if (!current()) return;
    await requestWidgetUpdate({ widgetName: name, renderWidget: (info) => widgetFor(name, snap, sch, info.width) }).catch(() => {});
  }
}

async function widgetTaskHandler(props: WidgetTaskHandlerProps): Promise<void> {
  const name = props.widgetInfo.widgetName;
  if (!isWidgetName(name)) return;
  switch (props.widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE': {
      const snap = await snapshotToDraw({
        load: loadSnapshot,
        save: saveSnapshot,
        isStale,
        read: readFresh,
        signOuts: () => generation,
        // Offline or slow: keep the last snapshot on screen.
        onFail: () => log.warn('Widget refresh failed', { step: 'snapshot' }),
      });
      props.renderWidget(widgetFor(name, snap ?? SIGNED_OUT, scheme(), props.widgetInfo.width));
      return;
    }
    case 'WIDGET_RESIZED':
      props.renderWidget(widgetFor(name, (await loadSnapshot()) ?? SIGNED_OUT, scheme(), props.widgetInfo.width));
      return;
    default:
      // WIDGET_DELETED needs nothing; every tap is an OPEN_URI / OPEN_APP the library opens itself.
      return;
  }
}

export function registerWidgets(): void {
  if (!HAS_NATIVE) return;
  lib().registerWidgetTaskHandler(widgetTaskHandler);
}

const MIN_GAP_MS = 60_000;
let lastSync = 0;
let running: Promise<void> | null = null;

export function syncWidgets({ force = false }: { force?: boolean } = {}): Promise<void> {
  if (!HAS_NATIVE) return Promise.resolve();
  if (running) return running;
  if (!force && Date.now() - lastSync < MIN_GAP_MS) return Promise.resolve();
  lastSync = Date.now();
  const started = generation;
  running = (async () => {
    try {
      const fresh = await readFresh(await loadSnapshot());
      if (started !== generation) return;
      await saveSnapshot(fresh);
      await drawAll(fresh, () => started === generation);
    } catch {
      log.warn('Widget refresh failed', { step: 'refresh' });
    } finally {
      running = null;
    }
  })();
  return running;
}

export async function clearWidgets(): Promise<void> {
  if (!HAS_NATIVE) return;
  generation += 1;
  const mine = generation;
  lastSync = 0;
  const out = { ...SIGNED_OUT, at: Date.now() };
  await saveSnapshot(out);
  await drawAll(out, () => mine === generation);
}
