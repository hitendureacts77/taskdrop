import { useEffect, useRef } from 'react';
import { Platform, Animated } from 'react-native';
import { type Theme } from '../../theme';

/** Shimmering skeleton bar, standing in for the markup's tdShim background-position animation. */
export function ShimmerBar({
  width,
  height,
  marginTop,
  t,
}: {
  width: number | `${number}%`;
  height: number;
  marginTop?: number;
  t: Theme;
}) {
  const opacity = useRef(new Animated.Value(0.45)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 575, useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(opacity, { toValue: 0.45, duration: 575, useNativeDriver: Platform.OS !== 'web' }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  return (
    <Animated.View
      style={{
        width,
        height,
        marginTop,
        borderRadius: 6,
        backgroundColor: t.colors.surface2,
        opacity,
      }}
    />
  );
}
