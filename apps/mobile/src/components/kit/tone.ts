import { useTheme } from '../../providers/ThemeProvider';

/** `you` = waiting on you: the mode colour with a ring (gold now means verified only). */
export type Tone = 'accent' | 'you' | 'gold' | 'signal' | 'blue' | 'purple' | 'neutral';

export function toneColors(t: ReturnType<typeof useTheme>, tone: Tone) {
  switch (tone) {
    case 'gold':
      return { fg: t.colors.goldInk, bg: t.colors.goldSoft };
    case 'signal':
      return { fg: t.colors.signalDeep, bg: t.colors.signalSoft };
    case 'you':
      return { fg: t.colors.accentDeep, bg: t.colors.accentSoft };
    case 'blue':
      return { fg: t.colors.blueDeep, bg: t.colors.purpleSoft };
    case 'purple':
      return { fg: t.isDark ? t.colors.purpleDeep : t.colors.purple, bg: t.colors.purpleSoft };
    case 'neutral':
      return { fg: t.colors.text, bg: t.colors.surface2 };
    default:
      return { fg: t.colors.accentDeep, bg: t.colors.accentSoft };
  }
}
