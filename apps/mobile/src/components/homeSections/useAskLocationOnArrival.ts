import { useEffect, useRef } from 'react';
import { type PickedPlace } from '../LocationSheet';
import { locationPermission, resolveCurrentPlace } from '../../lib/location';

/**
 * The poster's home (task 1.19 F, eight blocks instead of fourteen): the area with its live pill (the live sheet
 * holds Just posted in full and Busy on TaskDrop), the Just posted ticker, the ask box with one trust line, what
 * needs them now, the helpers map card, one Ideas block, Services (the footer) and, last, what only TaskDrop does. On a
 * desktop the area and a search bar sit in the page header, what needs them is a short table, and the live things
 * (active now, Just posted, Busy on TaskDrop, the helpers map) sit together in the right rail.
 */
// Asked once per app open, on whichever home shows first (Hire or Earn), guest or signed in: the OS or
// browser location prompt, then the area is set from the answer. Waits only until the saved area has been
// read, so it never overwrites one. A blocked permission is not asked again: the "Set your area" card stays.
let askedLocationThisOpen = false;

export function useAskLocationOnArrival(opts: {
  signedIn: boolean;
  hasPlace: boolean;
  ready: boolean;
  onFound: (found: PickedPlace) => Promise<unknown> | unknown;
}) {
  const { signedIn, hasPlace, ready, onFound } = opts;
  const onFoundRef = useRef(onFound);
  onFoundRef.current = onFound;
  useEffect(() => {
    if (!signedIn || hasPlace || !ready || askedLocationThisOpen) return;
    askedLocationThisOpen = true;
    void (async () => {
      const perm = await locationPermission();
      if (!perm.granted && !perm.canAskAgain) return;
      const found = await resolveCurrentPlace();
      await onFoundRef.current(found);
    })().catch(() => {
      /* declined or unavailable: the "Set your area" card stays */
    });
  }, [signedIn, hasPlace, ready]);
}
