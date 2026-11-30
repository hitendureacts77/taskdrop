import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { NOW_CHIPS, NOW_CHIP_LABELS } from '../lib/nowTask';
import { Icon } from './Icon';
import { NowRings } from './NowParts';
import { cardSurface } from './ui';
import { tx } from './primitives';

/**
 * The "Need help right now?" card at the top of Hire Home (docs/design/now-button/Main.dc.html): a big round red
 * Now button with pulsing rings, and three example chips. The button and each chip open the Now sheet (a chip
 * pre-selects its choice). `wide` is the desktop layout: words and chips on the left, the button on the right.
 */
export function NowHomeCard({ onOpen, wide = false }: { onOpen: (choice?: string) => void; wide?: boolean }) {
  const t = useTheme();
  const button = (
    <View style={{ width: 188, height: 188, alignItems: 'center', justifyContent: 'center' }}>
      <NowRings size={188} />
      <Pressable
        onPress={() => onOpen()}
        accessibilityRole="button"
        accessibilityLabel="Now. Post a task you need help with right now"
        testID="now-button"
        style={({ pressed }) => ({
          width: 136,
          height: 136,
          borderRadius: 68,
          backgroundColor: t.colors.nowFill,
          alignItems: 'center',
          justifyContent: 'center',
          gap: 2,
          shadowColor: t.colors.nowFill,
          shadowOpacity: 0.35,
          shadowRadius: 26,
          shadowOffset: { width: 0, height: 12 },
          elevation: 8,
          transform: [{ scale: pressed ? 0.96 : 1 }],
        })}
      >
        <Icon name="bolt" size={30} color={t.colors.onNow} />
        <RNText style={tx('800', 28, t.colors.onNow, { letterSpacing: -0.6 })}>Now</RNText>
      </Pressable>
    </View>
  );
  const chips = (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: wide ? 'flex-start' : 'center', gap: 8 }}>
      {NOW_CHIPS.map((key) => (
        <Pressable
          key={key}
          onPress={() => onOpen(key)}
          accessibilityRole="button"
          accessibilityLabel={`${NOW_CHIP_LABELS[key]}. Post this now`}
          style={({ pressed }) => ({
            minHeight: 44,
            paddingHorizontal: 14,
            borderRadius: 999,
            backgroundColor: t.colors.surface2,
            alignItems: 'center',
            justifyContent: 'center',
            transform: [{ scale: pressed ? 0.96 : 1 }],
          })}
        >
          <RNText style={tx('600', 13, t.colors.text)}>{NOW_CHIP_LABELS[key]}</RNText>
        </Pressable>
      ))}
    </View>
  );
  const words = (
    <View style={{ alignItems: wide ? 'flex-start' : 'center', gap: 6 }}>
      <RNText accessibilityRole="header" style={tx('800', wide ? 30 : 26, t.colors.ink, { letterSpacing: -0.7, textAlign: wide ? 'left' : 'center' })}>
        Need help right now?
      </RNText>
      <RNText style={tx('400', 14, t.colors.muted, { lineHeight: 20, textAlign: wide ? 'left' : 'center' })}>
        One tap. Your task shows in red, so helpers see it first.
      </RNText>
    </View>
  );
  return (
    <View
      testID="home-now-card"
      style={[
        cardSurface(t, 22),
        wide
          ? { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 24, paddingVertical: 20, paddingHorizontal: 28 }
          : { alignItems: 'center', gap: 14, paddingTop: 24, paddingBottom: 20, paddingHorizontal: 20 },
        { marginTop: wide ? 0 : 10, marginBottom: wide ? 16 : 6 },
      ]}
    >
      {wide ? (
        <>
          <View style={{ flex: 1, gap: 16 }}>
            {words}
            {chips}
          </View>
          {button}
        </>
      ) : (
        <>
          {words}
          {button}
          {chips}
        </>
      )}
    </View>
  );
}
