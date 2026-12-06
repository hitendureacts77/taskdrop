/**
 * The three onboarding demo videos (plan task 1.33): real recordings of the app in a phone frame, one for people who
 * hire (jade), one for people who earn (royal blue) and one for the map. Each is a 720x1600 H.264 MP4 at 60 fps that
 * streams from the `app-media` bucket (migration 330) and is kept on the phone after the first play (expo-video
 * caching). Only the small poster pictures ship inside the app, so the first frame shows at once and the screen still
 * works with no internet (poster + captions).
 *
 * The labels, headlines, lines and the Continue button, Skip and the start card are drawn INTO the video, laid out on
 * a 360x800 stage (design-dec6-demo/video2/stage.html). The app puts real buttons over the same spots, so the numbers
 * below must match that stage. Plain TypeScript, no React Native imports, so the unit tests can run it.
 */

/** The two sides of the app; also the two pills on the demo. */
export type DemoSide = 'hire' | 'earn';
export type DemoKey = DemoSide | 'map';
/** h = Hire (jade), e = Earn (royal blue): the colour behind the phone. */
export type DemoTint = 'h' | 'e';

export type DemoChapter = { lab: string; head: string; sub: string; start: number; tint: DemoTint };
export type DemoVideo = {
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
    path: 'onboarding/demo-hire-v2.mp4',
    total: 92.22,
    end: 88.82,
    chapters: [
      { start: 0, tint: 'h', lab: 'Post a task', head: 'Ask for anything', sub: 'Type what you need, the way you would tell a friend.' },
      { start: 5.7, tint: 'h', lab: 'Details', head: 'A few quick taps', sub: 'Pick a few details. TaskDrop writes the post for you.' },
      { start: 17, tint: 'h', lab: 'Price', head: 'Set your price', sub: 'Choose what you will pay. It is held until you approve.' },
      { start: 26.65, tint: 'h', lab: 'Post', head: 'Post it', sub: 'Check it once, then post. Workers nearby see it at once.' },
      { start: 33.77, tint: 'h', lab: 'Offers', head: 'Offers come to you', sub: 'Workers can send their own price. Compare, then pick one.' },
      { start: 44.17, tint: 'h', lab: 'Safe payment', head: 'Money waits safely', sub: 'You pay when you pick. It is held until the work is done.' },
      { start: 58.42, tint: 'h', lab: 'Work done', head: 'See the proof', sub: 'Your worker marks it done and sends a photo.' },
      { start: 64.59, tint: 'h', lab: 'Approve', head: 'Approve and pay', sub: 'Happy with it? Release the payment in one tap.' },
      { start: 77.59, tint: 'h', lab: 'Rate', head: 'Rate your worker', sub: 'A few stars and a line help others choose.' },
    ],
  },
  earn: {
    path: 'onboarding/demo-earn-v2.mp4',
    total: 78.22,
    end: 74.82,
    chapters: [
      { start: 0, tint: 'e', lab: 'Find work', head: 'Find work near you', sub: 'Search or browse tasks near you, each with its price.' },
      { start: 14.15, tint: 'e', lab: 'Your price', head: 'Send your price', sub: 'Take the posted price, or send your own with a short note.' },
      { start: 35.42, tint: 'e', lab: 'Picked', head: 'You got the task', sub: 'The customer has paid. The money is held safely for you.' },
      { start: 43.75, tint: 'e', lab: 'Start', head: 'Start the task', sub: 'Open it from My Work and tap Start when you begin.' },
      { start: 50.94, tint: 'e', lab: 'Proof', head: 'Show the work', sub: 'Add a short note and a photo, then mark it done.' },
      { start: 63.64, tint: 'e', lab: 'Get paid', head: 'Get paid', sub: 'Your share goes to your bank or UPI.' },
    ],
  },
  map: {
    path: 'onboarding/demo-map-v2.mp4',
    total: 88.74,
    end: 85.34,
    chapters: [
      { start: 0, tint: 'e', lab: 'Map', head: 'Pins with prices', sub: 'Every pin is a task near you. Zoom out and they group.' },
      { start: 11.6, tint: 'e', lab: 'Move around', head: 'Find your way', sub: 'Move the map, then tap once to come back to where you are.' },
      { start: 24.52, tint: 'e', lab: 'Tap a pin', head: 'Open any pin', sub: 'See the task and its price, then send an offer.' },
      { start: 43.64, tint: 'e', lab: 'Filters', head: 'Only what you want', sub: 'Pick how far and the price. The map updates at once.' },
      { start: 61.76, tint: 'h', lab: 'Hire map', head: 'Hiring? See workers', sub: 'Switch to Hire to see workers near you, then send one a task.' },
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

/** What "How TaskDrop works" plays, from the first open and from every "?" alike: that side's video, then the map. */
export function demoQueue(side: DemoSide): DemoKey[] {
  return [side, 'map'];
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

/** The 360x800 stage the video is drawn on. */
export const STAGE = { w: 360, h: 800 } as const;

/** Where the video sits inside a box of `w` x `h` (contain, centred), and how many points one stage pixel is. */
export function stageRect(w: number, h: number): { x: number; y: number; w: number; h: number; s: number } {
  const s = Math.min(w / STAGE.w, h / STAGE.h);
  const vw = STAGE.w * s;
  const vh = STAGE.h * s;
  return { x: (w - vw) / 2, y: (h - vh) / 2, w: vw, h: vh, s };
}

/**
 * The parts of the stage the app draws or presses, in stage pixels (from stage.html): the Skip word top right, the
 * Continue button along the bottom, the phone, the label and the captions.
 */
export const STAGE_SPOTS = {
  skip: { x: 280, y: 0, w: 80, h: 48 },
  cont: { x: 22, y: 726, w: 316, h: 54 },
  track: { x: 24, y: 22, w: 254, h: 4 },
  lab: { x: 24, y: 36 },
  device: { x: 54, y: 64, w: 252, h: 557.1, r: 42 },
  /** The captions sit above the Continue button: bottom edge 92 px from the stage's bottom. */
  capBottom: 92,
} as const;


/**
 * The colours drawn behind the phone in the videos (sampled from the files), so the bands the app adds above and
 * below the video on a taller or wider screen, and the poster screen shown while a video loads, match it exactly.
 * `edge` runs down the video's side, from 0 (top) to 1 (bottom). They are part of the video, not the app's theme, so they live here and not in theme.ts.
 */
export const DEMO_TINTS: Record<DemoTint, { edge: readonly (readonly [number, string])[]; button: string }> = {
  h: { edge: [[0, '#096752'], [0.22, '#0B745D'], [0.45, '#096952'], [0.65, '#064C3C'], [0.82, '#043A2D'], [1, '#043A2D']], button: '#0A6F58' },
  e: { edge: [[0, '#2A51D3'], [0.22, '#2F5BEA'], [0.45, '#2A52D5'], [0.65, '#1D3A9C'], [0.82, '#152A79'], [1, '#152A79']], button: '#2F5BEA' },
};
