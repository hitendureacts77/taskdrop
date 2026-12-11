import { useState } from 'react';
import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { huntLook, type Task, type TaskWithPoster } from '../../data/api';
import { huntPhase, isHunt } from '../../lib/hunt';
import { roughPlace } from '../../lib/place';
import { useLayout } from '../../lib/layout';
import { Icon } from '../Icon';
import { rupees } from '../kit';
import { categoryLabel } from '../WorkCard';
import { Pressy, tx } from '../primitives';
import { cardSurface } from '../ui';
import { NewBadge } from '../HomeLive';

/** The small "Idea" tag: these are ideas to post, not services TaskDrop sells. */
export function IdeaTag({ plural = false }: { plural?: boolean }) {
  const t = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        borderRadius: 999,
        paddingHorizontal: 8,
        paddingVertical: 3,
        backgroundColor: t.colors.surface2,
        borderWidth: 1,
        borderColor: t.colors.line,
      }}
    >
      <Icon name="sparkle" size={10} color={t.colors.muted} strokeWidth={2} />
      <RNText style={tx('700', 10.5, t.colors.muted)}>{plural ? 'Ideas' : 'Idea'}</RNText>
    </View>
  );
}

// ------------------------------------------------------------ hire ----------

/**
 * A task's one next step. Colour by whose move it is (task 1.19, decision 6): `accent` is yours (the mode's colour,
 * a filled button), `muted` is waiting on the other person, `signal` is a problem. Gold stays for verified only.
 */
export type PublishedStep = { line: string; button: string; tone: 'accent' | 'muted' | 'signal' };

/**
 * "Needs you now" as a short table on the desktop Home (WebHire, task 1.19 F): task, status, offers (with the
 * "N new" pop), budget, the one next step; the link opens all of them in My tasks.
 */
export function PublishedTable({
  rows,
  onOpen,
  onManage,
  total,
}: {
  rows: { task: Task; step: PublishedStep; offers: number; fresh?: number }[];
  onOpen: (task: Task) => void;
  onManage: () => void;
  /** Every live task, for "All N in My tasks". */
  total: number;
}) {
  const t = useTheme();
  const { scale } = useLayout();
  const head = (label: string, flex: number) => (
    <RNText style={tx('700', 11, t.colors.muted, { flex, letterSpacing: 0.9 })}>{label}</RNText>
  );
  return (
    <View testID="home-needs-table" style={[cardSurface(t, 16), { overflow: 'hidden' }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingVertical: 16 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.colors.accent }} />
        <RNText accessibilityRole="header" style={tx('800', 17, t.colors.ink, { flex: 1, letterSpacing: -0.3 })}>
          Needs you now
        </RNText>
        <Pressable onPress={onManage} accessibilityRole="button" hitSlop={8}>
          <RNText style={tx('700', 13, t.colors.accentDeep)}>{`All ${total} in My tasks ›`}</RNText>
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 10, borderTopWidth: 1, borderBottomWidth: 1, borderColor: t.colors.line, backgroundColor: t.colors.surface2 }}>
        {head('TASK', 2.6)}
        {head('STATUS', 1.2)}
        {head('OFFERS', 1)}
        {head('BUDGET', 0.8)}
        <View style={{ width: 150 }} />
      </View>
      {rows.map(({ task, step, offers, fresh = 0 }, i) => {
        const ink = step.tone === 'accent' ? t.colors.accentDeep : step.tone === 'signal' ? t.colors.signalDeep : t.colors.muted;
        const strong = step.tone === 'accent';
        const where = task.loc_lat === null ? 'Remote' : (roughPlace(task.loc_label) ?? '');
        const sub = [where, task.category].filter(Boolean).join(' · ');
        return (
          <Pressable
            key={task.id}
            onPress={() => onOpen(task)}
            accessibilityRole="button"
            accessibilityLabel={`${task.title}. ${step.line}. ${step.button}`}
            style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              paddingHorizontal: 20,
              paddingVertical: 14,
              borderTopWidth: i === 0 ? 0 : 1,
              borderTopColor: t.colors.line,
              backgroundColor: hovered ? t.colors.surface2 : 'transparent',
            })}
          >
            <View style={{ flex: 2.6, minWidth: 0 }}>
              <RNText style={tx('700', 14, t.colors.ink, { lineHeight: 19 })} numberOfLines={2}>
                {task.title}
              </RNText>
              {sub ? (
                <RNText style={tx('500', 12, t.colors.muted, { marginTop: 2 })} numberOfLines={1}>
                  {sub}
                </RNText>
              ) : null}
            </View>
            <RNText style={tx('700', 12.5, ink, { flex: 1.2 })} numberOfLines={2}>
              {step.line}
            </RNText>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <RNText style={tx(offers > 0 ? '700' : '500', 13, offers > 0 ? t.colors.accentDeep : t.colors.muted)}>
                {task.status !== 'OPEN' ? '–' : offers > 0 ? `${offers} offer${offers === 1 ? '' : 's'}` : 'No offers'}
              </RNText>
              {task.status === 'OPEN' && fresh > 0 ? <NewBadge count={fresh} /> : null}
            </View>
            <RNText style={tx('800', 14, t.colors.ink, { flex: 0.8, fontVariant: ['tabular-nums'] })}>
              {rupees(task.benchmark_minor / 100)}
            </RNText>
            {/* The last column keeps its 150 px (the columns stay under their headers); the button hugs its
                words, 32 px tall, at the right edge (design D2). */}
            <View style={{ width: 150, alignItems: 'flex-end' }}>
              <View
                style={{
                  minWidth: 96 / scale,
                  height: 32 / scale,
                  paddingHorizontal: 16,
                  borderRadius: 10,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: strong ? t.colors.btn : t.colors.surface,
                  borderWidth: strong ? 0 : 1,
                  borderColor: t.colors.accentBorder,
                }}
              >
                <RNText style={tx('800', 13, strong ? t.colors.onBtn : t.colors.accentDeep)} numberOfLines={1}>
                  {step.button}
                </RNText>
              </View>
            </View>
          </Pressable>
        );
      })}
      {/* Chat is locked until the poster hires someone (rule 3); questions go on the task meanwhile. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingVertical: 12, borderTopWidth: 1, borderTopColor: t.colors.line }}>
        <Icon name="lock" size={13} color={t.colors.muted} />
        <RNText style={tx('500', 12, t.colors.muted, { flex: 1 })}>
          Chat opens after you hire. Before that, workers send offers and you can answer questions on the task.
        </RNText>
      </View>
    </View>
  );
}

// ------------------------------------------------------------ earn ----------

/** One job in the "Jobs near" list card (WebEarn): what, who, how far, the price and Apply. */
export function JobRow({
  task,
  km,
  quoted,
  first,
  onOpen,
  onApply,
}: {
  task: TaskWithPoster;
  km: number;
  quoted: boolean;
  first: boolean;
  onOpen: () => void;
  onApply: () => void;
}) {
  const t = useTheme();
  // City Hunt: the same buttons as its card (WorkCard): I'm looking while it is live, otherwise open it.
  const hunt = isHunt(task);
  const huntOpen = hunt && huntPhase(task) === 'live';
  const [looking, setLooking] = useState(false);
  const lookThenOpen = async () => {
    if (looking) return;
    setLooking(true);
    try {
      await huntLook(task.id);
    } catch {
      /* the task page says why, and still lets them send a find */
    } finally {
      setLooking(false);
      onOpen();
    }
  };
  const rating =
    task.poster && task.poster.poster_rating_count > 0 ? Number(task.poster.poster_rating_avg).toFixed(1) : null;
  const who = task.poster?.username ? '@' + task.poster.username : (task.poster?.display_name ?? '');
  const meta = [categoryLabel(task), roughPlace(task.loc_label) ?? '', who, rating ? '★ ' + rating : ''].filter(Boolean).join(' · ');
  const button = huntOpen ? 'I’m looking' : hunt ? 'See it' : quoted ? 'Edit offer' : 'Apply';
  return (
    <Pressy
      containsControls
      onPress={onOpen}
      scaleTo={0.995}
      label={task.title}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 20, paddingVertical: 13, borderTopWidth: first ? 0 : 1, borderTopColor: t.colors.line }}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <RNText style={tx('700', 14.5, t.colors.ink, { lineHeight: 19 })} numberOfLines={1}>
          {task.title}
        </RNText>
        <RNText style={tx('500', 12, t.colors.muted, { marginTop: 2 })} numberOfLines={1}>
          {meta}
        </RNText>
      </View>
      <RNText style={tx('500', 12.5, t.colors.muted, { width: 64, textAlign: 'right', fontVariant: ['tabular-nums'] })}>
        {km < 1 ? '< 1 km' : `${km.toFixed(km < 10 ? 1 : 0)} km`}
      </RNText>
      <RNText style={tx('800', 15.5, t.colors.accentDeep, { width: 84, textAlign: 'right', fontVariant: ['tabular-nums'] })}>
        {rupees(task.benchmark_minor / 100)}
      </RNText>
      <Pressy
        onPress={huntOpen ? () => void lookThenOpen() : hunt ? onOpen : onApply}
        label={huntOpen ? `I’m looking for ${task.title}` : hunt ? `See ${task.title}` : quoted ? `Edit your offer for ${task.title}` : `Apply for ${task.title}`}
        style={{ width: 90, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.btn }}
      >
        <RNText style={tx('800', 13, t.colors.onBtn)}>{button}</RNText>
      </Pressy>
    </Pressy>
  );
}
