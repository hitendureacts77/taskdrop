/**
 * TaskDrop theme tokens — design system v2 (Taskdrop version 2.0 redesign,
 * SYS-Foundations). Jade means hiring and protected money; royal blue means
 * earning (the Earn side swaps the accent set, see RoleTheme); violet is the
 * AI writer and the remote tag; gold is verified and levels; coral is late,
 * problems and urgent. Light and dark are both first-class and role-consistent.
 *
 * The names are the app's original ones (purple is the Earn blue, signal is
 * coral) so every screen keeps reading the same keys.
 */
export type Palette = {
  bg: string;
  surface: string;
  surface2: string;
  line: string;
  ink: string; // headings / strong text
  text: string; // body
  muted: string; // secondary
  accent: string;
  accentDeep: string;
  accentSoft: string;
  accentBorder: string;
  gold: string;
  goldSoft: string;
  goldInk: string;
  signal: string;
  signalDeep: string;
  signalSoft: string;
  /** Coral FILL behind white text (count badges, the NEW tag): the deep shade in both themes (B174). Never for text. */
  signalFill: string;
  purple: string;
  /** Earn-blue text and icons on surface, bg and purpleSoft: 4.5:1 or more in both themes (dark is the light tint). */
  purpleDeep: string;
  /** Earn-blue FILL behind white text (avatars, count badges): the deep shade in both themes. Never for text. */
  purpleFill: string;
  /** Earn-blue tinted background, for "remote"/earn tags on either side. */
  purpleSoft: string;
  ai: string;
  /** AI-violet tinted background and its readable ink. */
  aiSoft: string;
  aiInk: string;
  blue: string;
  /** Blue text on purpleSoft in the blue Badge tone: deeper than blue in light, same as blue in dark. */
  blueDeep: string;
  /** Text and icons on coral (signalDeep) fills. */
  onSignal: string;
  /** Text and icons on gold fills. */
  onGold: string;
  onAccent: string;
  /** Background for big cards with white text (balances, summaries): dark enough in both themes. */
  hero: string;
  /** The three stops of the diagonal hero gradient (light → deep). */
  heroFrom: string;
  heroMid: string;
  heroTo: string;
  /** Filled buttons: deep jade in light (6.1:1 with white), jade in dark (with ink text). */
  btn: string;
  onBtn: string;
  /** The "Continue with WhatsApp" button (plan S.6): WhatsApp green with dark text, 4.5:1 or more in both themes. */
  waBtn: string;
  onWaBtn: string;
  /** Presence: "Active now". */
  online: string;
  /**
   * Emergency tasks (the Emergency button, flag 'emergency'): the one place red is used. Fill behind white text; the deep
   * shade for red text and icons on surface and nowSoft; the soft tint; light text on the red fill.
   */
  nowFill: string;
  nowDeep: string;
  nowSoft: string;
  onNowSoft: string;
  onNow: string;
  /** Soft drop shadow colour for cards in light; dark uses borders only. */
  shadow: string;
};

export const light: Palette = {
  bg: '#F3F4F1',
  surface: '#FFFFFF',
  surface2: '#ECEEE9',
  line: '#E2E5DF',
  ink: '#121417',
  text: '#3F444A',
  muted: '#5F6368',
  accent: '#0E8F72',
  accentDeep: '#0A6F58',
  accentSoft: '#E7F5EF',
  accentBorder: '#BFE3D5',
  gold: '#E0A85A',
  goldSoft: '#FBF1E0',
  goldInk: '#8A5A12',
  signal: '#E0724A',
  // A shade deeper than #B4512C, which read 4.42:1 on signalSoft in the URGENT badge (B174).
  signalDeep: '#A8461F',
  signalSoft: '#FBEDE7',
  signalFill: '#B4512C',
  purple: '#2F5BEA',
  purpleDeep: '#1E40AF',
  purpleFill: '#1E40AF',
  purpleSoft: '#EAF0FE',
  ai: '#7F77DD',
  aiSoft: '#F0EFFC',
  aiInk: '#5148C2',
  blue: '#4A90D9',
  blueDeep: '#2A6CB8',
  onSignal: '#FFFFFF',
  onGold: '#FFFFFF',
  onAccent: '#FFFFFF',
  hero: '#0A6F58',
  heroFrom: '#0D8A6F',
  heroMid: '#0A6F58',
  heroTo: '#064A3B',
  btn: '#0A6F58',
  onBtn: '#FFFFFF',
  waBtn: '#25D366',
  onWaBtn: '#0B3D22',
  online: '#12804A',
  nowFill: '#C62828',
  nowDeep: '#A61B1B',
  nowSoft: '#FDECEC',
  onNowSoft: '#FFE4E4',
  onNow: '#FFFFFF',
  shadow: '#121417',
};

export const dark: Palette = {
  bg: '#0E1012',
  surface: '#16191C',
  surface2: '#1E2226',
  line: '#2A2F34',
  ink: '#F2F3F1',
  text: '#C9CDD2',
  muted: '#9AA0A6',
  accent: '#2FBF96',
  accentDeep: '#57D1AE',
  accentSoft: '#12271F',
  accentBorder: '#1E3A30',
  gold: '#E0A85A',
  goldSoft: '#2A2216',
  goldInk: '#E8BE80',
  signal: '#E0724A',
  signalDeep: '#F08A66',
  signalSoft: '#2C1A14',
  signalFill: '#B4512C',
  purple: '#6B8CFF',
  purpleDeep: '#9DB4FF',
  purpleFill: '#4F6FE8',
  purpleSoft: '#172036',
  ai: '#A39CF0',
  aiSoft: '#1E1C33',
  aiInk: '#A9A3F2',
  blue: '#5AA0E6',
  blueDeep: '#5AA0E6',
  onSignal: '#1A0C06',
  onGold: '#1A0C06',
  onAccent: '#04140D',
  hero: '#0B5E4B',
  heroFrom: '#0E8F72',
  heroMid: '#0B5E4B',
  heroTo: '#06372C',
  btn: '#2FBF96',
  onBtn: '#04140D',
  waBtn: '#2BD46E',
  onWaBtn: '#052E16',
  online: '#4ADE9A',
  nowFill: '#C62828',
  nowDeep: '#FF9A9A',
  nowSoft: '#2C1416',
  onNowSoft: '#FFE4E4',
  onNow: '#FFFFFF',
  shadow: '#000000',
};

/**
 * White text on the hero gradient (B174). A white-tinted chip lightened the hero under its 12 px label to
 * 4.38:1; a dark tint keeps it above 4.5:1 even on the gradient's lightest stop. Small hero text is full
 * white for the same reason (0.82 white measured 4.25:1).
 */
export const onHero = {
  text: '#FFFFFF',
  /** Labels and notes on a deep hero card, and the rule between its two figures (the Wallet). */
  textSoft: 'rgba(255,255,255,0.85)',
  line: 'rgba(255,255,255,0.3)',
  chip: 'rgba(0,0,0,0.16)',
  chipHover: 'rgba(0,0,0,0.24)',
  /** Letters on white circles and white buttons on a hero: the deep Earn blue, the same in both themes. */
  letter: light.purpleDeep,
  /** The same on the Hire (jade) side: the deep jade, the same in both themes. */
  letterHire: light.accentDeep,
  /** Presence ("Active now") on a hero band: the band is deep in both themes, so the light green reads on both. */
  online: dark.online,
} as const;

/** Plus Jakarta Sans families (from @expo-google-fonts/plus-jakarta-sans).
 *  RN needs a distinct family per weight rather than a numeric fontWeight. */
export const fonts = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  extrabold: 'PlusJakartaSans_800ExtraBold',
} as const;

/**
 * The family to put on a text style. On the website the system face is named behind it: the page draws before
 * the font file arrives, and without a second name the browser would use its serif default meanwhile.
 */
export function fontFamilyFor(weight?: string): string {
  const family = faceFor(weight);
  return process.env.EXPO_OS === 'web' ? `${family}, system-ui, sans-serif` : family;
}

function faceFor(weight?: string): string {
  switch (weight) {
    case '900':
    case '800':
      return fonts.extrabold;
    case '700':
      return fonts.bold;
    case '600':
      return fonts.semibold;
    case '500':
      return fonts.medium;
    default:
      return fonts.regular;
  }
}

/** Space scale: 4 · 8 · 12 · 16 · 20 · 24 · 32. */
export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, gutter: 20, xl: 24, xxl: 32, xxxl: 48 } as const;
/** Radius scale: 8 tag · 14 input · 18 card · 22 hero · 26 sheet · pill. */
export const radius = { sm: 8, md: 14, lg: 18, xl: 22, sheet: 26, pill: 999 } as const;

export const typography = {
  display: { fontSize: 34, fontWeight: '800' as const, letterSpacing: -1 },
  h1: { fontSize: 26, fontWeight: '800' as const, letterSpacing: -0.7 },
  h2: { fontSize: 18, fontWeight: '800' as const, letterSpacing: -0.35 },
  h3: { fontSize: 15, fontWeight: '700' as const },
  body: { fontSize: 15, fontWeight: '400' as const },
  label: { fontSize: 13, fontWeight: '600' as const },
  caption: { fontSize: 12, fontWeight: '500' as const },
  mono: { fontSize: 12, fontWeight: '600' as const },
} as const;

/**
 * The desktop web standard (plan task 1.27; design canvas "One component standard"). Used from 1024 px wide on
 * the website only: the Android app and phone-width web keep the sizes above. Ask `useLayout().desktop` (or
 * `isDesktopWeb()` outside a component) and read these instead of writing one-off numbers. Sizes are layout px,
 * like the rest of the app. The spacing steps are `spacing` xs 4, sm 8, md 12, lg 16, xl 24, xxl 32, xxxl 48.
 */
export const desktopUi = {
  /** Six text sizes and no others. */
  type: {
    pageTitle: { fontSize: 40, fontWeight: '800' as const, letterSpacing: -0.8 },
    section: { fontSize: 24, fontWeight: '700' as const, letterSpacing: -0.4 },
    cardTitle: { fontSize: 18, fontWeight: '700' as const, letterSpacing: -0.2 },
    body: { fontSize: 15, fontWeight: '400' as const },
    label: { fontSize: 13, fontWeight: '600' as const },
    badge: { fontSize: 12, fontWeight: '700' as const },
  },
  /** Nothing is drawn smaller than this (`tx()` holds the floor). */
  minFontSize: 12,
  /** Radii: 10 small controls, 12 buttons and fields, 16 cards, 24 hero and dialogs. */
  radius: { control: 10, button: 12, field: 12, card: 16, hero: 24 },
  /** Two button heights: `lg` for a form's main action, `md` inside cards, rows and bars. */
  button: {
    lg: { height: 48, radius: 12, padX: 24, fontSize: 16 },
    md: { height: 40, radius: 10, padX: 18, fontSize: 14 },
  },
  /** A text box is as tall as the big button; its label sits above it. */
  field: { height: 48, radius: 12, padX: 14, fontSize: 16, focusWidth: 2 },
  /** One card: 1 px edge, no shadow. */
  card: { radius: 16, padding: 16 },
  /** A form is one column, at most this wide, centred in its panel. */
  formMaxWidth: 440,
  /** Hover on a filled control: 6% lighter. */
  hoverBrightness: 1.06,
} as const;

/** A card's corner on desktop: whatever the phone asks for, snapped to the desktop set. Pills stay pills. */
export function desktopRadius(r: number): number {
  if (r >= radius.pill || r <= 10) return r;
  if (r <= 13) return desktopUi.radius.button;
  if (r <= 20) return desktopUi.radius.card;
  return desktopUi.radius.hero;
}

/**
 * Motion tokens (SYS-Motion). Exits are faster than entrances; loops only run
 * while something is genuinely live. Everything respects Reduce Motion (see
 * lib/motion.ts).
 */
export const motion = {
  press: 120,
  pressScale: 0.97,
  ui: 250,
  push: 360,
  pushDistance: 24,
  sheetIn: 380,
  sheetOut: 220,
  stagger: 60,
  staggerMax: 6,
  celebrate: 1200,
  /** Task 1.19 I, "Alive, gently": a soft ring round a live dot, once every this many ms. */
  liveRing: 2200,
  /** A "1 new" badge pops once (scale 0.7 to 1) in this many ms when it appears. */
  pop: 500,
  /** Spring for chips, toggles and selected cards (≈ cubic-bezier(.34,1.56,.64,1)). */
  spring: { friction: 6, tension: 160 },
} as const;

export type Theme = {
  colors: Palette;
  spacing: typeof spacing;
  radius: typeof radius;
  typography: typeof typography;
  motion: typeof motion;
  isDark: boolean;
};

export function makeTheme(isDark: boolean): Theme {
  return { colors: isDark ? dark : light, spacing, radius, typography, motion, isDark };
}
