import { View, Text as RNText } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { cardSurface } from '../ui';
import { rupees } from '../kit';
import { FadeIn, Pressy, tx } from '../primitives';
import type { CrewSummary, CrewTask } from '../../lib/crewCards';
import { ActionButton, CardAct, CardTop, HintLine, StatusPill } from './bits';

/**
 * One card for a whole crew post (owner decision, 3 Dec 2026): the title, "Crew · 3 of 4 hired", the most
 * pressing state across the helpers and a bar with one segment per helper. A tap opens the crew page, where each
 * helper is listed and opens their own job (review, pay, chat, report stay per helper there). The words come from
 * lib/crewCards; the look follows PosterCard. `flat`: inside the desktop table, no card of its own.
 */
export function CrewPostCard({
  title,
  slots,
  summary,
  priceMinor,
  index = 0,
  flat = false,
  onOpen,
}: {
  title: string;
  slots: readonly CrewTask[];
  summary: CrewSummary;
  /** What each helper gets (every slot has the same price). */
  priceMinor: number;
  index?: number;
  flat?: boolean;
  onOpen: () => void;
}) {
  const t = useTheme();
  const segment = (s: CrewTask) =>
    s.status === 'WORK_DONE' || (s.status === 'LOCKED' && !s.funded_at)
      ? t.colors.accentDeep
      : s.status === 'DISPUTED' || s.status === 'OVERDUE'
        ? t.colors.signalDeep
        : s.status === 'OPEN' || s.status === 'CANCELLED'
          ? t.colors.line
          : t.colors.accent;
  const body = (
    <Pressy
      containsControls
      onPress={onOpen}
      scaleTo={0.985}
      label={`${title}. ${summary.label}. ${summary.state}`}
      style={flat ? { padding: 14 } : [cardSurface(t, 20), { padding: 14, opacity: summary.tone === 'closed' ? 0.82 : 1 }]}
    >
      <CardTop pill={<StatusPill label={summary.state} tone={summary.tone} />} meta={`Crew task · ${summary.size} workers`} />
      <RNText style={tx('800', 16, t.colors.ink, { marginTop: 9, letterSpacing: -0.2, lineHeight: 21 })} numberOfLines={2}>
        {title}
      </RNText>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
        <RNText style={tx('700', 13, t.colors.ink, { flex: 1 })}>{summary.label}</RNText>
        <RNText style={tx('600', 12, t.colors.muted, { fontVariant: ['tabular-nums'] })}>{rupees(priceMinor / 100)} each</RNText>
      </View>
      <View style={{ flexDirection: 'row', gap: 6, marginTop: 10 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {slots.map((s) => (
          <View key={s.id} style={{ flex: 1, height: 6, borderRadius: 6, backgroundColor: segment(s) }} />
        ))}
      </View>
      {summary.detail ? <HintLine hint={{ tone: 'acc', text: `${summary.detail}. Open the crew to see each worker.` }} /> : null}
      <CardAct>
        <ActionButton big kind={summary.needYou > 0 ? 'primary' : 'outline'} label="Open the crew" onPress={onOpen} a11y={`Open the crew: ${title}`} />
      </CardAct>
    </Pressy>
  );
  if (flat) return body;
  return (
    <FadeIn duration={340} delay={Math.min(index, 6) * 60} translateY={8} style={{ marginTop: 12 }}>
      {body}
    </FadeIn>
  );
}
