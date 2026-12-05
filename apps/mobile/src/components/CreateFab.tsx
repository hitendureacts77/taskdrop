import { useEffect, useRef } from 'react';
import { Pressable, Animated, Easing, Platform } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useReducedMotion } from '../lib/motion';
import { useFabHidden } from '../lib/fabScroll';
import { Icon } from './Icon';
import { tx } from './primitives';

/** How long the pill takes to slide out of view and come back (review fix J3-B). */
export const FAB_SLIDE_MS = 160;
/** Height of the pill; Home's lists keep this much room (plus the gap) under the last card. */
export const FAB_HEIGHT = 48;

/**
 * The Home pill (review fix J3-B, replacing the round drop button): "+ Post" in jade on Hire, "+ Offer a service"
 * in blue on Earn. It slides out of view while the page scrolls down and comes back on scrolling up or when the
 * scrolling stops (160 ms; reduced motion: a fade). Posts a task on Hire, offers a service on Earn.
 */
export function CreateFab({ bottom }: { bottom: number }) {
  const t = useTheme();
  const { go } = useNav();
  const { mode } = useMode();
  const reduced = useReducedMotion();
  const hidden = useFabHidden();
  const worker = mode === 'worker';

  const shown = useRef(new Animated.Value(0)).current;
  const appeared = useRef(false);
  useEffect(() => {
    const to = hidden ? 0 : 1;
    const anim = Animated.timing(shown, {
      toValue: to,
      duration: appeared.current ? FAB_SLIDE_MS : reduced ? 0 : 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    appeared.current = true;
    anim.start();
    return () => anim.stop();
  }, [hidden, shown, reduced]);

  const label = worker ? 'Offer a service' : 'Post';
  return (
    <Animated.View
      pointerEvents={hidden ? 'none' : 'auto'}
      style={{
        position: 'absolute',
        right: 16,
        bottom,
        opacity: shown,
        transform: reduced ? [] : [{ translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [FAB_HEIGHT + bottom + 24, 0] }) }],
      }}
    >
      <Pressable
        collapsable={false}
        testID="create-fab"
        onPress={() => go(worker ? 'listing' : 'aiPost')}
        accessibilityRole="button"
        accessibilityLabel={worker ? 'Offer a service' : 'Post a task'}
        hitSlop={6}
        style={({ pressed }) => ({
          height: FAB_HEIGHT,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingLeft: 14,
          paddingRight: 18,
          borderRadius: 999,
          backgroundColor: t.colors.btn,
          // The Android app draws no glow under the pill, so the website does not either.
          ...(Platform.OS === 'web'
            ? null
            : { shadowColor: t.colors.btn, shadowOpacity: 0.35, shadowRadius: 14, shadowOffset: { width: 0, height: 10 } }),
          transform: [{ scale: pressed ? 0.96 : 1 }],
        })}
      >
        <Icon name="plus" size={20} color={t.colors.onBtn} strokeWidth={2.6} />
        <Animated.Text style={tx('800', 15, t.colors.onBtn)}>{label}</Animated.Text>
      </Pressable>
    </Animated.View>
  );
}
