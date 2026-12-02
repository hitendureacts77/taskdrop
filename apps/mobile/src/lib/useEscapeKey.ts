import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

/**
 * Website: Escape closes a sheet that is not a <Modal> (full app review D6). Sheets and pop-ups built on <Modal>
 * (BottomSheet, ConfirmSheet and the rest) already close on Escape: react-native-web does that. While one of those is
 * open on top, this does nothing, so one press never closes two things.
 */
export function useEscapeKey(onEscape: () => void) {
  const run = useRef(onEscape);
  run.current = onEscape;
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    // keydown, because react-native-web's Modal closes on keyup: at keydown a sheet on top is still there to be seen.
    const on = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[aria-modal="true"]')) run.current();
    };
    document.addEventListener('keydown', on);
    return () => document.removeEventListener('keydown', on);
  }, []);
}
