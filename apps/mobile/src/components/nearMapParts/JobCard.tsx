import { View, Text as RNText } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { presenceOf } from '../../lib/presence';
import { areaName, farText, firstName, initialsOf } from '../mapPins';
import { TopUpBadge } from '../TopUpBadge';
import { Icon } from '../Icon';
import { rupees } from '../kit';
import { Pressy, tx } from '../primitives';
import { unitLine } from '../../lib/priceUnit';
import { isOnlyOnTaskDrop } from '../../lib/onlyOnTaskDrop';
import { OnlyOnTaskDropPill } from '../OnlyOnTaskDropPill';
import { type MapJob, useTone } from './shared';
import { JustPosted } from './ListRows';

/**
 * A picked job: who posted it, what it is, the offer and Open task. On the
 * desktop map it sits above the pin; on a phone it replaces the sheet and
 * steps to the next job in the same area.
 */
export function JobCard({
  job: j,
  now,
  onOpen,
  onClose,
  step,
}: {
  job: MapJob;
  now: number;
  onOpen: () => void;
  onClose: () => void;
  step?: { index: number; count: number; label: string; prev: () => void; next: () => void };
}) {
  const t = useTheme();
  const c = useTone('jobs');
  const p = j.poster;
  const name = p ? firstName(p.display_name || p.username) : 'Someone';
  const presence = p ? presenceOf(p.last_seen_at, now).label : null;
  const rating = p && p.poster_rating_count > 0 ? `${Number(p.poster_rating_avg).toFixed(1)} ★` : null;
  const big = step !== undefined;
  const price = rupees(j.benchmark_minor / 100);
  const arrow = (label: string, onPress: () => void, flip: boolean) => (
    <Pressy
      onPress={onPress}
      label={label}
      style={{ width: 48, height: 48, borderRadius: 16, borderWidth: 1, borderColor: t.colors.line, backgroundColor: t.colors.surface2, alignItems: 'center', justifyContent: 'center' }}
    >
      <View style={flip ? { transform: [{ scaleX: -1 }] } : undefined}>
        <Icon name="chevronRight" size={18} color={t.colors.ink} />
      </View>
    </Pressy>
  );
  return (
    <View
      style={{
        borderRadius: big ? 26 : 20,
        backgroundColor: t.colors.surface,
        borderWidth: 1,
        borderColor: t.colors.line,
        padding: 16,
        gap: big ? 14 : 12,
        shadowColor: '#000',
        shadowOpacity: 0.3,
        shadowRadius: 22,
        shadowOffset: { width: 0, height: 10 },
        elevation: 10,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: big ? 36 : 32, height: big ? 36 : 32, borderRadius: 999, backgroundColor: c.soft, alignItems: 'center', justifyContent: 'center' }}>
          <RNText style={tx('800', 12, c.ink)}>{initialsOf(p?.display_name || p?.username)}</RNText>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <RNText style={tx('700', 13.5, t.colors.ink)} numberOfLines={1}>
            {name}
          </RNText>
          {presence || rating ? (
            <RNText style={tx('600', 11.5, t.colors.muted)} numberOfLines={1}>
              {[presence, rating].filter(Boolean).join(' · ')}
            </RNText>
          ) : null}
        </View>
        <Pressy onPress={onClose} label="Close" style={{ width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: t.colors.line, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="close" size={14} color={t.colors.text} />
        </Pressy>
      </View>
      <View style={{ gap: 4 }}>
        {isOnlyOnTaskDrop(j) ? <OnlyOnTaskDropPill /> : null}
        <RNText style={tx('800', big ? 17 : 15, t.colors.ink, { lineHeight: big ? 22 : 20 })} numberOfLines={2}>
          {j.title}
        </RNText>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Icon name="pin" size={12} color={t.colors.muted} />
          <RNText style={tx('600', 12, t.colors.muted, { flexShrink: 1 })} numberOfLines={1}>
            {areaName(j.loc_label)} area · {farText(j.km)}
          </RNText>
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <RNText style={tx('800', big ? 26 : 24, t.colors.ink, { fontVariant: ['tabular-nums'], letterSpacing: -0.5 })}>{price}</RNText>
        {unitLine(j) ? <RNText style={tx('600', 12, t.colors.muted, { fontVariant: ['tabular-nums'] })} numberOfLines={1}>{unitLine(j)}</RNText> : null}
        <TopUpBadge pct={j.topup_pct} compact />
        {j.fresh ? <JustPosted tone="jobs" /> : null}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {step && step.count > 1 ? arrow('Previous task', step.prev, true) : null}
        <Pressy
          onPress={onOpen}
          label={`Send an offer on: ${j.title}`}
          style={{ flex: 1, height: big ? 48 : 44, borderRadius: big ? 16 : 14, backgroundColor: t.colors.btn, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}
        >
          <RNText style={tx('800', big ? 15 : 14, t.colors.onBtn)}>Send offer</RNText>
          <Icon name="chevronRight" size={16} color={t.colors.onBtn} />
        </Pressy>
        {step && step.count > 1 ? arrow('Next task', step.next, false) : null}
      </View>
      {step && step.count > 1 ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          {step.count <= 8
            ? Array.from({ length: step.count }, (_, i) => (
                <View key={i} style={{ width: i === step.index ? 18 : 6, height: 6, borderRadius: 3, backgroundColor: i === step.index ? c.hue : t.colors.line }} />
              ))
            : null}
          <RNText style={tx('600', 11, t.colors.muted, { marginLeft: 6 })}>
            {step.index + 1} of {step.count} {step.label}
          </RNText>
        </View>
      ) : null}
    </View>
  );
}
