/**
 * Remembers what Expo last said about the newest Android build, for the public download link
 * (`supabase/functions/app-download`). Anyone can open that link, so no number of visits may turn into as many
 * questions to Expo (R11):
 *   - a good answer is kept 60 seconds;
 *   - a failed or empty answer is kept 15 seconds, and reported once, not once per visit;
 *   - visits that arrive while Expo is being asked wait for that one question.
 * While Expo fails, the last good build is handed out for up to 10 minutes.
 *
 * No Deno imports, so the tests run it with Node.
 */

import type { LatestApk } from "./latestApk.ts";

export const FRESH_MS = 60_000;
export const STALE_MS = 10 * 60_000;
export const QUIET_MS = 15_000;

export class ApkKeeper {
  private kept: { at: number; apk: LatestApk } | null = null;
  /** The last answer that was no build: `failed` when Expo could not be asked, else Expo said there is none. */
  private none: { at: number; failed: boolean } | null = null;
  private asking: Promise<LatestApk | null> | null = null;
  private readonly ask: () => Promise<LatestApk | null>;
  private readonly onFail: (e: unknown) => void;
  private readonly now: () => number;

  constructor(ask: () => Promise<LatestApk | null>, onFail: (e: unknown) => void, now: () => number = Date.now) {
    this.ask = ask;
    this.onFail = onFail;
    this.now = now;
  }

  /** The newest build, or null when there is none to give. Never throws. */
  newest(): Promise<LatestApk | null> {
    const now = this.now();
    if (this.kept && now - this.kept.at < FRESH_MS) return Promise.resolve(this.kept.apk);
    if (this.none && now - this.none.at < QUIET_MS) return Promise.resolve(this.none.failed ? this.lastGood() : null);
    this.asking ??= this.askOnce().finally(() => {
      this.asking = null;
    });
    return this.asking;
  }

  private async askOnce(): Promise<LatestApk | null> {
    try {
      const apk = await this.ask();
      if (apk) {
        this.kept = { at: this.now(), apk };
        this.none = null;
      } else {
        this.none = { at: this.now(), failed: false };
      }
      return apk;
    } catch (e) {
      this.none = { at: this.now(), failed: true };
      this.onFail(e);
      return this.lastGood();
    }
  }

  private lastGood(): LatestApk | null {
    return this.kept && this.now() - this.kept.at < STALE_MS ? this.kept.apk : null;
  }
}
