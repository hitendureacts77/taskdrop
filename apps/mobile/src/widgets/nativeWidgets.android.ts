import Constants from 'expo-constants';
import { registerWidgetTaskHandler, requestWidgetUpdate, type WidgetTaskHandlerProps } from 'react-native-android-widget';
import { log } from '../lib/monitoring';
import { WIDGET_NAMES, isWidgetName } from './palette';
import { SIGNED_OUT, isStale, type WidgetSnapshot } from './snapshot';
import { loadSnapshot, saveSnapshot } from './store';
import { widgetFor } from './WidgetViews';

/**
 * Android home-screen widgets (docs/design/home-widgets): TaskDrop · Earn near you (small, medium) and
 * TaskDrop · Offers (small, medium), declared in app.config.js.
 *
 * - While the app is open, WidgetSync (HomeWidgets.android.tsx) calls syncWidgets() when the data they show may
 *   have changed; that writes a fresh snapshot and redraws every widget.
 * - In the background the launcher wakes the task handler at most every 30 minutes (the platform minimum); it reads
 *   again with the stored session when the snapshot is older than that, else draws the last one.
 */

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

async function drawAll(snap: WidgetSnapshot): Promise<void> {
  const sch = scheme();
  for (const name of WIDGET_NAMES) {
    await requestWidgetUpdate({ widgetName: name, renderWidget: () => widgetFor(name, snap, sch) }).catch(() => {});
  }
}

async function widgetTaskHandler(props: WidgetTaskHandlerProps): Promise<void> {
  const name = props.widgetInfo.widgetName;
  if (!isWidgetName(name)) return;
  switch (props.widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE': {
      let snap = await loadSnapshot();
      if (isStale(snap)) {
        try {
          const fresh = await readFresh(snap);
          await saveSnapshot(fresh);
          snap = fresh;
        } catch (e) {
          // Offline or slow: keep the last snapshot on screen.
          log.warn('Widget refresh failed', { error: e instanceof Error ? e.message : String(e) });
        }
      }
      props.renderWidget(widgetFor(name, snap ?? SIGNED_OUT, scheme()));
      return;
    }
    case 'WIDGET_RESIZED':
      props.renderWidget(widgetFor(name, (await loadSnapshot()) ?? SIGNED_OUT, scheme()));
      return;
    default:
      // WIDGET_DELETED needs nothing; every tap is an OPEN_URI / OPEN_APP the library opens itself.
      return;
  }
}

export function registerWidgets(): void {
  registerWidgetTaskHandler(widgetTaskHandler);
}

const MIN_GAP_MS = 60_000;
let lastSync = 0;
let running: Promise<void> | null = null;
// Goes up on every sign-out, so a read that started before it never puts the last person back on the home screen.
let generation = 0;

export function syncWidgets({ force = false }: { force?: boolean } = {}): Promise<void> {
  if (running) return running;
  if (!force && Date.now() - lastSync < MIN_GAP_MS) return Promise.resolve();
  lastSync = Date.now();
  const started = generation;
  running = (async () => {
    try {
      const fresh = await readFresh(await loadSnapshot());
      if (started !== generation) return;
      await saveSnapshot(fresh);
      await drawAll(fresh);
    } catch (e) {
      log.warn('Widget refresh failed', { error: e instanceof Error ? e.message : String(e) });
    } finally {
      running = null;
    }
  })();
  return running;
}

export async function clearWidgets(): Promise<void> {
  generation += 1;
  lastSync = 0;
  const out = { ...SIGNED_OUT, at: Date.now() };
  await saveSnapshot(out);
  await drawAll(out);
}
