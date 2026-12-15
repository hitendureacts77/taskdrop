import React, { useEffect, useRef, useState } from 'react';
import { Platform, Animated, Easing, Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { HeroCard, heroStops } from './Hero';
import { Drop } from './Ripples';
import { useTheme } from '../providers/ThemeProvider';
import { LOOP_NATIVE, useReducedMotion } from '../lib/motion';

let shineSeq = 0;

/**
 * Money's big coloured card with its own motion (owner video notes, 1 Dec, row J), the same on Hire (jade) and
 * Earn (blue): it rises in with a soft spring, the drop watermark floats and tilts slowly, a faint shine crosses the
 * card now and then, and a press sinks it a little. All transform and opacity on the native driver (loops on the web
 * use the JS driver, which is the only one that loops there). Reduce Motion: a plain fade in, nothing loops.
 */
export function MoneyHero({
  children,
  onPress,
  label,
  radius = 24,
  padding = 20,
  style,
}: {
  children: React.ReactNode;
  onPress?: () => void;
  /** What a screen reader says a tap does (the figures inside are still read). */
  label?: string;
  radius?: number;
  padding?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const mid = heroStops(t, 'mode')[1];
  const enter = useRef(new Animated.Value(0)).current;
  const float = useRef(new Animated.Value(0)).current;
  const shine = useRef(new Animated.Value(0)).current;
  const press = useRef(new Animated.Value(0)).current;
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [gradId] = useState(() => `moneyShine${++shineSeq}`);

  useEffect(() => {
    const a = reduced
      ? Animated.timing(enter, { toValue: 1, duration: 180, useNativeDriver: Platform.OS !== 'web' })
      : Animated.spring(enter, { toValue: 1, damping: 18, stiffness: 150, mass: 0.9, useNativeDriver: Platform.OS !== 'web' });
    a.start();
    return () => a.stop();
  }, [enter, reduced]);

  useEffect(() => {
    if (reduced) {
      float.setValue(0);
      shine.setValue(0);
      return;
    }
    const sine = Easing.inOut(Easing.sin);
    const bob = Animated.loop(
      Animated.sequence([
        Animated.timing(float, { toValue: 1, duration: 2600, easing: sine, useNativeDriver: LOOP_NATIVE }),
        Animated.timing(float, { toValue: 0, duration: 2600, easing: sine, useNativeDriver: LOOP_NATIVE }),
      ]),
    );
    const sweep = Animated.loop(
      Animated.sequence([
        Animated.delay(1600),
        Animated.timing(shine, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.cubic), useNativeDriver: LOOP_NATIVE }),
        Animated.timing(shine, { toValue: 0, duration: 0, useNativeDriver: LOOP_NATIVE }),
        Animated.delay(4800),
      ]),
    );
    bob.start();
    sweep.start();
    return () => {
      bob.stop();
      sweep.stop();
    };
  }, [float, shine, reduced]);

  const sink = (to: number) =>
    Animated.spring(press, { toValue: to, damping: 15, stiffness: 320, mass: 0.6, useNativeDriver: Platform.OS !== 'web' }).start();

  const enterScale = enter.interpolate({ inputRange: [0, 1], outputRange: reduced ? [1, 1] : [0.96, 1] });
  const pressScale = press.interpolate({ inputRange: [0, 1], outputRange: [1, 0.982] });
  const band = 110;

  const card = (
    <HeroCard radius={radius} padding={padding} watermark={false} style={{ flexGrow: 1 }}>
      {/* The drop watermark, alive: a slow float and tilt. */}
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          right: -14,
          bottom: -18,
          opacity: 0.13,
          transform: [
            { translateY: float.interpolate({ inputRange: [0, 1], outputRange: [0, -7] }) },
            { rotate: float.interpolate({ inputRange: [0, 1], outputRange: ['-4deg', '3deg'] }) },
          ],
        }}
      >
        <Drop size={130} fill="#FFFFFF" tick={mid} />
      </Animated.View>
      {/* A faint shine crossing the card now and then. */}
      {size.w > 0 && !reduced ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: -size.h * 0.5,
            left: 0,
            width: band,
            height: size.h * 2,
            transform: [
              { translateX: shine.interpolate({ inputRange: [0, 1], outputRange: [-band * 1.6, size.w + band * 0.6] }) },
              { rotate: '18deg' },
            ],
          }}
        >
          <Svg width={band} height={size.h * 2}>
            <Defs>
              <LinearGradient id={gradId} x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0" />
                <Stop offset="0.5" stopColor="#FFFFFF" stopOpacity="0.16" />
                <Stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width={band} height={size.h * 2} fill={`url(#${gradId})`} />
          </Svg>
        </Animated.View>
      ) : null}
      {children}
    </HeroCard>
  );

  return (
    <Animated.View
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setSize((s) => (s.w === width && s.h === height ? s : { w: width, h: height }));
      }}
      style={[
        {
          opacity: enter,
          transform: [
            { translateY: enter.interpolate({ inputRange: [0, 1], outputRange: reduced ? [0, 0] : [18, 0] }) },
            { scale: Animated.multiply(enterScale, pressScale) },
          ],
        },
        style,
      ]}
    >
      {onPress ? (
        <Pressable
          onPress={onPress}
          onPressIn={() => sink(1)}
          onPressOut={() => sink(0)}
          accessibilityRole="button"
          accessibilityHint={label}
          style={{ flexGrow: 1 }}
        >
          {card}
        </Pressable>
      ) : (
        <View style={{ flexGrow: 1 }}>{card}</View>
      )}
    </Animated.View>
  );
}
