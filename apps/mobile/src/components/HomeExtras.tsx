import { useEffect, useRef, useState } from 'react';
import { Platform, View, Text as RNText, Animated } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { useAuth } from '../providers/AuthProvider';
import { myStreaks, type Streaks } from '../data/api';
import { useReducedMotion } from '../lib/motion';
import { Icon } from './Icon';
import { tx } from './primitives';

/** Hire Home's ask box rotates between these (review fix I18/A17): unique and online tasks, in plain words. */
export const ASK_EXAMPLES = [
  'find a plumber for my kitchen tap',
  'design a logo for my bakery',
  'check this used bike before I buy',
  'get my refund from…',
];
export const ASK_CYCLE_MS = 3500;

/**
 * The example in the ask box: a cross-fade every 3.5 s. It holds still when `paused` (the box was tapped) and
 * under reduced motion, where it shows the first example only.
 */
export function RotatingExample({ prefix, paused, style }: { prefix: string; paused?: boolean; style: object }) {
  const reduced = useReducedMotion();
  const [i, setI] = useState(0);
  const fade = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced || paused) return;
    const id = setInterval(() => {
      Animated.timing(fade, { toValue: 0, duration: 250, useNativeDriver: Platform.OS !== 'web' }).start(() => {
        setI((n) => (n + 1) % ASK_EXAMPLES.length);
        Animated.timing(fade, { toValue: 1, duration: 250, useNativeDriver: Platform.OS !== 'web' }).start();
      });
    }, ASK_CYCLE_MS);
    return () => clearInterval(id);
  }, [reduced, paused, fade]);
  return (
    <Animated.Text style={[style, { opacity: fade }]} numberOfLines={2}>
      {prefix}
      {ASK_EXAMPLES[reduced ? 0 : i]}
    </Animated.Text>
  );
}

/** A small green dot and "updating": the values above are the last known ones, fresh ones are on the way (J7). */
export function UpdatingDot({ color }: { color?: string }) {
  const t = useTheme();
  const c = color ?? t.colors.muted;
  return (
    <View testID="updating-dot" accessibilityLabel="Updating" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <View style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: t.colors.online }} />
      <RNText style={tx('600', 11, c)}>updating</RNText>
    </View>
  );
}

/** Earn Home: one streak line under the shortcut chips, from the existing streak read. Hidden at 0. */
export function StreakLine() {
  const t = useTheme();
  const { userId, guest } = useAuth();
  const [s, setS] = useState<Streaks | null>(null);
  useEffect(() => {
    if (!userId || guest) return;
    let alive = true;
    void myStreaks().then((r) => alive && setS(r)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, guest]);
  if (!s || s.onTimeStreak <= 0) return null;
  const week = s.weekJobs > 0 ? `${s.weekJobs} task${s.weekJobs === 1 ? '' : 's'} this week` : '1 task this week keeps it going';
  return (
    <View
      testID="home-streak"
      style={{ marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: t.colors.accentSoft, borderWidth: 1, borderColor: t.colors.accentBorder, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 }}
    >
      <Icon name="star" size={18} color={t.colors.accentDeep} />
      <RNText style={tx('400', 13, t.colors.accentDeep, { flex: 1 })}>
        <RNText style={tx('800', 13, t.colors.accentDeep)}>{s.onTimeStreak} on time in a row</RNText> · {week}
      </RNText>
    </View>
  );
}
