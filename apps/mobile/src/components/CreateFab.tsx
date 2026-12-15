import { useEffect, useRef, useState } from 'react';
import { Pressable, Animated, Easing, LayoutAnimation, Platform } from 'react-native';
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
/** How long the label stays on the pill after Home opens before it folds to a round "+" (task 1.27). */
export const FAB_LABEL_MS = 3000;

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
      useNativeDriver: Platform.OS !== 'web',
    });
    appeared.current = true;
    anim.start();
    return () => anim.stop();
  }, [hidden, shown, reduced]);

  // Task 1.27 (owner, 5 Dec: the pill covered the corner of the card under it): the label shows when Home opens or the
  // mode changes, then the pill folds to a round "+" after FAB_LABEL_MS or at the first scroll, so it covers a corner
  // instead of a strip. Screen readers still hear the full label.
  const [compact, setCompact] = useState(false);
  const fold = (next: boolean) => {
    if (!reduced && Platform.OS !== 'web') LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setCompact(next);
  };
  useEffect(() => {
    fold(false);
    const timer = setTimeout(() => fold(true), FAB_LABEL_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worker]);
  useEffect(() => {
    if (hidden && !compact) fold(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden]);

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
          minWidth: FAB_HEIGHT,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          paddingLeft: compact ? 0 : 14,
          paddingRight: compact ? 0 : 18,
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
        {compact ? null : <Animated.Text style={tx('800', 15, t.colors.onBtn)}>{label}</Animated.Text>}
      </Pressable>
    </Animated.View>
  );
}
