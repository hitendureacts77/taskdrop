import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { mapWords, type MapTone } from '../JobsMap';
import { Icon } from '../Icon';
import { Pressy, tx } from '../primitives';
import { useTone } from './shared';

/** Best offer and nearest (jobs), active now and nearest (helpers): two tiles that pick or filter. */
export function StatTiles({
  tiles,
  tone,
  summary,
}: {
  tiles: { label: string; value: string; sub: string; strong?: boolean; onPress?: () => void }[];
  tone: MapTone;
  /** One sentence that says what both tiles say, for screen readers. */
  summary?: string;
}) {
  const t = useTheme();
  const c = useTone(tone);
  return (
    <View accessibilityLabel={summary} style={{ flexDirection: 'row', gap: 8 }}>
      {tiles.map((s) => (
        <Pressy
          key={s.label}
          onPress={s.onPress}
          label={`${s.label}: ${s.value}, ${s.sub}`}
          scaleTo={0.97}
          style={{ flex: 1, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 14, gap: 2, backgroundColor: s.strong ? c.soft : t.colors.surface2, borderWidth: 1, borderColor: s.strong ? c.border : t.colors.line }}
        >
          <RNText style={tx('700', 11, s.strong ? c.ink : t.colors.muted)} numberOfLines={1}>
            {s.label}
          </RNText>
          <RNText style={tx('800', 18, t.colors.ink, { fontVariant: ['tabular-nums'] })} numberOfLines={1}>
            {s.value}
          </RNText>
          <RNText style={tx('600', 11, t.colors.text)} numberOfLines={1}>
            {s.sub}
          </RNText>
        </Pressy>
      ))}
    </View>
  );
}

/** A row of choices in one pill (the 5 / 10 / 25 km reach, the Jobs / Best-paying areas tabs). */
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  label,
  grow = false,
}: {
  /** `locked`: the other mode's side; it shows a lock and the parent opens a switch sheet instead. */
  options: { value: T; label: string; locked?: boolean; lockedHint?: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  grow?: boolean;
}) {
  const t = useTheme();
  return (
    <View accessibilityLabel={label} style={{ flexDirection: 'row', padding: 3, borderRadius: 14, backgroundColor: t.colors.surface2, alignSelf: grow ? 'stretch' : 'auto' }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            onPress={() => onChange(o.value)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            {...(o.locked ? { accessibilityLabel: o.label, accessibilityHint: o.lockedHint ?? 'Locked. Opens a switch to the other mode' } : {})}
            style={{ flex: grow ? 1 : undefined, height: grow ? 34 : 28, paddingHorizontal: 11, borderRadius: 11, flexDirection: 'row', gap: 5, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? t.colors.line : 'transparent' }}
          >
            {o.locked ? <Icon name="lock" size={11} color={t.colors.muted} /> : null}
            <RNText style={tx(on ? '800' : '700', 12, on ? t.colors.ink : t.colors.muted)} numberOfLines={1}>
              {o.label}
            </RNText>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The two notes that used to sit over the map: privacy, and what a pin means. */
export function MapNotes({ tone, legend = true }: { tone: MapTone; legend?: boolean }) {
  const t = useTheme();
  const c = useTone(tone);
  const words = mapWords(tone);
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="lock" size={12} color={c.ink} />
        <RNText style={tx('600', 11.5, t.colors.muted, { flexShrink: 1 })}>{words.privacy}</RNText>
      </View>
      {legend ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {tone === 'people' ? (
            <Icon name="users" size={12} color={c.ink} />
          ) : (
            <View style={{ width: 16, height: 10, borderRadius: 5, backgroundColor: t.colors.ink }} />
          )}
          <RNText style={tx('600', 11.5, t.colors.muted, { flexShrink: 1 })}>{words.legend}</RNText>
        </View>
      ) : null}
    </View>
  );
}
