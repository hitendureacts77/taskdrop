import { type ReactNode } from 'react';
import { Badge, SwipeTabs, TopBar, UnderlineTabs, timeAgo, timeLeft } from '../components/kit';
import { TaskQuestions } from '../components/TaskQuestions';
import { Icon } from '../components/Icon';
import { View, Text as RNText, Pressable, Platform, ScrollView } from 'react-native';
import { Screen, cardSurface } from '../components/ui';
import { useNav } from '../providers/NavProvider';
import { FadeIn, tx } from '../components/primitives';
import { TaskDescription } from '../components/TaskDescription';
import { TaskMediaHero } from '../components/TaskMediaHero';
import { TaskOffersCard } from '../components/TaskOffersBoard';
import { TwoPane } from '../components/TwoPane';
import { OnlyOnTaskDropPill } from '../components/OnlyOnTaskDropPill';
import { tagInk, isFeedRow } from './taskDetail/types';
import { TaskUnavailable, TaskLoadFailed, TaskById } from './taskDetail/TaskLinkStates';
import { useTaskDetailState } from './taskDetail/useTaskDetailState';
import { useTaskDetailLayout } from './taskDetail/useTaskDetailLayout';
import { buildTaskOfferPanel } from './taskDetail/buildTaskOfferPanel';
import { buildTaskSheets } from './taskDetail/buildTaskSheets';

/**
 * Task detail — pixel parity with docs/design/_design_markup.html lines
 * 706-751 (back/share row, identity row, tag, title, body, media pair,
 * price/complete-by row, detail rows, masked-contacts note). The bottom
 * ±₹ quote stepper is kept from the previous implementation per brief —
 * the markup's own CTA here just opens a separate quote sheet that isn't
 * part of this app's navigation graph, so the existing inline stepper
 * (docs/design/_design_source.jsx lines 436-454 behaviour) stays as the
 * single place a quote/offer gets composed.
 */



export function TaskDetailScreen() {
  const { params } = useNav();
  if (params.loadFailed === true) return <TaskLoadFailed />;
  if (params.unavailable === true) return <TaskUnavailable />;
  if (!isFeedRow(params.row)) return <TaskById />;
  // Keyed by the task, so opening another listing in the same place on the web never keeps the last one's worker,
  // price or distance on screen.
  return <TaskDetailBody key={params.row.id ?? ''} />;
}

function TaskDetailBody() {
  const s1 = useTaskDetailState();
  const { t, back, worker, split, contentWidth, detail, realId, gone, verdict, live, huntTask, body, mediaPath, mediaKind, mediaSeconds, view, isService, noDate, priceLabel, noPrice, priceText, other, recordLabel, recordValue, distanceValue } = s1;
  const s2 = useTaskDetailLayout(s1);
  const { actions, deskHeader, desk, tabbed, tab, setTab, board, offersTotal, scrollRef, focusUntil, onOfferLayout, titleInHeader, headerRow, posterCard, nowHead, titleBlock, secondStat, priceRow, optionsRow, detailRowsBlock, sameCardBlock, questionsBlock, offersBoard, inviteCard } = s2;
  const s3 = buildTaskOfferPanel(s2);
  const { offerPanel } = s3;
  const s4 = buildTaskSheets(s3);
  const { sheets, deskLeft, deskRight } = s4;
  // A shared link or a listing that was removed: say so and give a way back, never the row's last words.
  if (gone) return <TaskUnavailable />;

  if (split) {
    // No countdown for an open task with no date (plan 1.19 K) or whose date passed (J): COMPLETE BY below says so.
    const timeLeftText = noDate ? null : timeLeft(live?.dueAt);
    const remote = live ? live.lat === null : false;
    const posted = timeAgo(live?.createdAt);
    const chip = (key: string, icon: 'globe' | 'clock', label: string, tone: 'accent' | 'gold' | 'plain') => (
      <View
        key={key}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingVertical: 5,
          paddingHorizontal: 11,
          borderRadius: 999,
          backgroundColor: tone === 'accent' ? t.colors.accentSoft : tone === 'gold' ? t.colors.goldSoft : t.colors.surface2,
        }}
      >
        <Icon name={icon} size={13} color={tone === 'accent' ? t.colors.accentDeep : tone === 'gold' ? t.colors.goldInk : t.colors.text} strokeWidth={1.9} />
        <RNText style={tx('700', 12.5, tone === 'accent' ? t.colors.accentDeep : tone === 'gold' ? t.colors.goldInk : t.colors.text)}>{label}</RNText>
      </View>
    );
    const stats: { label: string; value: string; money?: boolean }[] = [
      { label: priceLabel, value: priceText, money: !noPrice && !isService },
      ...(secondStat ? [{ label: secondStat.label, value: secondStat.value }] : []),
      ...(isService ? [] : distanceValue ? [{ label: 'DISTANCE', value: distanceValue }] : []),
      ...(live && view.asRequest && !huntTask ? [{ label: 'HIRING', value: live.auto ? 'Auto-hire' : 'Open to offers' }] : []),
    ];
    // Two panes on a wide desktop (D31 board WebTaskPage): the task on the left, the offer and the poster on the
    // right, so the offer is in view without scrolling.
    return (
      <Screen padded={false}>
        {deskHeader}
        {/* The cards line up with the page header, 20 px in from the column edge. */}
        <View style={{ flex: 1, paddingHorizontal: 20 }}>
        <TwoPane
          fixed="right"
          width={Math.round(Math.min(440, Math.max(340, contentWidth('feed') * 0.27)))}
          left={
            <FadeIn>
              {sameCardBlock ? <View testID="task-card">{sameCardBlock}</View> : (
              <View style={[cardSurface(t), { padding: 24 }]}>
                <RNText style={tx('800', 11.5, tagInk(t, detail.tag), { letterSpacing: 1.2 })}>{detail.category ? detail.category.toUpperCase() : detail.tag}</RNText>
                {live?.only ? <OnlyOnTaskDropPill style={{ marginTop: 8 }} /> : null}
                <RNText accessibilityRole="header" style={tx('800', 30, t.colors.ink, { letterSpacing: -0.8, marginTop: 6, lineHeight: 36 })}>{detail.title}</RNText>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
                  {/* A request's DISTANCE below already says remote. */}
                  {remote && isService ? chip('remote', 'globe', 'Remote / online', 'accent') : null}
                  {timeLeftText && !huntTask ? chip('left', 'clock', timeLeftText === 'overdue' ? 'Overdue' : timeLeftText, timeLeftText === 'overdue' ? 'plain' : 'gold') : null}
                  {posted ? chip('posted', 'clock', `Posted ${posted}`, 'plain') : null}
                </View>
                <View style={{ flexDirection: 'row', marginTop: 20, borderWidth: 1, borderColor: t.colors.line, borderRadius: 12, overflow: 'hidden' }}>
                  {stats.map((x, i) => (
                    <View key={x.label} style={{ flex: 1, minWidth: 0, paddingVertical: 14, paddingHorizontal: 16, borderLeftWidth: i > 0 ? 1 : 0, borderLeftColor: t.colors.line }}>
                      <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1 })} numberOfLines={1}>{x.label}</RNText>
                      <RNText
                        style={x.money ? tx('800', 22, t.colors.accentDeep, { marginTop: 4, fontVariant: ['tabular-nums'], letterSpacing: -0.4 }) : tx('700', 16, t.colors.ink, { marginTop: 6 })}
                        numberOfLines={2}
                      >
                        {x.value}
                      </RNText>
                    </View>
                  ))}
                </View>
                {optionsRow}
                {body ? (
                  <View style={{ marginTop: 22 }}>
                    <RNText style={tx('800', 15, t.colors.ink, { marginBottom: 8 })}>{isService ? 'About this service' : 'What they need'}</RNText>
                    <TaskDescription text={body} title={detail.title} />
                  </View>
                ) : null}
                {mediaPath ? <TaskMediaHero path={mediaPath} kind={mediaKind} seconds={mediaSeconds} /> : null}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 18 }}>
                  <Icon name="shield" size={14} color={t.colors.accentDeep} />
                  <RNText style={tx('400', 12.5, t.colors.muted)}>Phone numbers stay hidden until the work starts.</RNText>
                </View>
              </View>
              )}
              {worker && !isService && realId && !verdict ? <TaskQuestions taskId={realId} role="ask" posterName={other?.name} style={{ marginTop: 16 }} /> : null}
              {offersBoard}
            </FadeIn>
          }
          right={
            <FadeIn>
              {inviteCard}
              {offerPanel}
              <View style={[cardSurface(t), { padding: 16 }]}>
                <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2 })}>{isService ? 'OFFERED BY' : 'POSTED BY'}</RNText>
                {posterCard}
                {recordValue ? (
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: t.colors.line }}>
                    <RNText style={tx('400', 13.5, t.colors.muted)}>{recordLabel}</RNText>
                    <RNText style={tx('700', 13.5, t.colors.ink, { flexShrink: 1, textAlign: 'right' })}>{recordValue}</RNText>
                  </View>
                ) : null}
              </View>
            </FadeIn>
          }
          single={null}
        />
        </View>
        {sheets}
      </Screen>
    );
  }

  if (desk) {
    // Desktop too narrow for two panes: one column of the same cards.
    return (
      <Screen scroll padded={false}>
        <FadeIn style={{ paddingHorizontal: 20, gap: 16 }}>
          {deskLeft(12)}
          {deskRight(0)}
        </FadeIn>
        {sheets}
        {deskHeader}
      </Screen>
    );
  }

  // Phone (task 1.32 A, owner 5 Dec 2026: "the task card and what was written should come in one place"): the
  // customer on a card, then ONE card with the whole task, then what the worker can do with it.
  const phoneCard = { ...cardSurface(t, 18), padding: 16 } as const;
  const overview = (
    <FadeIn style={{ gap: 16 }}>
      {tabbed ? null : headerRow}
      <View style={{ ...phoneCard, paddingVertical: 14 }}>{posterCard}</View>
      {nowHead}
      {sameCardBlock ? (
        <View testID="task-card">{sameCardBlock}</View>
      ) : (
        <View testID="task-card" style={phoneCard}>
          {titleBlock}
          {priceRow}
          {optionsRow}
          {detailRowsBlock}
        </View>
      )}
      {offerPanel ? <View onLayout={(e) => onOfferLayout(e.nativeEvent.layout.y)}>{offerPanel}</View> : null}
      {inviteCard}
      {questionsBlock}
      {tabbed ? (
        <Pressable
          onPress={() => {
            setTab(1);
            scrollRef.current?.scrollTo({ y: 0, animated: false });
          }}
          accessibilityRole="button"
          accessibilityLabel="See all offers"
          style={({ pressed }) => ({
            ...phoneCard,
            paddingVertical: 14,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            opacity: pressed ? 0.85 : 1,
          })}
        >
          {/* The count is on the Offers tab above: said once a screen. */}
          <RNText style={tx('700', 14.5, t.colors.accentDeep)}>See all offers</RNText>
          <Icon name="chevronRight" size={16} color={t.colors.accentDeep} />
        </Pressable>
      ) : null}
    </FadeIn>
  );
  const scroller = (content: ReactNode) => (
    <ScrollView
      ref={scrollRef}
      style={{ flex: 1 }}
      contentContainerStyle={{ paddingHorizontal: 20, paddingTop: tabbed ? 12 : 8, paddingBottom: t.spacing.xxl }}
      showsVerticalScrollIndicator={false}
      onScrollBeginDrag={() => {
        focusUntil.current = 0;
      }}
    >
      {content}
    </ScrollView>
  );

  if (!tabbed) {
    // A closed task, a service, a City Hunt, a guest, Hire mode or your own task: the same cards in one column.
    return (
      <Screen padded={false}>
        {scroller(overview)}
        {sheets}
      </Screen>
    );
  }

  // A worker on someone's open request: the customer's page layout (TaskManageScreen), header, status, then two tabs.
  return (
    <Screen padded={false}>
      <TopBar title={titleInHeader ? detail.title : 'Task'} onBack={back} right={actions} />
      {live ? (
        <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 20, marginTop: Platform.OS === 'web' ? -4 : 8 }}>
          <Badge label="Open" tone="accent" />
          {live.auto ? <Badge label="Auto-hire" tone="neutral" /> : null}
        </View>
      ) : null}
      <View style={{ marginTop: 10 }}>
        <UnderlineTabs tabs={['Overview', offersTotal > 0 ? `Offers (${offersTotal})` : 'Offers']} active={tab} onPick={setTab} />
      </View>
      <SwipeTabs index={tab} count={2} onChange={setTab}>
        {scroller(
          tab === 0 ? (
            overview
          ) : (
            <FadeIn>
              {board === null ? (
                <RNText style={tx('600', 13.5, t.colors.muted)}>Couldn’t load the offers. Open the task again to try once more.</RNText>
              ) : (
                <TaskOffersCard board={board} bare />
              )}
            </FadeIn>
          ),
        )}
      </SwipeTabs>
      {sheets}
    </Screen>
  );
}
