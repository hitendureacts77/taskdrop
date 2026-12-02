import { useEffect, useRef } from 'react';
import { Platform, Pressable, Text as RNText } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { KEYBOARD_ATTR } from '../lib/focusRing';
import { tx } from './primitives';

/** The page beside the menu (ScreenHost), on the website. */
export const MAIN_ID = 'td-main';

const focusMain = () => {
  if (typeof document !== 'undefined') document.getElementById(MAIN_ID)?.focus();
};

/**
 * Website with a side menu (full app review D11): the first Tab stop jumps past the menu. See-through until the
 * keyboard reaches it, and until then a click or a tap goes to whatever is under it. It stays inside the window
 * (the size guard, e2e/sizes.spec.ts) and in the accessibility tree. A button, not a "#" link: the address bar
 * belongs to the app's history.
 */
export function SkipToContent() {
  const t = useTheme();
  return (
    <Pressable
      onPress={focusMain}
      accessibilityRole="button"
      accessibilityLabel="Skip to main content"
      style={(state) => {
        const focused = !!(state as { focused?: boolean }).focused;
        return {
          position: 'absolute',
          top: 8,
          left: 8,
          zIndex: 100,
          paddingVertical: 10,
          paddingHorizontal: 16,
          borderRadius: 999,
          backgroundColor: t.colors.btn,
          opacity: focused ? 1 : 0,
          pointerEvents: focused ? 'auto' : 'none',
        };
      }}
    >
      <RNText style={tx('800', 13, t.colors.onBtn)}>Skip to main content</RNText>
    </Pressable>
  );
}

/**
 * After a screen change made with the keyboard (a menu row, Enter), focus moves to the new page. A mouse or a tap
 * leaves focus where it is, and a field that took focus itself keeps it.
 */
export function useFocusMainOnChange(screen: string) {
  const last = useRef(screen);
  useEffect(() => {
    if (last.current === screen) return;
    last.current = screen;
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    if (!document.documentElement.hasAttribute(KEYBOARD_ATTR)) return;
    const later = setTimeout(() => {
      if (!document.activeElement?.matches('input, textarea, select, [contenteditable]')) focusMain();
    }, 0);
    return () => clearTimeout(later);
  }, [screen]);
}
