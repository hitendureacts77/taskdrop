import { useEffect, useRef, useState } from 'react';
import { View, Animated, type ViewStyle, type StyleProp } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { LOOP_NATIVE, useReducedMotion } from '../../lib/motion';

/** A shimmering placeholder block while something loads. */
export function Shimmer({ height, style }: { height: number; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const sweep = useRef(new Animated.Value(0)).current;
  const [w, setW] = useState(0);
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(
      Animated.timing(sweep, { toValue: 1, duration: 1300, useNativeDriver: LOOP_NATIVE }),
    );
    loop.start();
    return () => loop.stop();
  }, [sweep, reduced]);
  const band = Math.max(80, w * 0.45);
  return (
    <View
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      style={[{ height, borderRadius: 16, backgroundColor: t.colors.surface2, overflow: 'hidden' }, style]}
    >
      {w > 0 && !reduced ? (
        <Animated.View
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            width: band,
            backgroundColor: t.isDark ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.65)',
            transform: [
              { translateX: sweep.interpolate({ inputRange: [0, 1], outputRange: [-band, w + band] }) },
              { skewX: '-18deg' },
            ],
          }}
        />
      ) : null}
    </View>
  );
}
