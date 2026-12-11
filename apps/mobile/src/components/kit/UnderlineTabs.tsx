import { useEffect, useRef, useState } from 'react';
import { View, Text as RNText, Pressable, ScrollView, Animated } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { tx } from '../primitives';

/**
 * Tabs with a sliding underline (v2): left-aligned labels at their own width,
 * 24 apart, and a 2.5px accent bar that glides to the one chosen.
 */
export function UnderlineTabs({
  tabs,
  active,
  onPick,
  inset = 20,
  vertical = false,
}: {
  tabs: string[];
  active: number;
  onPick: (i: number) => void;
  inset?: number;
  /** Desktop only (Settings, two panes): the tabs as a list down the left, arrow keys move between them. */
  vertical?: boolean;
}) {
  const t = useTheme();
  const [spots, setSpots] = useState<{ x: number; w: number }[]>([]);
  const left = useRef(new Animated.Value(0)).current;
  const width = useRef(new Animated.Value(0)).current;
  const placed = useRef(false);
  useEffect(() => {
    const spot = spots[active];
    if (!spot) return;
    if (!placed.current) {
      // First layout: put the bar in place without a slide.
      left.setValue(spot.x);
      width.setValue(spot.w);
      placed.current = true;
      return;
    }
    const anim = Animated.parallel([
      Animated.timing(left, { toValue: spot.x, duration: 280, useNativeDriver: false }),
      Animated.timing(width, { toValue: spot.w, duration: 280, useNativeDriver: false }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [active, spots, left, width]);

  if (vertical) {
    // react-native-web passes onKeyDown to the DOM; React Native's View types do not list it.
    const keys = {
      onKeyDown: (e: { key: string; preventDefault: () => void }) => {
        const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        onPick((active + step + tabs.length) % tabs.length);
      },
    } as object;
    return (
      <View accessibilityRole="tablist" style={{ gap: 4 }} {...keys}>
        {tabs.map((label, i) => {
          const on = active === i;
          return (
            <Pressable
              key={label}
              onPress={() => onPick(i)}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: on }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                paddingVertical: 12,
                paddingHorizontal: 14,
                borderRadius: 12,
                backgroundColor: on ? t.colors.accentSoft : 'transparent',
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <View style={{ width: 3, height: 18, borderRadius: 3, marginRight: 11, backgroundColor: on ? t.colors.accent : 'transparent' }} />
              <RNText style={tx(on ? '800' : '600', 14, on ? t.colors.ink : t.colors.muted)} numberOfLines={1}>
                {label}
              </RNText>
            </Pressable>
          );
        })}
      </View>
    );
  }

  return (
    <View style={{ marginHorizontal: inset }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }}>
        <View style={{ flexDirection: 'row', gap: 24, flexGrow: 1 }}>
          {tabs.map((label, i) => {
            const on = active === i;
            return (
              <Pressable
                key={label}
                onPress={() => onPick(i)}
                onLayout={(e) => {
                  const { x, width: w } = e.nativeEvent.layout;
                  setSpots((cur) => {
                    if (cur[i]?.x === x && cur[i]?.w === w) return cur;
                    const next = [...cur];
                    next[i] = { x, w };
                    return next;
                  });
                }}
                accessibilityRole="tab"
                accessibilityLabel={label}
                accessibilityState={{ selected: on }}
                style={{ paddingVertical: 12 }}
              >
                <RNText style={tx(on ? '800' : '600', 14, on ? t.colors.ink : t.colors.muted)} numberOfLines={1}>
                  {label}
                </RNText>
              </Pressable>
            );
          })}
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 1, backgroundColor: t.colors.line }} />
          <Animated.View
            pointerEvents="none"
            style={{ position: 'absolute', left, bottom: 0, height: 2.5, borderRadius: 3, width, backgroundColor: t.colors.accent }}
          />
        </View>
      </ScrollView>
    </View>
  );
}
