import { memo, useState, type ReactNode } from 'react';
import { View, Text as RNText, Platform, Pressable } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import type { TaskWithPoster } from '../data/api';
import { Icon, type IconName } from './Icon';
import { Badge, rupees, timeLeft } from './kit';
import { FadeIn, HitArea, Pressy, tx } from './primitives';
import { presenceOf } from '../lib/presence';
import { roughPlace } from '../lib/place';
import { cardSurface, formatINR } from './ui';
import { TopUpBadge } from './TopUpBadge';
import { optionLabels } from './OptionBadges';
import { HuntTag } from './HuntTag';
import { huntLook } from '../data/api';
import { huntPhase, isHunt } from '../lib/hunt';
import { useLayout } from '../lib/layout';
import { PromotedPill, promotedBorder } from './PromotedPill';
import { WhyLine } from './SmartSearch';
import { NowBadge } from './NowParts';
import { isNowTask } from '../lib/nowTask';
import { takeHomeLine } from '../lib/heldWords';
import { keywordIcon } from '../lib/serviceWords';
import { unitLine } from '../lib/priceUnit';
import { isOnlyOnTaskDrop } from '../lib/onlyOnTaskDrop';
import { OnlyOnTaskDropPill } from './OnlyOnTaskDropPill';

const CATEGORY_ICON: Record<string, IconName> = {
  'Home Services': 'home',
  'Repairs & Maintenance': 'wrench',
  'Errands & Delivery': 'truck',
  'Shopping & Sourcing': 'tag',
  'Local Checks & Info': 'pin',
  // Owner, 1 Dec 2026: clearer icons than the old compass, pencil and list.
  'Tech & Websites': 'code',
  'Design & Creative': 'palette',
  'Writing & Content': 'edit',
  'Photo & Video': 'camera',
  'Tutoring & Education': 'school',
  'Career & Resume': 'briefcase',
  'Business & Consulting': 'briefcase',
  'Events & Planning': 'gift',
  'Admin & Data Entry': 'file',
};

export function categoryIcon(category: string | null | undefined): IconName {
  return (category && CATEGORY_ICON[category]) || 'sparkle';
}

/**
 * The icon for one service or task: what its title says first ("tutor" a cap, "plumber" a wrench, "logo" a
 * palette), else its category's. So two different services in one category no longer share one glyph.
 */
export function workIcon(title: string | null | undefined, category: string | null | undefined): IconName {
  return keywordIcon(title) ?? categoryIcon(category);
}

export function categoryLabel(task: { category?: string | null; pillar: string }): string {
  if (task.category) return task.category;
  return task.pillar === 'procurement' ? 'Products' : task.pillar === 'local_intel' ? 'Local Intel' : 'Services';
}

/**
 * A task as a worker browses it: what, how much, how long is left, who asked,
 * and the two things they can do from the list -- save it or apply.
 */
export const WorkCard = memo(function WorkCard({
  task,
  index = 0,
  saved,
  onOpen,
  onApply,
  onAccept,
  onToggleSave,
  km,
  quoted,
  row = false,
  promoted,
  commission,
  forYou = false,
}: {
  task: TaskWithPoster;
  /** The live commission rate (lib/useFees, read once by the list): the card says what the worker is paid. */
  commission: number;
  index?: number;
  saved?: boolean;
  onOpen: () => void;
  onApply: () => void;
  /** Find work: send an offer at the posted price in one tap (the list asks first). Apply is then the second choice. */
  onAccept?: () => void;
  onToggleSave?: () => void;
  /** Distance from the worker's area, when the list is sorted by it. */
  km?: number;
  /** This worker already sent an offer on the task: one per task, so the button edits it. */
  quoted?: boolean;
  /** Desktop Find work (D31): one row of a list card (no card of its own, a one-line description, price and actions on the right). */
  row?: boolean;
  /** A promoted task: 'top' is one of the (at most 2) top spots (blue border), 'badge' keeps its normal place with the pill. */
  promoted?: 'top' | 'badge';
  /** Find work > For you: the reason line is the matched one (a tick, bold). */
  forYou?: boolean;
}) {
  const t = useTheme();
  const { desktop } = useLayout();
  // An open task (plan 1.19 K) has no date: say so instead of showing nothing.
  // A passed date on an open task switches to no fixed date on the server within 15 minutes (plan 1.19 J).
  const noDate = task.status === 'OPEN' && (!task.due_at || new Date(task.due_at).getTime() <= Date.now());
  const left = noDate ? 'No fixed date' : timeLeft(task.due_at);
  const rating =
    task.poster && task.poster.poster_rating_count > 0 ? Number(task.poster.poster_rating_avg).toFixed(1) : null;
  const live = isNowTask(task);
  // City Hunt (D19): a gold tag, the time left to find it, and I'm looking instead of Apply.
  const hunt = isHunt(task);
  // An emergency task (the Emergency button): the whole card is red with white text, and stays on top of the list.
  const now = live && !hunt;
  const cInk = now ? t.colors.onNow : t.colors.ink;
  const cText = now ? t.colors.onNow : t.colors.text;
  const cSub = now ? t.colors.onNowSoft : t.colors.muted;
  const cPrice = now ? t.colors.onNow : t.colors.accentDeep;
  // An ended hunt (or one only reviewing finds) takes no new lookers: the button opens it instead (B151).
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
  const presence = presenceOf(task.poster?.last_seen_at);

  // At most ONE tag, the most important: hunt, top offer, urgent, then the poster's options, difficulty, auto-hire.
  const option = optionLabels(task)[0];
  let tag: ReactNode = null;
  if (hunt) tag = <HuntTag task={task} />;
  else if (now) tag = <NowBadge />;
  else if (task.topup_pct && task.topup_pct > 0) tag = <TopUpBadge pct={task.topup_pct} compact />;
  else if (option) tag = <Badge label={option.label} tone={option.tone} />;
  else if (task.difficulty) tag = <Badge label={task.difficulty} tone="blue" />;
  else if (task.assignment_mode === 'auto') tag = <Badge label="Auto-hire" tone="accent" />;
  // A promoted task shows the PROMOTED pill in the one tag spot (Earn blue; the Hire side never sees this card).
  if (promoted && !now) tag = <PromotedPill side="earn" />;
  // Only on TaskDrop (Unique, option 2): a kind the server marks, so it sits beside the one tag (Urgent included).
  const only = isOnlyOnTaskDrop(task) ? <OnlyOnTaskDropPill /> : null;

  const place =
    km !== undefined && Number.isFinite(km)
      ? (task.loc_label ? (roughPlace(task.loc_label) ?? '') + ' · ' : '') + (km < 1 ? '< 1 km' : `${km.toFixed(km < 10 ? 1 : 0)} km`)
      : task.loc_lat === null
        ? 'Remote'
        : task.loc_label
          ? (roughPlace(task.loc_label) ?? 'Area not shared')
          : '';
  const poster = task.poster?.username ? '@' + task.poster.username : (task.poster?.display_name ?? 'someone');
  const meta = [place, 'by ' + poster, rating ? '★ ' + rating : '', presence.label].filter(Boolean).join(' · ');
  const takeHome = takeHomeLine(task.benchmark_minor, commission, formatINR);
  const unit = unitLine(task);
  // The card as a screen reader names it on a phone (review B17). Not on the web: the card holds its own buttons,
  // so it is not one itself, and a name on a plain div is not allowed there.
  const cardName = Platform.OS === 'web' ? undefined : [task.title, rupees(task.benchmark_minor / 100), place, left].filter(Boolean).join(', ');

  const accept = (radius: number) =>
    onAccept ? (
      <Pressy
        onPress={onAccept}
        label={`Accept ${rupees(task.benchmark_minor / 100)} for ${task.title}`}
        style={{ backgroundColor: now ? t.colors.onNow : t.colors.btn, borderRadius: radius, height: 36, justifyContent: 'center', paddingHorizontal: 16 }}
      >
        <RNText style={tx('800', 13, now ? t.colors.nowDeep : t.colors.onBtn)}>Accept</RNText>
      </Pressy>
    ) : null;
  // Beside Accept, Apply (your own price and words) is drawn as an outline.
  const applyFill = onAccept
    ? { borderWidth: 1.5, borderColor: now ? t.colors.onNow : t.colors.line }
    : { backgroundColor: now ? t.colors.onNow : t.colors.btn };
  const applyInk = onAccept ? (now ? t.colors.onNow : t.colors.accentDeep) : now ? t.colors.nowDeep : t.colors.onBtn;

  if (row) {
    const apply = (
      <Pressy
        onPress={huntOpen ? () => void lookThenOpen() : hunt ? onOpen : onApply}
        label={huntOpen ? `I’m looking for ${task.title}` : hunt ? `See ${task.title}` : quoted ? `Edit your offer for ${task.title}` : `Apply for ${task.title}`}
        style={{ ...applyFill, borderRadius: 10, height: 36, justifyContent: 'center', paddingHorizontal: 18 }}
      >
        <RNText style={tx('800', 13, applyInk)}>{huntOpen ? 'I’m looking' : hunt ? 'See it' : quoted ? 'Edit offer' : 'Apply'}</RNText>
      </Pressy>
    );
    return (
      <Pressy
        containsControls
        label={cardName}
        onPress={onOpen}
        scaleTo={1}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 24,
          paddingVertical: 16,
          paddingHorizontal: 20,
          borderTopWidth: index > 0 ? 1 : 0,
          borderTopColor: t.colors.line,
          ...(promoted === 'top' ? { backgroundColor: t.colors.purpleSoft } : null),
          ...(now ? { backgroundColor: t.colors.nowFill, borderTopColor: t.colors.nowFill } : null),
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 22 }}>
            <RNText style={tx('700', 11.5, cSub, { flexShrink: 1 })} numberOfLines={1}>
              {categoryLabel(task)}
            </RNText>
            {tag}
            {only}
          </View>
          <RNText style={tx('800', 15.5, cInk, { letterSpacing: -0.2 })} numberOfLines={1}>
            {task.title}
          </RNText>
          {task.description ? (
            <RNText style={tx('400', 13, cText)} numberOfLines={1}>
              {task.description}
            </RNText>
          ) : null}
          <RNText style={tx('500', 12, cSub)} numberOfLines={1}>
            {meta}
          </RNText>
          <WhyLine role="earn" why={task.match_why} match={forYou} />
        </View>
        <View style={{ alignItems: 'flex-end', gap: 6 }}>
          <RNText style={tx('800', 20, cPrice, { fontVariant: ['tabular-nums'], letterSpacing: -0.3 })}>{rupees(task.benchmark_minor / 100)}</RNText>
          {unit ? <RNText style={tx('600', 11.5, cSub, { fontVariant: ['tabular-nums'], marginTop: -4 })} numberOfLines={1}>{unit}</RNText> : null}
          {takeHome ? <RNText style={tx('600', 11.5, cSub, { fontVariant: ['tabular-nums'] })} numberOfLines={1}>{takeHome}</RNText> : null}
          {left && !hunt ? (
            <RNText style={tx('700', 12, now ? t.colors.onNowSoft : noDate ? t.colors.muted : left === 'overdue' ? t.colors.signalDeep : t.colors.goldInk)} numberOfLines={1}>
              {left}
            </RNText>
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {onToggleSave ? (
              <Pressable
                onPress={onToggleSave}
                accessibilityRole="button"
                accessibilityLabel={saved ? 'Remove from saved' : 'Save for later'}
                style={{ width: 36, height: 36, borderRadius: 10, borderWidth: 1, borderColor: now ? t.colors.onNowSoft : t.colors.line, backgroundColor: now ? t.colors.nowFill : t.colors.surface, alignItems: 'center', justifyContent: 'center' }}
              >
                <Icon name="bookmark" size={16} color={now ? t.colors.onNow : saved ? t.colors.accentDeep : t.colors.muted} strokeWidth={saved ? 2.6 : 1.8} />
              </Pressable>
            ) : null}
            {accept(10)}
            {apply}
          </View>
        </View>
      </Pressy>
    );
  }

  const clock =
    left && !hunt ? (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, flexShrink: 1 }}>
        <Icon name="clock" size={12} color={now ? t.colors.onNowSoft : noDate ? t.colors.muted : left === 'overdue' ? t.colors.signal : t.colors.gold} strokeWidth={2} />
        <RNText style={tx('700', 11.5, now ? t.colors.onNowSoft : noDate ? t.colors.muted : left === 'overdue' ? t.colors.signalDeep : t.colors.goldInk)} numberOfLines={1}>{left}</RNText>
      </View>
    ) : null;

  return (
    <FadeIn duration={360} delay={Math.min(index, 6) * 60} translateY={8} style={{ marginTop: 12 }}>
      <Pressy
        containsControls
        label={cardName}
        onPress={onOpen}
        scaleTo={0.985}
        style={[
          cardSurface(t),
          {
            // Fixed height: every card in a row is the same height (design D21). On a desktop the
            // card is as tall as its content (title block fixed at 2 lines, one meta line), so the
            // meta line and the price row are never squeezed or clipped when the page is scaled.
            ...(desktop ? { minHeight: 208 } : { height: 208 }),
            gap: 8,
            // An emergency task is a red card (docs/design/now-button/NowList.dc.html).
            borderColor: now ? t.colors.nowFill : t.colors.line,
            ...(now ? { backgroundColor: t.colors.nowFill, shadowColor: t.colors.nowFill, shadowOpacity: 0.3, shadowRadius: 18, elevation: 4 } : null),
            padding: 16,
          },
          promotedBorder(t, 'earn', promoted === 'top'),
        ]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 24 }}>
          <Icon name={categoryIcon(task.category)} size={14} color={now ? t.colors.onNowSoft : t.colors.accentDeep} strokeWidth={1.9} />
          <RNText style={tx('700', 11.5, cSub, { flexShrink: 1 })} numberOfLines={1}>
            {categoryLabel(task)}
          </RNText>
          {tag}
          {only}
          <View style={{ flex: 1 }} />
          {onToggleSave ? (
            <Pressable
              onPress={onToggleSave}
              hitSlop={11}
              accessibilityRole="button"
              accessibilityLabel={saved ? 'Remove from saved' : 'Save for later'}
            >
              {/* B172: 18 px icon, 40 px to tap. */}
              <HitArea x={11} y={11} />
              <Icon name="bookmark" size={18} color={now ? t.colors.onNow : saved ? t.colors.accentDeep : t.colors.muted} strokeWidth={saved ? 2.6 : 1.8} />
            </Pressable>
          ) : null}
        </View>
        <RNText style={tx('800', 15, cInk, { letterSpacing: -0.2, lineHeight: 20, height: 40 })} numberOfLines={2}>
          {task.title}
        </RNText>
        <RNText style={tx('600', 12, cSub)} numberOfLines={1}>
          {meta}
        </RNText>
        <WhyLine role="earn" why={task.match_why} match={forYou} />
        <View style={{ flex: 1 }} />
        {takeHome ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <RNText style={tx('600', 11.5, cSub, { fontVariant: ['tabular-nums'], flexShrink: 1 })} numberOfLines={1}>{takeHome}</RNText>
            {onAccept ? clock : null}
          </View>
        ) : null}
        {unit ? <RNText style={tx('600', 11.5, cSub, { fontVariant: ['tabular-nums'] })} numberOfLines={1}>{unit}</RNText> : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: onAccept ? 8 : 10 }}>
          <RNText style={tx('800', 20, cPrice, { fontVariant: ['tabular-nums'], letterSpacing: -0.3 })}>{rupees(task.benchmark_minor / 100)}</RNText>
          {onAccept ? null : clock}
          <View style={{ flex: 1 }} />
          {accept(999)}
          <Pressy
            onPress={huntOpen ? () => void lookThenOpen() : hunt ? onOpen : onApply}
            label={huntOpen ? `I’m looking for ${task.title}` : hunt ? `See ${task.title}` : quoted ? `Edit your offer for ${task.title}` : `Apply for ${task.title}`}
            style={{ ...applyFill, borderRadius: 999, height: 36, justifyContent: 'center', paddingHorizontal: onAccept ? 14 : 16 }}
          >
            <RNText style={tx('800', 13, applyInk)}>{huntOpen ? 'I’m looking' : hunt ? 'See it' : quoted ? 'Edit offer' : 'Apply'}</RNText>
          </Pressy>
        </View>
      </Pressy>
    </FadeIn>
  );
});
