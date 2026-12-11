import { useEffect, useRef, useState } from 'react';
import { View, Text as RNText, Pressable, Animated, Easing, Platform } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { type Task } from '../../data/api';
import { Icon } from '../Icon';
import { rupees } from '../kit';
import { cardSurface } from '../ui';
import { useReducedMotion } from '../../lib/motion';
import { tx } from '../primitives';
import { LiveDot } from '../HomeLive';

/** How long the Just posted row holds each task. */
const TICKER_HOLD_MS = 3500;

/**
 * A news-style row of what other people are posting right now, so a new customer sees what the app is for. One
 * task at a time, so no title is ever cut mid-word: the title ends in an ellipsis when long and the price stays
 * whole; a tap opens the live sheet with the full list. Reduced motion shows the newest still. Nothing renders
 * until there is something real to show. (The desktop Home has the Just posted tile under its map instead, task 1.27.)
 */
export function JustPosted({ tasks, onOpenList }: { tasks: Task[]; onOpenList: () => void }) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const [at, setAt] = useState(0);
  const shown = useRef(new Animated.Value(1)).current;
  const rows = tasks.filter((r) => r.title.trim().length > 0);
  const turns = reduced ? 1 : Math.min(rows.length, 12);

  // One task at a time: the next rises in after a short hold.
  useEffect(() => {
    if (turns < 2) return;
    const id = setInterval(() => setAt((i) => i + 1), TICKER_HOLD_MS);
    return () => clearInterval(id);
  }, [turns]);
  const index = at % turns;
  useEffect(() => {
    if (turns < 2) {
      shown.setValue(1);
      return;
    }
    shown.setValue(0);
    const anim = Animated.timing(shown, { toValue: 1, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== 'web' });
    anim.start();
    return () => anim.stop();
  }, [index, turns, shown]);

  if (rows.length === 0) return null;

  const row = rows[index] ?? rows[0]!;

  return (
    <Pressable
      onPress={onOpenList}
      accessibilityRole="button"
      accessibilityLabel="Tasks people are posting. Opens the list"
      style={({ pressed }) => [
        cardSurface(t, 12),
        { marginTop: 10, height: 40, flexDirection: 'row', alignItems: 'center', overflow: 'hidden', opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, height: '100%', borderRightWidth: 1, borderRightColor: t.colors.line }}>
        <LiveDot size={7} />
        <RNText style={tx('800', 12, t.colors.accentDeep)}>Just posted</RNText>
      </View>
      <Animated.View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'center',
          paddingLeft: 12,
          opacity: shown,
          transform: [{ translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }],
        }}
      >
        {/* The title gives way with an ellipsis; the price is always whole. */}
        <RNText style={tx('600', 13, t.colors.ink, { flexShrink: 1, minWidth: 0 })} numberOfLines={1}>
          {row.title}
        </RNText>
        {row.benchmark_minor > 0 ? <RNText style={tx('700', 13, t.colors.ink, { flexShrink: 0, paddingRight: 2 })} numberOfLines={1}>{` · ${rupees(row.benchmark_minor / 100)}`}</RNText> : null}
      </Animated.View>
      <View style={{ paddingHorizontal: 10 }}>
        <Icon name="chevronRight" size={15} color={t.colors.muted} />
      </View>
    </Pressable>
  );
}
