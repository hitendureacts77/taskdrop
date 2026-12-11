import { useEffect, useRef } from 'react';
import { Animated, Easing, Platform } from 'react-native';
import { Icon } from '../Icon';

/** The "See all" arrow: points up and gives a few small nudges after the map opens, then rests. */
export function PeekArrow({ color, reduced }: { color: string; reduced: boolean }) {
  const y = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return;
    const nudge = Animated.sequence([
      Animated.timing(y, { toValue: -3, duration: 260, easing: Easing.out(Easing.quad), useNativeDriver: Platform.OS !== 'web' }),
      Animated.timing(y, { toValue: 0, duration: 320, easing: Easing.in(Easing.quad), useNativeDriver: Platform.OS !== 'web' }),
      Animated.delay(900),
    ]);
    const run = Animated.loop(nudge, { iterations: 3 });
    const id = setTimeout(() => run.start(), 700);
    return () => {
      clearTimeout(id);
      run.stop();
    };
  }, [reduced, y]);
  return (
    <Animated.View style={{ transform: [{ translateY: y }, { rotate: '-90deg' }] }}>
      <Icon name="chevronRight" size={14} color={color} />
    </Animated.View>
  );
}
