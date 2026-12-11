import { useTheme } from '../../providers/ThemeProvider';
import type { TaskWithPoster } from '../../data/api';
import { type MapTone } from '../JobsMap';
import { hireColours } from '../MapMarkers';

/** A job on the map or in its list. `remote`: a from-home job, which has no pin and no distance. */
export type MapJob = TaskWithPoster & { km: number; fresh: boolean; remote?: boolean };

/** Each list row is this tall, so the list can scroll a picked row into view. */
export const ROW_H = 64;
export const ROW_GAP = 4;

/** The colours of one side: jobs in the mode's accent, helpers always in the Hire jade (as on the map; owner rule). */
export function useTone(tone: MapTone) {
  const t = useTheme();
  if (tone === 'people') {
    const hire = hireColours(t.isDark);
    return { hue: hire.side, soft: hire.soft, ink: hire.deep, border: hire.side };
  }
  return { hue: t.colors.accent, soft: t.colors.accentSoft, ink: t.colors.accentDeep, border: t.colors.accentBorder };
}
