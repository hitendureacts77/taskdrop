import { useEffect, useState, type ComponentType } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';

/**
 * Website only (navigation/registry.web.tsx): a screen whose code is fetched the first time it is opened, so
 * the first visit downloads only what the landing screens need (speed review J1, C2, D5).
 *
 * Not React.lazy: React.lazy keeps a failed download for good, so a dropped connection would break that screen
 * until a reload. Here a failure is thrown to the screen's error boundary ("Try again"), and the next mount asks
 * again. A file that is gone because a new version went live in between is fixed by one reload of the page.
 */

const RELOAD_KEY = 'taskdrop:chunk-reload';

/**
 * Metro's message when a split file cannot be fetched or run. A file that no longer exists usually comes back
 * as the site's index.html (every address falls back to it), which loads "fine" and leaves the module unknown.
 */
function isMissingFile(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /loading module|requiring unknown module|failed to fetch|importing a module script failed|dynamically imported module|unexpected token '<'/i.test(msg);
}

/** Once per tab (sessionStorage), so a real outage shows "Try again" instead of reloading in a loop. */
function reloadOnce(): boolean {
  try {
    if (typeof window === 'undefined' || sessionStorage.getItem(RELOAD_KEY)) return false;
    sessionStorage.setItem(RELOAD_KEY, '1');
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

/** What shows while a screen's code arrives: the page ground at once, a small spinner only if it takes a moment. */
export function ScreenLoading() {
  const t = useTheme();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), 200);
    return () => clearTimeout(id);
  }, []);
  return (
    <View
      style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.bg }}
      accessibilityRole="progressbar"
      accessibilityLabel="Loading"
    >
      {slow ? <ActivityIndicator color={t.colors.accent} /> : null}
    </View>
  );
}

export function lazyScreen(load: () => Promise<ComponentType>): ComponentType {
  let Loaded: ComponentType | null = null;
  let pending: Promise<ComponentType> | null = null;
  const start = () =>
    (pending ??= load().then(
      (C) => (Loaded = C),
      (err: unknown) => {
        pending = null; // the next mount tries again
        throw err;
      },
    ));

  function LazyScreen() {
    const [, setReady] = useState(Loaded !== null);
    const [error, setError] = useState<unknown>(null);
    useEffect(() => {
      if (Loaded) return;
      let live = true;
      start().then(
        () => live && setReady(true),
        (err: unknown) => {
          if (isMissingFile(err) && reloadOnce()) return;
          if (live) setError(err);
        },
      );
      return () => {
        live = false;
      };
    }, []);
    if (error) throw error;
    const C = Loaded;
    return C ? <C /> : <ScreenLoading />;
  }
  return LazyScreen;
}

