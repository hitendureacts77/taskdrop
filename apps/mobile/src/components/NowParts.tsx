import { useEffect, useRef } from 'react';
import { Animated, Easing, View, Text as RNText } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { LOOP_NATIVE, useReducedMotion } from '../lib/motion';
import { Icon } from './Icon';
import { tx } from './primitives';

/**
 * Shared pieces of the Now button (docs/design/now-button): the white NOW badge with a bolt, which sits on the
 * red card of a Now task (the task's flag is 'urgent'), and the soft rings behind the big button.
 */
export function NowBadge({ size = 'sm' }: { size?: 'sm' | 'md' }) {
  const t = useTheme();
  const md = size === 'md';
  return (
    <View
      accessible
      accessibilityLabel="Now task"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        alignSelf: 'flex-start',
        paddingHorizontal: md ? 12 : 10,
        paddingVertical: md ? 5 : 4,
        borderRadius: 999,
        backgroundColor: t.colors.onNow,
      }}
    >
      <Icon name="bolt" size={md ? 13 : 12} color={t.colors.nowDeep} />
      <RNText style={tx('800', md ? 13 : 12, t.colors.nowDeep, { letterSpacing: 0.5 })}>NOW</RNText>
    </View>
  );
}

/** One ring that grows from the middle and fades; `delay` offsets a second ring. Still under reduced motion. */
function Ring({ size, delay, ms }: { size: number; delay: number; ms: number }) {
  const t = useTheme();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(v, { toValue: 1, duration: ms, easing: Easing.out(Easing.quad), useNativeDriver: LOOP_NATIVE }),
        Animated.timing(v, { toValue: 0, duration: 0, useNativeDriver: LOOP_NATIVE }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [v, delay, ms]);
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: t.colors.nowFill,
        opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.22, 0] }),
        transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.72, 1.12] }) }],
      }}
    />
  );
}

/** Two soft red rings, pulsing out from behind whatever sits on top. Nothing moves under reduced motion. */
export function NowRings({ size }: { size: number }) {
  const reduced = useReducedMotion();
  const t = useTheme();
  if (reduced) {
    return <View pointerEvents="none" style={{ position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: t.colors.nowFill, opacity: 0.14 }} />;
  }
  return (
    <>
      <Ring size={size} delay={0} ms={2200} />
      <Ring size={size} delay={1100} ms={2200} />
    </>
  );
}
