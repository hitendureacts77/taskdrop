import { useEffect, useRef } from 'react';
import { Platform, View, Animated } from 'react-native';
import { useReducedMotion } from '../../lib/motion';
import { useTheme } from '../../providers/ThemeProvider';

/**
 * A dot on the step path: done ones are a soft tick, the current one is the
 * filled dot with a soft halo that pops in as you arrive (SYS-Motion "the
 * active dot grows").
 */
export function StepDot({ here, done, children }: { here: boolean; done: boolean; children: React.ReactNode }) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const pop = useRef(new Animated.Value(here ? 0 : 1)).current;
  useEffect(() => {
    if (!here || reduced) {
      pop.setValue(1);
      return;
    }
    pop.setValue(0);
    const anim = Animated.spring(pop, { toValue: 1, useNativeDriver: Platform.OS !== 'web', friction: 5, tension: 160 });
    anim.start();
    return () => anim.stop();
  }, [here, pop, reduced]);
  const scale = pop.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] });
  return (
    <Animated.View style={{ alignItems: 'center', justifyContent: 'center', transform: [{ scale }] }}>
      {here ? (
        <View style={{ position: 'absolute', width: 40, height: 40, borderRadius: 40, backgroundColor: t.colors.accentSoft }} />
      ) : null}
      <View
        style={{
          width: here ? 30 : 24,
          height: here ? 30 : 24,
          borderRadius: 30,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: here ? t.colors.btn : done ? t.colors.accentSoft : t.colors.bg,
          borderWidth: here ? 0 : 1.5,
          borderColor: done ? t.colors.accent : t.colors.line,
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
}
