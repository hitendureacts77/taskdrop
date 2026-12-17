import React, { createContext, useCallback, useContext, useMemo, useRef } from 'react';
import { useIsFocused, usePathname, useRouter } from 'expo-router';
import { useSeenSyncVersion } from './SyncProvider';
import type { NavParams, ScreenName } from './navTypes';
import { TAB_ROUTE, isNativeTab, tabForPath } from '../navigation/nativeTabs';
import { clearParams, putParams, setTabParams } from '../navigation/navParams';
import { isFresh, screenMayReuse, stamp, type Stamp } from '../lib/freshness';

export type { NavParams, ScreenName } from './navTypes';

/**
 * The iOS and Android build of the navigator (NavProvider.tsx is the web's).
 * Same useNav() as ever -- screen, params, go, back, reset -- but every screen
 * is a real Expo Router route now: the five tabs are the system's native tabs
 * and everything else is a native stack over them, with the system's own
 * transitions and back gestures. Screens do not change.
 */

/** Nothing to hold any more: the router keeps the stack. Kept so the app's tree reads the same on both. */
export function NavProvider({ children }: { children: React.ReactNode; initial?: ScreenName }) {
  return <>{children}</>;
}

/** Which screen is in front, from the address the router is at. */
function screenForPath(pathname: string): ScreenName {
  const tab = tabForPath(pathname);
  if (tab) return tab;
  const m = /^\/screen\/([^/?#]+)/.exec(pathname);
  return m ? (decodeURIComponent(m[1]!) as ScreenName) : 'home';
}

type Scope = { params: NavParams; focus: number; active: boolean };
const ScopeCtx = createContext<Scope | null>(null);
const EMPTY: NavParams = {};

/**
 * Wraps one route's screen: gives it its own params and counts how many times
 * it has come back into view (useFocusTick), which is how a list under a
 * screen that was opened on top of it knows to refresh when that one closes.
 */
export function ScreenScope({
  params,
  focus,
  name,
  children,
}: {
  params: NavParams;
  /** Ignored here; the route counts its own focus. */
  focus?: number;
  /** Which screen this is: the Money tab always asks again when shown (lib/freshness.ts). */
  name?: ScreenName;
  children: React.ReactNode;
}) {
  void focus;
  const focused = useIsFocused();
  const count = useRef(0);
  const was = useRef(focused);
  // Coming back only counts when the screen is not fresh: loaded half a minute ago or more, or
  // something changed since (lib/freshness.ts). Back from a quick look at a task, nothing is re-asked.
  // The Money tab always counts (3.5b): money is never shown from what was read before.
  const loaded = useRef<Stamp>(stamp());
  if (focused && !was.current && (!screenMayReuse(name) || !isFresh(loaded.current))) {
    count.current += 1;
    loaded.current = stamp();
  }
  was.current = focused;
  const value = useMemo<Scope>(() => ({ params, focus: count.current, active: focused }), [params, focused]); // eslint-disable-line react-hooks/exhaustive-deps
  return <ScopeCtx.Provider value={value}>{children}</ScopeCtx.Provider>;
}

/**
 * Goes up by one each time this screen comes back into view, and each time the
 * server reports a change for the signed-in person (SyncProvider). Put it in a
 * load effect's dependencies to refresh quietly on return or on a live change.
 */
export function useFocusTick(): number {
  const scope = useContext(ScopeCtx);
  // Out of view, live changes wait until the screen is in front again: one refetch then, not one per ping (C6).
  return (scope?.focus ?? 0) + useSeenSyncVersion(scope ? scope.active : true);
}

/** Whether this screen is the one in front (a tab kept alive behind another is not). */
export function useScreenActive(): boolean {
  const scope = useContext(ScopeCtx);
  return scope ? scope.active : true;
}

/** Web only (the browser's history, NavProvider.tsx): on a phone the router has no history to forget. */
const forgetBehind = () => {};

export function useNav() {
  const router = useRouter();
  const pathname = usePathname();
  const scope = useContext(ScopeCtx);
  const screen = screenForPath(pathname);

  const go = useCallback(
    (to: ScreenName, params: NavParams = EMPTY) => {
      if (isNativeTab(to)) {
        // A tab is a place to land, not a screen to stack: close whatever is open over the tabs, then show it.
        setTabParams(to, params);
        if (router.canDismiss()) router.dismissAll();
        router.navigate(TAB_ROUTE[to].path);
        return;
      }
      const k = putParams(params);
      router.push({ pathname: '/screen/[name]', params: k ? { name: to, k } : { name: to } });
    },
    [router],
  );

  const back = useCallback(() => {
    if (router.canGoBack()) router.back();
  }, [router]);

  const reset = useCallback(
    (to: ScreenName, params: NavParams = EMPTY) => {
      // Back to the start (signed out): nothing from the last person carries over.
      if (to === 'splash') clearParams();
      if (router.canDismiss()) router.dismissAll();
      if (isNativeTab(to)) {
        setTabParams(to, params);
        router.replace(TAB_ROUTE[to].path);
        return;
      }
      const k = putParams(params);
      router.replace({ pathname: '/screen/[name]', params: k ? { name: to, k } : { name: to } });
    },
    [router],
  );

  const replace = useCallback(
    (to: ScreenName, params: NavParams = EMPTY) => {
      if (isNativeTab(to)) return go(to, params);
      const k = putParams(params);
      router.replace({ pathname: '/screen/[name]', params: k ? { name: to, k } : { name: to } });
    },
    [router, go],
  );

  return useMemo(
    () => ({ screen, params: scope?.params ?? EMPTY, go, back, reset, replace, forgetBehind }),
    [screen, scope, go, back, reset, replace],
  );
}
