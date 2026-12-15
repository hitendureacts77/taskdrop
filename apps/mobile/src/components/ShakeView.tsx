import React, { useEffect, useRef } from 'react';
import { Platform, Animated, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { useReducedMotion } from '../lib/motion';

/**
 * Draws attention to a field the person skipped. Each time `pulse` goes up it shakes 6 px for 180 ms in coral;
 * with reduced motion it flashes a coral outline instead. `pulse` 0 does nothing.
 */
export function ShakeView({
  pulse,
  children,
  style,
  radius = 16,
  onLayout,
}: {
  pulse: number;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  radius?: number;
  onLayout?: (e: LayoutChangeEvent) => void;
}) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const x = useRef(new Animated.Value(0)).current;
  const flash = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!pulse) return;
    if (reduced) {
      flash.setValue(1);
      Animated.timing(flash, { toValue: 0, duration: 700, useNativeDriver: false }).start();
      return;
    }
    Animated.sequence([
      Animated.timing(x, { toValue: 6, duration: 30, useNativeDriver: Platform.OS !== 'web' }),
      Animated.timing(x, { toValue: -6, duration: 60, useNativeDriver: Platform.OS !== 'web' }),
      Animated.timing(x, { toValue: 6, duration: 60, useNativeDriver: Platform.OS !== 'web' }),
      Animated.timing(x, { toValue: 0, duration: 30, useNativeDriver: Platform.OS !== 'web' }),
    ]).start();
  }, [pulse, reduced, x, flash]);
  return (
    <Animated.View onLayout={onLayout} style={[style, { transform: [{ translateX: x }] }]}>
      {children}
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: -3,
          left: -3,
          right: -3,
          bottom: -3,
          borderRadius: radius + 3,
          borderWidth: 3,
          borderColor: t.colors.signal,
          opacity: flash,
        }}
      />
    </Animated.View>
  );
}
