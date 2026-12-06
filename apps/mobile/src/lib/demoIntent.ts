/**
 * The small part of the demo (plan task 1.33) that the splash and setup need, kept apart from demoVideos.ts so the
 * website's first script does not carry the video chapters (scripts/check-web-size.mjs).
 */

/** The one choice in onboarding: I want to hire, or I want to earn (kept on the device by demoSide.ts). */
export type DemoSide = 'hire' | 'earn';

/** The intent setup saves for the pick (profile `intent`): hire = post, earn = earn, no pick = both. */
export function intentForSide(side: DemoSide | null): 'post' | 'earn' | 'both' {
  return side === 'hire' ? 'post' : side === 'earn' ? 'earn' : 'both';
}

/** Device key: whether this device has played the demo. */
export const DEMO_SEEN_KEY = 'taskdrop.demo.seen.v1';
