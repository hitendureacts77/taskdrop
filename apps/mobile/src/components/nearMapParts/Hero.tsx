import { View, Text as RNText } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { type MapTone } from '../JobsMap';
import { Icon } from '../Icon';
import { HitArea, Pressy, tx } from '../primitives';
import { useTone } from './shared';

/** "2.2 km" / "under 1 km": a distance as a value (no tilde), for the hero and tiles. */
export function kmValue(km: number): string {
  return km < 1 ? 'under 1 km' : `${km.toFixed(km < 10 ? 1 : 0)} km`;
}

/**
 * The big card at the top of the panel and the low phone sheet (plan D21, made simpler in D23): the best offer
 * near you, large, what it is and where, one clear button, and one line that sums up the rest. In the Helpers
 * and My people layers it holds the nearest person.
 */
export function HeroCard({
  tone,
  label,
  value,
  title,
  meta,
  onFocus,
  onOpen,
  openLabel = 'View task',
  summary,
  compact = false,
  wordy = false,
}: {
  /** The value is words (Hire: the nearest helper's service), not a number: smaller, up to two lines. */
  wordy?: boolean;
  tone: MapTone;
  label: string;
  value: string;
  title: string;
  meta?: string;
  /** Tapping the text flies the map to it. */
  onFocus?: () => void;
  onOpen: () => void;
  openLabel?: string;
  /** One line under the card: "4 jobs within 10 km · 3 from home". */
  summary?: string;
  /** Phone: a smaller amount and tighter spacing. */
  compact?: boolean;
}) {
  const t = useTheme();
  const c = useTone(tone);
  return (
    <View style={{ borderRadius: compact ? 18 : 20, padding: compact ? 14 : 16, gap: compact ? 10 : 12, backgroundColor: c.soft, borderWidth: 1, borderColor: c.border }}>
      <View style={{ flexDirection: 'row', alignItems: compact ? 'center' : 'flex-start', gap: compact ? 10 : 12 }}>
        <Pressy onPress={onFocus} label={`${label}: ${value}, ${title}${meta ? `, ${meta}` : ''}`} scaleTo={0.98} style={{ flex: 1, minWidth: 0, gap: compact ? 0 : 4 }}>
          <RNText style={tx('800', compact ? 10.5 : 11.5, c.ink, { letterSpacing: 0.6 })} numberOfLines={1}>
            {label}
          </RNText>
          {wordy ? (
            <RNText style={tx('800', compact ? 21 : 24, t.colors.ink, { letterSpacing: -0.5, lineHeight: compact ? 26 : 30 })} numberOfLines={2}>
              {value}
            </RNText>
          ) : (
            <RNText style={tx('800', compact ? 28 : 34, t.colors.ink, { letterSpacing: compact ? -0.8 : -1, lineHeight: compact ? 34 : 40, fontVariant: ['tabular-nums'] })} numberOfLines={1}>
              {value}
            </RNText>
          )}
          <RNText style={tx('700', compact ? 12.5 : 13.5, t.colors.ink)} numberOfLines={1}>
            {title}
          </RNText>
          {meta ? (
            <RNText style={tx('600', compact ? 11.5 : 12, t.colors.muted)} numberOfLines={1}>
              {meta}
            </RNText>
          ) : null}
        </Pressy>
        <Pressy
          onPress={onOpen}
          label={`${openLabel}: ${title}`}
          style={{ height: 40, paddingHorizontal: compact ? 16 : 14, borderRadius: 14, backgroundColor: t.colors.btn, flexDirection: 'row', alignItems: 'center', gap: 6 }}
        >
          <RNText style={tx('800', 13, t.colors.onBtn)}>{openLabel}</RNText>
          {compact ? null : <Icon name="chevronRight" size={14} color={t.colors.onBtn} />}
        </Pressy>
      </View>
      {summary ? (
        <RNText style={tx('700', compact ? 11.5 : 12, c.ink)} numberOfLines={1}>
          {summary}
        </RNText>
      ) : null}
    </View>
  );
}

/**
 * The hero as one slim row, for the wide panel's small control box (owner video, 5 Dec 2026): the label over
 * the amount and what it is, and a small open button, so the list below gets the height.
 */
export function HeroStrip({
  tone,
  label,
  value,
  title,
  onFocus,
  onOpen,
  openLabel = 'View task',
}: {
  tone: MapTone;
  label: string;
  value: string;
  title: string;
  onFocus?: () => void;
  onOpen: () => void;
  openLabel?: string;
}) {
  const t = useTheme();
  const c = useTone(tone);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 14, paddingVertical: 7, paddingLeft: 12, paddingRight: 7, backgroundColor: c.soft, borderWidth: 1, borderColor: c.border }}>
      <Pressy onPress={onFocus} label={`${label}: ${value}, ${title}`} scaleTo={0.98} style={{ flex: 1, minWidth: 0 }}>
        <RNText style={tx('800', 10, c.ink, { letterSpacing: 0.6 })} numberOfLines={1}>
          {label}
        </RNText>
        <RNText style={tx('700', 12.5, t.colors.muted)} numberOfLines={1}>
          <RNText style={tx('800', 15, t.colors.ink, { fontVariant: ['tabular-nums'] })}>{value}</RNText>
          {`  ${title}`}
        </RNText>
      </Pressy>
      <Pressy
        onPress={onOpen}
        label={`${openLabel}: ${title}`}
        style={{ height: 32, paddingHorizontal: 12, borderRadius: 11, backgroundColor: t.colors.btn, flexDirection: 'row', alignItems: 'center', gap: 4 }}
      >
        <HitArea y={4} />
        <RNText style={tx('800', 12, t.colors.onBtn)}>{openLabel}</RNText>
        <Icon name="chevronRight" size={12} color={t.colors.onBtn} />
      </Pressy>
    </View>
  );
}
