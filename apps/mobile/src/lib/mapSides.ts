/**
 * The full map's "Show" switch (plan D26, task 1.29): each mode sees one side of the map.
 * Hire sees workers, Earn sees tasks. The other side stays in the switch with a lock, and
 * tapping it opens the "… are in … mode" sheet instead of changing the map.
 *
 * The switch is drawn on every full map (the Explore / Find work tab, the route opened
 * from Home, the desktop panel), in both modes. Your own side comes first.
 *
 * Pure, so it runs in Node tests.
 */

export type MapSide = 'jobs' | 'people';

export type SideOption = { value: MapSide; label: string; locked?: boolean; lockedHint?: string };

/** The side a mode shows: Hire (poster) sees workers, Earn (worker) sees tasks. */
export const ownSide = (poster: boolean): MapSide => (poster ? 'people' : 'jobs');

/** The switch's two options, your own side first and the other one locked. */
export function sideOptions(poster: boolean): SideOption[] {
  return poster
    ? [
        { value: 'people', label: 'Workers' },
        { value: 'jobs', label: 'Tasks', locked: true, lockedHint: 'Locked. Opens a switch to Earn mode' },
      ]
    : [
        { value: 'jobs', label: 'Tasks' },
        { value: 'people', label: 'Workers', locked: true, lockedHint: 'Locked. Opens a switch to Hire mode' },
      ];
}

/**
 * What a tap on an option does: the locked side opens the switch sheet (`lock`, with the side
 * the sheet offers), your own side just shows it (`show`).
 */
export function pickSide(poster: boolean, value: MapSide): { lock: 'jobs' | 'helpers' } | { show: MapSide } {
  const o = sideOptions(poster).find((x) => x.value === value);
  if (o?.locked) return { lock: value === 'jobs' ? 'jobs' : 'helpers' };
  return { show: value };
}
