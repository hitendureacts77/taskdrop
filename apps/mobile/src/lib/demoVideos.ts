/**
 * Onboarding films (plan 1.33, 1.38). The app streams and caches the versioned MP4s, and ships a still for each
 * chapter so all three walkthroughs work offline or with reduced motion. Keep chapter starts in sync with each edit.
 */

/** The two sides of the app. */
export type DemoSide = 'hire' | 'earn';
export type DemoKey = DemoSide | 'map';
/** The colour behind the picture, one per video: h = Hire (jade), e = Earn (royal blue), m = the map (ink, for both sides). */
export type DemoTint = 'h' | 'e' | 'm';

export type DemoChapter = { lab: string; head: string; sub: string; start: number };
export type DemoVideo = {
  /** The name on its bar. */
  name: string;
  tint: DemoTint;
  /** Path inside the `app-media` bucket. A new cut gets a new name, so a kept copy on a phone is never stale. */
  path: string;
  /** Seconds. */
  total: number;
  chapters: DemoChapter[];
};

export const DEMO_VIDEOS: Record<DemoKey, DemoVideo> = {
  hire: {
    name: 'Hire',
    tint: 'h',
    path: 'onboarding/demo-hire-v4.mp4',
    total: 40,
    chapters: [
      { start: 0, lab: 'Post a task', head: 'What do you need?', sub: 'Describe it in your own words, like “Teach my mom to video-call.”' },
      { start: 6, lab: 'Details', head: 'Add a few details', sub: 'Choose who it’s for and whether you need help online or in person.' },
      { start: 11, lab: 'Budget', head: 'Set your budget', sub: 'Enter a price, check the details and tap Post my task.' },
      { start: 17, lab: 'Offers', head: 'Choose a worker', sub: 'Compare prices, reviews and notes before you choose an offer.' },
      { start: 23, lab: 'Payment', head: 'Check the total', sub: 'Review the fee and pay in the app. TaskDrop holds the payment.' },
      { start: 28, lab: 'Review', head: 'Check the work', sub: 'Read the worker’s note and look at the proof. You can ask for changes.' },
      { start: 33, lab: 'Approval', head: 'Approve and rate', sub: 'Happy with the work? Release the payment and leave a review.' },
    ],
  },
  earn: {
    name: 'Earn',
    tint: 'e',
    path: 'onboarding/demo-earn-v4.mp4',
    total: 34,
    chapters: [
      { start: 0, lab: 'Find work', head: 'Find a task that fits', sub: 'Search for work nearby or online. Open a task to check the details.' },
      { start: 6, lab: 'Offer', head: 'Name your price', sub: 'Accept the budget or send your own price with a short note.' },
      { start: 13, lab: 'Confirmation', head: 'Wait for payment', sub: 'Check your notifications. Start once the customer has paid.' },
      { start: 18, lab: 'My work', head: 'Swipe to start', sub: 'Open the task in My work. Swipe to start when you’re ready.' },
      { start: 23, lab: 'Proof', head: 'Show what you did', sub: 'Add a note and a photo, then tap Mark work done.' },
      { start: 29, lab: 'Payout', head: 'Get paid', sub: 'After approval, TaskDrop sends your share to your bank or UPI.' },
    ],
  },
  map: {
    name: 'Map',
    tint: 'm',
    path: 'onboarding/demo-map-v3.mp4',
    total: 30,
    chapters: [
      { start: 0, lab: 'Map', head: 'See nearby tasks', sub: 'Prices mark tasks on the map. Zoom out to see more areas.' },
      { start: 6, lab: 'Location', head: 'Find your way back', sub: 'Drag to explore. Tap the location button to return to your area.' },
      { start: 11, lab: 'Task details', head: 'Tap a price', sub: 'Check the task and its budget. Interested? Tap Send offer.' },
      { start: 17, lab: 'Filters', head: 'Narrow your search', sub: 'Use Filters to choose a distance and price range.' },
      { start: 23, lab: 'Hire', head: 'Find a worker', sub: 'Switch to Hire and tap a worker on the map to send them a task.' },
    ],
  },
};

/**
 * The address the app plays a video from: the app-media function, which answers with a short-lived signed link to the
 * private bucket. The address itself never changes, so the phone's kept copy is found again. `base` is
 * EXPO_PUBLIC_SUPABASE_URL (staging or production).
 */
export function demoUrl(key: DemoKey, base: string | null | undefined): string | null {
  const b = (base ?? '').replace(/\/+$/, '');
  if (!b) return null;
  return `${b}/functions/v1/app-media/${DEMO_VIDEOS[key].path}`;
}

/** The chapter on screen at `t` seconds (the last one whose start has passed). */
export function chapterIndexAt(key: DemoKey, t: number): number {
  const ch = DEMO_VIDEOS[key].chapters;
  let i = 0;
  for (let k = 0; k < ch.length; k++) if (t + 0.05 >= ch[k].start) i = k;
  return i;
}

/**
 * Where Continue goes from `t`: the next chapter's start, or 'end' from the last chapter (the next video, or the
 * start card).
 */
export function continueTarget(key: DemoKey, t: number): number | 'end' {
  const ch = DEMO_VIDEOS[key].chapters;
  const i = chapterIndexAt(key, t);
  return i + 1 < ch.length ? ch[i + 1].start : 'end';
}

/**
 * What "How TaskDrop works" plays, from the first open and from every "?" alike: all three videos, one bar each
 * (owner, 7 Dec 2026). Always in this order, whichever side the person is on: Hire, Earn, Map (owner, same day).
 */
export const DEMO_QUEUE: readonly DemoKey[] = ['hire', 'earn', 'map'];

/**
 * After Continue the player may still report the time it was at before the jump. Until it has arrived (or this many
 * ms went by), an earlier time is ignored, so the captions do not flick back and a quick second press goes on.
 */
export const SEEK_SETTLE_MS = 2500;
export function staleAfterSeek(seek: { to: number; at: number } | null, t: number, now: number): boolean {
  return seek !== null && now - seek.at < SEEK_SETTLE_MS && t < seek.to - 0.1;
}

/**
 * Tells a real end of a video from a false one. Android's player says "played to end" for a player that has no video in
 * it yet (a "?" tap then closed the demo before it began, owner's 6 Dec recording), and a video started again may first
 * report the time it stopped at. So an end counts only once this showing has been seen playing before the end.
 */
export function endGate(end: number): { time: (t: number) => boolean; ended: () => boolean } {
  let armed = false;
  return {
    time: (t) => {
      if (t > 0 && t < end - 1) armed = true;
      return armed && t >= end - 0.05;
    },
    ended: () => armed,
  };
}

/**
 * Each 720×1160 film ends with a 260 px caption strip below the 4:5 picture. Crop it from the bottom and use
 * live text. Reserve three lines on narrow phones, and keep the action readable by shrinking the picture first.
 * The inputs are the space under the tabs, excluding system insets.
 */
export function stageRect(w: number, h: number) {
  const width = Math.max(1, Math.min(w - 32, 440));
  const footer = width < 350 ? 232 : 210;
  const frame = Math.min(width, Math.max(160, (h - footer) * 4 / 5));
  return { width, frame, height: frame * 900 / 720, videoHeight: frame * 1160 / 720 };
}

/**
 * The colours behind the phone, top to bottom: deep enough for white text (7:1 or more) on every part. They belong to
 * this full-screen demo in light and dark alike, so they live here and not in theme.ts. `button` is the ink on the
 * white Continue button.
 */
export const DEMO_TINTS: Record<DemoTint, { edge: readonly (readonly [number, string])[]; button: string; label: string }> = {
  h: { edge: [[0, '#08604C'], [0.45, '#075241'], [1, '#032C22']], button: '#085C49', label: '#ACF6E1' },
  e: { edge: [[0, '#2448C6'], [0.45, '#1E3DAA'], [1, '#101F5E']], button: '#2145C0', label: '#C7DCFF' },
  m: { edge: [[0, '#2A3642'], [0.45, '#1D262F'], [1, '#0B0F13']], button: '#1D262F', label: '#CFDFED' },
};
