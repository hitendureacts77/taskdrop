import { View, Text as RNText, Pressable, ScrollView } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { tx } from '../primitives';

/**
 * Tabs as a row of pills with a count on each, scrolling sideways when they do
 * not fit. Unlike the underline tabs, a long label never gets squeezed into
 * "In progress (1)Complet…".
 */
export function PillTabs({
  tabs,
  active,
  onPick,
  inset = 20,
}: {
  tabs: { label: string; count?: number }[];
  active: number;
  onPick: (i: number) => void;
  inset?: number;
}) {
  const t = useTheme();
  // Design from 21st.dev "Segmented Control Tabs" (cnippet-dev): a quiet track
  // with the chosen tab lifted onto it as a raised white pill.
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: inset }}
    >
      <View style={{ flexDirection: 'row', gap: 2, padding: 3, borderRadius: 999, backgroundColor: t.colors.surface2 }}>
        {tabs.map((tab, i) => {
          const on = i === active;
          return (
            <Pressable
              key={tab.label}
              onPress={() => onPick(i)}
              accessibilityRole="tab"
              accessibilityLabel={tab.count !== undefined ? `${tab.label}, ${tab.count}` : tab.label}
              accessibilityState={{ selected: on }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 7,
                paddingVertical: 8,
                paddingLeft: 15,
                paddingRight: tab.count !== undefined ? 9 : 15,
                borderRadius: 999,
                backgroundColor: on ? (t.isDark ? t.colors.line : t.colors.surface) : 'transparent',
                shadowColor: t.colors.shadow,
                shadowOpacity: on && !t.isDark ? 0.12 : 0,
                shadowRadius: 6,
                shadowOffset: { width: 0, height: 2 },
                elevation: on && !t.isDark ? 1 : 0,
                transform: [{ scale: pressed ? 0.96 : 1 }],
              })}
            >
              <RNText style={tx(on ? '800' : '600', 13, on ? t.colors.ink : t.colors.muted)}>{tab.label}</RNText>
              {tab.count !== undefined ? (
                <View
                  style={{
                    minWidth: 22,
                    paddingHorizontal: 6,
                    paddingVertical: 1,
                    borderRadius: 999,
                    alignItems: 'center',
                    backgroundColor: on ? t.colors.accentSoft : 'transparent',
                  }}
                >
                  <RNText style={tx('800', 11, on ? t.colors.accentDeep : t.colors.muted)}>{tab.count}</RNText>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}
