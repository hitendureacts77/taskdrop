import type { ReactNode } from 'react';
import { View, Text as RNText } from 'react-native';
import { cardSurface } from './ui';
import { Icon } from './Icon';
import { rupees } from './kit';
import { tx } from './primitives';
import { TaskDescription, type ExtraRow } from './TaskDescription';
import { TaskMediaThumb } from './TaskMediaThumb';
import { useTheme } from '../providers/ThemeProvider';
import { taskCardTitle, type CardRow } from '../lib/taskCardRows';

export type CardMilestone = { title: string; pct: number };

/** The steps stored on a task, keeping only well-formed ones. */
export function milestonesOf(v: unknown): CardMilestone[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((m) => m as Partial<CardMilestone>)
    .filter((m): m is CardMilestone => typeof m.title === 'string' && typeof m.pct === 'number');
}

/** The steps a task was split into, with the share of the price each carries. */
export function StepsCard({ steps, base, style }: { steps: CardMilestone[]; base: number; style?: object }) {
  const t = useTheme();
  if (steps.length === 0) return null;
  const card = { ...cardSurface(t, 18), padding: 15, marginTop: 12 } as const;
  return (
    <View style={{ ...card, ...style }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="flag" size={16} color={t.colors.accent} />
        <RNText style={tx('800', 15, t.colors.ink)}>Steps ({steps.length})</RNText>
      </View>
      {steps.map((m, i) => (
        <View key={m.title} style={{ flexDirection: 'row', alignItems: 'center', marginTop: 10, backgroundColor: t.colors.surface2, borderRadius: 10, padding: 11 }}>
          <RNText style={tx('600', 13, t.colors.ink, { flex: 1 })}>{i + 1}. {m.title}</RNText>
          <RNText style={tx('700', 12, t.colors.accentDeep)}>{rupees((base / 100) * (m.pct / 100))}</RNText>
        </View>
      ))}
    </View>
  );
}

/**
 * The task card both sides read (task 1.34): a header, then the description with its facts and the photo. The poster
 * sees it as "Your task", the worker as "The task"; the rows differ only by what the viewer may know (lib/taskCardRows).
 * The worker's steps come right under it; on the poster's page the steps sit after the options panel instead.
 */
export function TaskCard({
  viewer,
  title,
  description,
  rows,
  media,
  steps,
  base,
  topGap,
  lead,
  placeButtons,
  testID,
}: {
  viewer: 'poster' | 'worker';
  title: string;
  description: string;
  rows: CardRow[];
  media: { path: string; kind: 'image' | 'video'; seconds: number | null } | null;
  /** Worker only: drawn under the card. */
  steps?: CardMilestone[];
  base?: number;
  /** Space above the header. */
  topGap: number;
  /** Drawn at the top of the card, above the description (the worker's long title, badges). */
  lead?: ReactNode;
  /** Drawn under the Location row, or under the details when the description already says the place. */
  placeButtons?: ReactNode;
  testID?: string;
}) {
  const t = useTheme();
  const extraRows: ExtraRow[] = rows.map((r) =>
    r.chips
      ? {
          label: r.label,
          node: (
            <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {r.chips.map((s) => (
                <View key={s} style={{ borderWidth: 1, borderColor: t.colors.line, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 }}>
                  <RNText style={tx('600', 11, t.colors.text)}>{s}</RNText>
                </View>
              ))}
            </View>
          ),
        }
      : { label: r.label, value: r.value ?? '' },
  );
  const placeRow = extraRows.find((r) => r.label === 'Location' || r.label === 'Address');
  if (placeRow && placeButtons) placeRow.below = placeButtons;
  return (
    <View testID={testID}>
      <View accessibilityRole="header" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: topGap }}>
        <RNText style={tx('800', 17, t.colors.ink, { letterSpacing: -0.3 })}>{taskCardTitle(viewer)}</RNText>
        <View style={{ flex: 1, height: 1, backgroundColor: t.colors.line }} />
      </View>
      <View style={{ ...cardSurface(t, 18), padding: 16, marginTop: 10 }}>
        {lead}
        <TaskDescription text={description} title={title} size="sm" extraRows={extraRows} />
        {placeRow ? null : placeButtons}
        {media ? (
          <View style={{ marginTop: 12 }}>
            <TaskMediaThumb path={media.path} kind={media.kind} seconds={media.seconds} size={84} />
          </View>
        ) : null}
      </View>
      {viewer === 'worker' && steps && steps.length > 0 ? <StepsCard steps={steps} base={base ?? 0} /> : null}
    </View>
  );
}
