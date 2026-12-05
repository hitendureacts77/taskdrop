import { useCallback, useEffect, useRef, useState } from 'react';
import { resolveCurrentPlace } from './location';

export type LatLng = { lat: number; lng: number };

/** Shown when the phone or browser will not say where it is (plan 1.30 D). */
export const LOCATE_FAIL_NOTE = 'Turn on location to find you';

/**
 * "My location" for every map: the device's real position, asked for on a press.
 * `locate(onFix)` calls onFix with a rough cached fix first (if any) and again with the precise one,
 * and returns the final position, or null when it failed (the note then says why for a few seconds).
 */
export function useLocateMe() {
  const [gps, setGps] = useState<LatLng | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const busyRef = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const locate = useCallback(async (onFix?: (at: LatLng) => void): Promise<LatLng | null> => {
    if (busyRef.current) return null;
    busyRef.current = true;
    setBusy(true);
    setNote(null);
    try {
      const place = await resolveCurrentPlace({
        onPartial: (at) => {
          if (!alive.current) return;
          setGps(at);
          onFix?.(at);
        },
      });
      if (place.lat === null || place.lng === null) throw new Error('no fix');
      const at = { lat: place.lat, lng: place.lng };
      if (alive.current) {
        setGps(at);
        onFix?.(at);
      }
      return at;
    } catch {
      if (alive.current) {
        setNote(LOCATE_FAIL_NOTE);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => alive.current && setNote(null), 4000);
      }
      return null;
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  }, []);

  return { gps, busy, note, locate };
}
