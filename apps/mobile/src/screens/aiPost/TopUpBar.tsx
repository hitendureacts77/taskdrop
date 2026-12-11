import { View, Text as RNText, Pressable } from 'react-native';
import { cardSurface } from '../../components/ui';
import { FeeBreakdown } from '../../components/FeeBreakdown';
import { Icon } from '../../components/Icon';
import { Slider } from '../../components/Slider';
import { rupees } from '../../components/kit';
import { HitArea, tx } from '../../components/primitives';
import { posterEscrowCharge } from '@taskdrop/rules';
import { useTheme } from '../../providers/ThemeProvider';
import { TOP_UP_STOPS } from './constants';

/**
 * The top-up bar: slide to add a share of the poster's own price on top, so the
 * post stands out. Workers only ever see the one total. Each stop is also a tap
 * target under the track, for anyone who would rather not drag.
 */
export function TopUpBar({
  stop,
  onChange,
  base,
  price,
  feeRate,
  hunt,
}: {
  stop: number;
  onChange: (stop: number) => void;
  base: number;
  price: number;
  feeRate: number;
  hunt: boolean;
}) {
  const t = useTheme();
  const pct = TOP_UP_STOPS[stop] ?? 0;
  const heldMinor = posterEscrowCharge(price * 100, feeRate);
  return (
    <View style={{ marginBottom: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="trending" size={15} color={t.colors.accentDeep} strokeWidth={2.4} />
            <RNText style={tx('800', 14, t.colors.ink)}>Top up</RNText>
          </View>
          <RNText style={tx('400', 12, t.colors.muted, { marginTop: 1 })}>Slide to add a little extra and stand out</RNText>
        </View>
        <View
          style={{
            minWidth: 60,
            height: 30,
            paddingHorizontal: 10,
            borderRadius: 999,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: pct ? t.colors.btn : t.colors.surface2,
          }}
        >
          <RNText style={tx('800', 14, pct ? t.colors.onBtn : t.colors.muted, { fontVariant: ['tabular-nums'] })}>
            {pct ? `+${pct}%` : 'None'}
          </RNText>
        </View>
      </View>
      <View style={{ marginTop: 8 }}>
        <Slider value={stop} min={0} max={TOP_UP_STOPS.length - 1} step={1} onChange={onChange} accessibilityLabel="Top up percentage" />
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginHorizontal: -8 }}>
        {TOP_UP_STOPS.map((p, i) => (
          <Pressable
            key={p}
            onPress={() => onChange(i)}
            accessibilityRole="button"
            accessibilityLabel={p ? `Top up ${p} percent` : 'No top up'}
            accessibilityState={{ selected: i === stop }}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
            style={{ width: 36, height: 28, alignItems: 'center', justifyContent: 'center' }}
          >
            {/* W2-1: 36 x 28, 44 x 44 to tap. */}
            <HitArea x={4} y={8} />
            <RNText style={tx(i === stop ? '800' : '600', 11, i === stop ? t.colors.accentDeep : t.colors.muted, { fontVariant: ['tabular-nums'] })}>
              {p ? `+${p}%` : '0%'}
            </RNText>
          </Pressable>
        ))}
      </View>
      {pct ? (
        <RNText style={tx('500', 12, t.colors.text, { marginTop: 4, textAlign: 'center' })}>
          {`${rupees(base)} + ${rupees(price - base)} top up`}
        </RNText>
      ) : null}
      <View style={{ marginTop: 16, ...cardSurface(t, 20), paddingHorizontal: 16, paddingVertical: 14 }}>
        <FeeBreakdown offerMinor={price * 100} feeRate={feeRate} heldMinor={heldMinor} offerLabel={hunt ? 'Reward' : undefined} />
      </View>
    </View>
  );
}
