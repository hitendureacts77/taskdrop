/**
 * Which code Sentry should say was running (full app review, 30 Nov 2026, H7). Every build and every
 * over-the-air update of one app version used to look the same, so a bad update could not be told from
 * the build under it.
 *
 *   the build's own code, or the website   release "1.1.0"
 *   a downloaded update                    release "1.1.0+ota.<first 8 characters of the update id>"
 *
 * The short id in the release name is also short enough that the scrubber (lib/scrub.ts) can never read
 * it as a phone number. Source maps are matched by the bundle's Debug ID, not by this name, so uploads
 * need no change.
 */
export type RunningUpdate = {
  /** expo-updates `updateId`: null on the web and when updates are off. */
  updateId?: string | null;
  /** True when the code running is the one built into the app. */
  isEmbeddedLaunch?: boolean;
};

export function sentryRelease(version: string | undefined, update: RunningUpdate): { release?: string; updateId?: string } {
  const updateId = update.updateId ? update.updateId.toLowerCase() : undefined;
  const overTheAir = updateId && !update.isEmbeddedLaunch;
  return {
    release: version && overTheAir ? `${version}+ota.${updateId.slice(0, 8)}` : version,
    updateId,
  };
}
