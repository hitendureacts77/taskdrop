import React, { useEffect, useRef } from 'react';
import { Platform, Animated, PanResponder, type ViewStyle, type StyleProp } from 'react-native';

/**
 * Swipe left or right to change tab, the way every native tab strip works.
 *
 * It wraps whatever the screen already renders for the active tab rather than
 * mounting every tab side by side, so a screen keeps its own tab logic and only
 * gains the gesture. Only a clearly sideways drag is taken: anything more
 * vertical than horizontal is left to the ScrollView inside.
 */
export function SwipeTabs({
  index,
  count,
  onChange,
  children,
  style,
}: {
  index: number;
  count: number;
  onChange: (next: number) => void;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const swipe = useSwipeTabs(index, count, onChange);
  return (
    <Animated.View {...swipe.panHandlers} style={[{ flex: 1 }, swipe.style, style]}>
      {children}
    </Animated.View>
  );
}

/**
 * The gesture behind SwipeTabs, for a screen whose content is many views, such as the rows of a virtualised list
 * (review C9): give every one the same `panHandlers` and `style` and they move as one.
 */
export function useSwipeTabs(index: number, count: number, onChange: (next: number) => void) {
  const x = useRef(new Animated.Value(0)).current;
  const fade = x.interpolate({ inputRange: [-120, 0, 120], outputRange: [0.35, 1, 0.35], extrapolate: 'clamp' });
  const state = useRef({ index, count, onChange });
  state.current = { index, count, onChange };
  // Which side the new tab's content comes in from, after a swipe. The slide in starts once that content is on
  // screen: when every view using `x` is replaced (a virtualised list's rows), a running animation is dropped.
  const entering = useRef(0);
  useEffect(() => {
    if (!entering.current) return;
    entering.current = 0;
    Animated.spring(x, { toValue: 0, useNativeDriver: Platform.OS !== 'web', friction: 8, tension: 80 }).start();
  }, [index, x]);

  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_e, g) => Math.abs(g.dx) > 16 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
      onPanResponderMove: (_e, g) => {
        const { index: i, count: n } = state.current;
        // Resist at the ends, so there is feedback without a page to go to.
        const atEdge = (g.dx > 0 && i === 0) || (g.dx < 0 && i === n - 1);
        x.setValue(g.dx * (atEdge ? 0.12 : 0.4));
      },
      onPanResponderRelease: (_e, g) => {
        const { index: i, count: n, onChange: change } = state.current;
        const dir = g.dx < -60 || g.vx < -0.5 ? 1 : g.dx > 60 || g.vx > 0.5 ? -1 : 0;
        const next = i + dir;
        if (dir === 0 || next < 0 || next >= n) {
          Animated.spring(x, { toValue: 0, useNativeDriver: Platform.OS !== 'web', friction: 7 }).start();
          return;
        }
        Animated.timing(x, { toValue: -dir * 120, duration: 110, useNativeDriver: Platform.OS !== 'web' }).start(() => {
          entering.current = dir;
          change(next);
          x.setValue(dir * 120);
        });
      },
      onPanResponderTerminate: () => {
        Animated.spring(x, { toValue: 0, useNativeDriver: Platform.OS !== 'web', friction: 7 }).start();
      },
    }),
  ).current;

  return { panHandlers: pan.panHandlers, style: { opacity: fade, transform: [{ translateX: x }] } };
}
