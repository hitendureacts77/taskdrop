import { useEffect } from 'react';
import { Platform } from 'react-native';
import { pageTitle } from './pageTitle';

/**
 * Website: names the browser tab after the task or person on screen (full app review D14), so ten open tasks can be
 * told apart. Only what the page itself already shows. ScreenHost sets the screen's own name on every screen change.
 */
export function useDocumentTitle(name: string | null | undefined) {
  useEffect(() => {
    const title = pageTitle(name);
    if (Platform.OS !== 'web' || typeof document === 'undefined' || !title) return;
    // After this tick: with the name already known on mount, ScreenHost's effect runs after this one.
    const later = setTimeout(() => {
      document.title = title;
    }, 0);
    return () => clearTimeout(later);
  }, [name]);
}
