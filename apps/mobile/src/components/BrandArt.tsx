import { useEffect, useRef } from 'react';
import { Animated, Easing, Text as RNText, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { LOOP_NATIVE, useReducedMotion } from '../lib/motion';
import { Icon, type IconName } from './Icon';
import { tx } from './primitives';

/**
 * Illustration pieces for the sign-in screens (ST02, W1): small floating
 * cards that show what goes out when a task drops -- one nearby, one remote --
 * and the drop falling onto ground rings. Pure decoration: hidden from screen
 * readers, still under Reduce Motion.
 */

function useFloat(delay = 0, distance = 8, duration = 3200) {
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: duration / 2, easing: Easing.inOut(Easing.sin), useNativeDriver: LOOP_NATIVE }),
        Animated.timing(v, { toValue: 0, duration: duration / 2, easing: Easing.inOut(Easing.sin), useNativeDriver: LOOP_NATIVE }),
      ]),
    );
    const id = setTimeout(() => loop.start(), delay);
    return () => {
      clearTimeout(id);
      loop.stop();
    };
  }, [v, reduced, delay, duration]);
  return v.interpolate({ inputRange: [0, 1], outputRange: [0, -distance] });
}

export function FloatCard({
  icon,
  title,
  sub,
  tone = 'accent',
  delay = 0,
  style,
}: {
  icon: IconName;
  title: string;
  sub: string;
  tone?: 'accent' | 'ai';
  delay?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const y = useFloat(delay);
  // The card follows the theme and the mode; it floats on the hero.
  const soft = tone === 'ai' ? t.colors.aiSoft : t.colors.accentSoft;
  const ink = tone === 'ai' ? t.colors.aiInk : t.colors.accentDeep;
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        {
          position: 'absolute',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 9,
          backgroundColor: t.colors.surface,
          borderRadius: 14,
          paddingVertical: 8,
          paddingLeft: 8,
          paddingRight: 12,
          shadowColor: '#000',
          shadowOpacity: 0.18,
          shadowRadius: 18,
          shadowOffset: { width: 0, height: 10 },
          elevation: 6,
          transform: [{ translateY: y }],
        },
        style,
      ]}
    >
      <View style={{ width: 28, height: 28, borderRadius: 999, backgroundColor: soft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={14} color={ink} strokeWidth={2} />
      </View>
      <View>
        <RNText style={tx('700', 11.5, t.colors.ink)}>{title}</RNText>
        <RNText style={tx('500', 10, t.colors.muted)}>{sub}</RNText>
      </View>
    </Animated.View>
  );
}

