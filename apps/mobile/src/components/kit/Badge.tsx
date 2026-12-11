import { useEffect, useRef } from 'react';
import { View, Text as RNText, Animated } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { tx } from '../primitives';
import { desktopUi } from '../../theme';
import { useLayout } from '../../lib/layout';
import { LOOP_NATIVE, useReducedMotion } from '../../lib/motion';
import { type Tone, toneColors } from './tone';

/**
 * A dot in a soft halo. Design from 21st.dev "Status" (diceui): the halo only
 * pulses for states that are waiting on someone (gold, signal), and never
 * when the phone asks for reduced motion.
 */
function HaloDot({ color, pulse }: { color: string; pulse: boolean }) {
  const reduced = useReducedMotion();
  const beat = useRef(new Animated.Value(0)).current;
  const live = pulse && !reduced;
  useEffect(() => {
    if (!live) {
      beat.setValue(0);
      return;
    }
    const loop = Animated.loop(Animated.timing(beat, { toValue: 1, duration: 2000, useNativeDriver: LOOP_NATIVE }));
    loop.start();
    return () => loop.stop();
  }, [live, beat]);
  return (
    <View style={{ width: 8, height: 8, alignItems: 'center', justifyContent: 'center' }} accessibilityElementsHidden importantForAccessibility="no">
      <Animated.View
        style={{
          position: 'absolute',
          width: 14,
          height: 14,
          borderRadius: 7,
          backgroundColor: color,
          opacity: live ? beat.interpolate({ inputRange: [0, 0.75, 1], outputRange: [0.32, 0, 0] }) : 0.16,
          transform: [{ scale: live ? beat.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1.5] }) : 1 }],
        }}
      />
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
    </View>
  );
}

/** A small status label: says what is happening in words, not just colour. */
export function Badge({ label, tone = 'accent' }: { label: string; tone?: Tone }) {
  const t = useTheme();
  const { desktop } = useLayout();
  const c = toneColors(t, tone);
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        backgroundColor: c.bg,
        borderWidth: tone === 'you' ? 1.5 : 1,
        borderColor: tone === 'you' ? c.fg : `${c.fg}33`,
        borderRadius: 999,
        minHeight: 22,
        paddingLeft: 7,
        paddingRight: 9,
        paddingVertical: 2,
        alignSelf: 'flex-start',
      }}
    >
      <HaloDot color={c.fg} pulse={tone === 'you' || tone === 'signal'} />
      <RNText style={desktop ? tx('700', desktopUi.type.badge.fontSize, c.fg, { letterSpacing: 0.3 }) : tx('800', 10, c.fg, { letterSpacing: 0.5 })}>
        {label.toUpperCase()}
      </RNText>
    </View>
  );
}
