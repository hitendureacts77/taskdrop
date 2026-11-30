/**
 * The widgets' own colours (docs/design/home-widgets, approved 30 Nov). A home-screen widget is drawn by the
 * launcher, outside the app's theme, so it follows the phone's light/dark setting with these fixed values. Earn is
 * always blue and Hire always green (lib/roleColours.ts).
 */
export type WidgetPalette = {
  bg: `#${string}`;
  ink: `#${string}`;
  muted: `#${string}`;
  earn: `#${string}`;
  hire: `#${string}`;
  urgent: `#${string}`;
  line: `#${string}` | `rgba(${number}, ${number}, ${number}, ${number})`;
};

export const WIDGET_DARK: WidgetPalette = {
  bg: '#1A1A1D',
  ink: '#FFFFFF',
  muted: '#A1A1A8',
  earn: '#8FA8FF',
  hire: '#5FD3AE',
  urgent: '#FF7B7F',
  line: 'rgba(255, 255, 255, 0.09)',
};

export const WIDGET_LIGHT: WidgetPalette = {
  bg: '#FFFFFF',
  ink: '#121417',
  muted: '#5F6368',
  earn: '#1E40AF',
  hire: '#0A6F58',
  urgent: '#C62828',
  line: '#E6E8E3',
};

/** The four widgets, by the names registered in app.config.js (the native class names come from these). */
export const WIDGET_NAMES = ['EarnSmall', 'EarnMedium', 'HireSmall', 'HireMedium'] as const;
export type WidgetName = (typeof WIDGET_NAMES)[number];
export const isWidgetName = (v: string): v is WidgetName => (WIDGET_NAMES as readonly string[]).includes(v);
