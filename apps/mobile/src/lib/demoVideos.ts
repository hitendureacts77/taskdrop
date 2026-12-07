/**
 * The three onboarding demo videos (plan task 1.33): real recordings of the app in a phone frame, one for people who
 * hire (jade), one for people who earn (royal blue) and one for the map. Each is a 720x1600 H.264 MP4 at 60 fps that
 * streams from the `app-media` bucket (migration 330) and is kept on the phone after the first play (expo-video
 * caching). Only the small poster pictures ship inside the app, so the first frame shows at once and the screen still
 * works with no internet (poster + captions).
 *
 * The videos were laid out on a 360x800 stage (design-dec6-demo/video2/stage.html) with labels, headlines, a bar and
 * buttons drawn in. The app shows only the phone out of each one (it never moves) and draws everything around it itself
 * (plan 1.38): so the three bars, the text and the colours are real and sharp. The numbers below must match that stage. Plain TypeScript, no React Native imports, so the unit tests can run it.
 */

/** The two sides of the app. */
export type DemoSide = 'hire' | 'earn';
export type DemoKey = DemoSide | 'map';
/** The colour behind the phone, one per video: h = Hire (jade), e = Earn (royal blue), m = the map (ink, for both sides). */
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
  /** Where the app stops it: the file ends on a drawn start card the app does not show. */
  end: number;
  chapters: DemoChapter[];
};

export const DEMO_VIDEOS: Record<DemoKey, DemoVideo> = {
  hire: {
    name: 'Hire',
    tint: 'h',
    path: 'onboarding/demo-hire-v3.mp4',
    total: 92.22,
    end: 88.82,
    chapters: [
      { start: 0, lab: 'Post a task', head: 'Ask for anything', sub: 'Type what you need, the way you would tell a friend.' },
      { start: 5.7, lab: 'Details', head: 'A few quick taps', sub: 'Pick a few details. TaskDrop writes the post for you.' },
      { start: 17, lab: 'Price', head: 'Set your price', sub: 'Choose what you will pay. It is held until you approve.' },
      { start: 26.65, lab: 'Post', head: 'Post it', sub: 'Check it once, then post. Workers nearby see it at once.' },
      { start: 33.77, lab: 'Offers', head: 'Offers come to you', sub: 'Workers can send their own price. Compare, then pick one.' },
      { start: 44.17, lab: 'Safe payment', head: 'Money waits safely', sub: 'You pay when you pick. It is held until the work is done.' },
      { start: 58.42, lab: 'Work done', head: 'See the proof', sub: 'Your worker marks it done and sends a photo.' },
      { start: 64.59, lab: 'Approve', head: 'Approve and pay', sub: 'Happy with it? Release the payment in one tap.' },
      { start: 77.59, lab: 'Rate', head: 'Rate your worker', sub: 'A few stars and a line help others choose.' },
    ],
  },
  earn: {
    name: 'Earn',
    tint: 'e',
    path: 'onboarding/demo-earn-v3.mp4',
    total: 78.22,
    end: 74.82,
    chapters: [
      { start: 0, lab: 'Find work', head: 'Find work near you', sub: 'Search or browse tasks near you, each with its price.' },
      { start: 14.15, lab: 'Your price', head: 'Send your price', sub: 'Take the posted price, or send your own with a short note.' },
      { start: 35.42, lab: 'Picked', head: 'You got the task', sub: 'The customer has paid. The money is held safely for you.' },
      { start: 43.75, lab: 'Start', head: 'Start the task', sub: 'Open it from My Work and tap Start when you begin.' },
      { start: 50.94, lab: 'Proof', head: 'Show the work', sub: 'Add a short note and a photo, then mark it done.' },
      { start: 63.64, lab: 'Get paid', head: 'Get paid', sub: 'Your share goes to your bank or UPI.' },
    ],
  },
  map: {
    name: 'Map',
    tint: 'm',
    path: 'onboarding/demo-map-v2.mp4',
    total: 88.74,
    end: 85.34,
    chapters: [
      { start: 0, lab: 'Pins', head: 'Pins with prices', sub: 'Every pin is a task near you. Zoom out and they group.' },
      { start: 11.6, lab: 'Move around', head: 'Find your way', sub: 'Move the map, then tap once to come back to where you are.' },
      { start: 24.52, lab: 'Tap a pin', head: 'Open any pin', sub: 'See the task and its price, then send an offer.' },
      { start: 43.64, lab: 'Filters', head: 'Only what you want', sub: 'Pick how far and the price. The map updates at once.' },
      { start: 61.76, lab: 'Hire map', head: 'Hiring? See workers', sub: 'Switch to Hire to see workers near you, then send one a task.' },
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
 * start card). A chapter's captions slide in over its first 0.7 s, so a press then still counts as this chapter.
 */
export function continueTarget(key: DemoKey, t: number): number | 'end' {
  const ch = DEMO_VIDEOS[key].chapters;
  const i = chapterIndexAt(key, t);
  return i + 1 < ch.length ? ch[i + 1].start : 'end';
}

/**
 * What "How TaskDrop works" plays, from the first open and from every "?" alike: all three videos, one bar each
 * (owner, 7 Dec 2026). The side the person is on comes first, then the other side, then the map.
 */
export function demoQueue(side: DemoSide): DemoKey[] {
  return [side, side === 'hire' ? 'earn' : 'hire', 'map'];
}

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

/** The 360x800 stage the video is drawn on. Its top strip (the drawn bar and Skip) is not shown. */
export const STAGE = { w: 360, h: 800, top: 30 } as const;

/**
 * Where the whole stage sits so that the part shown (from `top` down) fits a box of `w` x `h`, centred, and how many
 * points one stage pixel is.
 */
export function stageRect(w: number, h: number): { x: number; y: number; w: number; h: number; s: number } {
  const part = STAGE.h - STAGE.top;
  const s = Math.min(w / STAGE.w, h / part);
  return { x: (w - STAGE.w * s) / 2, y: (h - part * s) / 2 - STAGE.top * s, w: STAGE.w * s, h: STAGE.h * s, s };
}

/**
 * The parts of the stage, in stage pixels (from stage.html): the phone (cut out of the video), and what the app draws:
 * the Continue button along the bottom, the label and the captions.
 */
export const STAGE_SPOTS = {
  cont: { x: 22, y: 726, w: 316, h: 54 },
  lab: { x: 24, y: 36 },
  device: { x: 54, y: 64, w: 252, h: 557.1, r: 42 },
  /** The captions sit above the Continue button: bottom edge 92 px from the stage's bottom. */
  capBottom: 92,
} as const;

/**
 * The colours behind the phone, top to bottom: deep enough for white text (7:1 or more) on every part. They belong to
 * this full-screen demo in light and dark alike, so they live here and not in theme.ts. `button` is the ink on the
 * white Continue button.
 */
export const DEMO_TINTS: Record<DemoTint, { edge: readonly (readonly [number, string])[]; button: string }> = {
  h: { edge: [[0, '#08604C'], [0.45, '#075241'], [1, '#032C22']], button: '#085C49' },
  e: { edge: [[0, '#2448C6'], [0.45, '#1E3DAA'], [1, '#101F5E']], button: '#2145C0' },
  m: { edge: [[0, '#2A3642'], [0.45, '#1D262F'], [1, '#0B0F13']], button: '#1D262F' },
};
