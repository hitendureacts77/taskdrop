import { useSyncExternalStore } from 'react';

/**
 * Whether the "Get the app" bar is on screen. The Home install card reads it so a phone never shows two install
 * banners at once: while the bar is up, the card waits. Pure of react-native so the rule is tested in node.
 */
let shown = false;
const listeners = new Set<() => void>();

export function setAppBannerShown(next: boolean) {
  if (next === shown) return;
  shown = next;
  listeners.forEach((l) => l());
}

export function appBannerShown(): boolean {
  return shown;
}

/** The install card is hidden on a phone-width screen while the app bar shows. */
export function installCardHidden(narrow: boolean, bannerShown: boolean): boolean {
  return narrow && bannerShown;
}

export function useAppBannerShown(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => shown,
    () => false,
  );
}
