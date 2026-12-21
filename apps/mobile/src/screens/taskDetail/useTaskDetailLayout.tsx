import { useRef, useState } from 'react';
import { NowBadge } from '../../components/NowParts';
import { Badge, BackButton, IconButton, systemHeader, timeAgo, timeLeft } from '../../components/kit';
import { TaskQuestions } from '../../components/TaskQuestions';
import { Icon } from '../../components/Icon';
import { View, Text as RNText, Pressable, type ScrollViewInstance } from 'react-native';
import { formatINR, cardSurface } from '../../components/ui';
import { withdrawOffer } from '../../data/api';
import { taskUrl } from '../../lib/links';
import { tx } from '../../components/primitives';
import { TaskDescription, parseDescription } from '../../components/TaskDescription';
import { TaskCard, milestonesOf } from '../../components/TaskCard';
import { categoryLabel } from '../../components/WorkCard';
import { formatDeadline } from '../../components/DateTimeSheet';
import { taskCardLocation, taskCardRows } from '../../lib/taskCardRows';
import { TaskMediaHero } from '../../components/TaskMediaHero';
import { WorkerInviteCard } from '../../components/WorkerInviteCard';
import { roughPlace } from '../../lib/place';
import { PresenceLabel } from '../../components/PresenceDot';
import { PersonFace } from '../../components/JobPageParts';
import { TaskOffersBoard, useTaskOffers } from '../../components/TaskOffersBoard';
import { useDesktopHeaderPortal } from '../../components/pageHeader';
import { deliveryIn } from '../../lib/serviceFacts';
import { OnlyOnTaskDropPill } from '../../components/OnlyOnTaskDropPill';
import { tagInk } from './types';
import { useTaskDetailState } from './useTaskDetailState';

export function useTaskDetailLayout(s: ReturnType<typeof useTaskDetailState>) {
  const { t, params, back, flash, userId, guest, worker, split, detail, realId, share, setShowPerson, setReporting, otherId, verdict, setVerdict, setMyOffer, setWithdrawAsk, setInviteLive, withdrawing, setWithdrawing, live, huntTask, fullTask, fullAddress, body, isNow, mediaPath, mediaKind, mediaSeconds, isService, noDate, shownBy, priceLabel, priceText, other, posterRecord, distanceValue, displayName, ratingText, displayMeta, detailRows, sameCard, offersKey, setOffersKey, ownTask, getHelp } = s;
  // Report and share: in the system header on phones, in the page's top row on the web.
  const actions = (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      {ownTask ? <IconButton icon="help" label="Get help with this task" onPress={getHelp} /> : null}
      {realId && otherId !== userId ? <IconButton icon="flag" label="Report this task" onPress={() => setReporting(true)} /> : null}
      <IconButton
        icon="share"
        label="Share this task"
        onPress={() =>
          share.start(
            realId && taskUrl(realId)
              ? {
                  title: detail.title,
                  message: `${detail.title} · ${priceText} on TaskDrop`,
                  url: taskUrl(realId)!,
                }
              : null,
          )
        }
      />
    </View>
  );

  // Desktop (two panes, D31 board WebTaskPage): "< Find work / category" in the page header, with Share and
  // Report as outlined buttons on its right.
  const outlined = (icon: 'share' | 'flag' | 'help', label: string, onPress: () => void) => (
    <Pressable
      key={label}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
        height: 40,
        paddingHorizontal: 14,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: hovered ? t.colors.accentBorder : t.colors.line,
        backgroundColor: t.colors.surface,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
      })}
    >
      <Icon name={icon} size={15} color={t.colors.ink} strokeWidth={1.9} />
      <RNText style={tx('700', 13.5, t.colors.ink)}>{icon === 'share' ? 'Share' : icon === 'help' ? 'Get help' : 'Report'}</RNText>
    </Pressable>
  );
  // Desktop web too narrow for two panes (docs/design/desktop-web/PLAN.md, package 8): the task's title, the back
  // link, Report and Share go into the page header, and the content sits on cards. `undefined` off a desktop
  // (phone, tablet, apps): then nothing below changes.
  const deskHeader = useDesktopHeaderPortal(
    split
      ? {
          crumbs: [
            { label: worker ? 'Find work' : 'Back', onPress: back },
            { label: detail.category ?? (detail.tag === 'SERVICES' ? 'Services' : detail.tag === 'PRODUCTS' ? 'Products' : 'Local help') },
          ],
          right: (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {outlined('share', 'Share this task', () =>
                share.start(
                  realId && taskUrl(realId)
                    ? { title: detail.title, message: `${detail.title} · ${priceText} on TaskDrop`, url: taskUrl(realId)! }
                    : null,
                ),
              )}
              {ownTask ? outlined('help', 'Get help with this task', getHelp) : null}
              {realId && otherId !== userId ? outlined('flag', 'Report this task', () => setReporting(true)) : null}
            </View>
          ),
        }
      : { title: detail.title, onBack: back, right: actions },
  );
  const desk = deskHeader !== undefined;
  // Phones (and the website under desktop width): one column of cards (task 1.32 A).
  const phone = !desk;
  // What other workers are offering is open to a signed-in worker on someone's open request (V08b, migration 324).
  const boardOn =
    worker && !guest && !!userId && !!realId && !isService && !huntTask && live?.kind === 'request' && live.open && otherId !== userId;
  // Owner, 5 Dec 2026 (task 1.32 A): on a phone a worker's open request reads like the customer's own task page, with
  // an Overview tab (the task card, then the offer box) and an Offers tab. Until the task is read, a request opened
  // in Earn mode is drawn that way already, so the page does not jump when it arrives.
  const tabbed = phone && worker && !guest && !!userId && !!realId && (live ? boardOn : !isService && otherId !== userId);
  const [tab, setTab] = useState(0);
  const board = useTaskOffers(tabbed ? realId : null, offersKey);
  const offersTotal = board?.total ?? 0;
  // Apply and Edit offer open the page on the offer box (task 1.32 A): the scroll follows it while the page settles
  // (the task and the customer arrive), and stops once the person scrolls.
  const scrollRef = useRef<ScrollViewInstance>(null);
  const focusUntil = useRef(params.focus === 'offer' ? Date.now() + 2500 : 0);
  const onOfferLayout = (y: number) => {
    if (Date.now() > focusUntil.current) return;
    scrollRef.current?.scrollTo({ y: Math.max(0, y - 8), animated: false });
  };
  // The one-line header holds the title when it fits; a longer one stays in full on the task card as well.
  const titleInHeader = tabbed && detail.title.length <= 28;
  // The header holds one line: a title too long for it stays in full in the first card as well.
  // Two panes on a computer: the page header holds only the back link and buttons, so the title always sits in the page.
  const titleInPage = phone ? !titleInHeader : split || detail.title.length > 56;
  const deskCard = { ...cardSurface(t, 18), padding: 22 } as const;

  const headerRow = (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <BackButton onBack={back} right={actions} />
          {/* Two panes: report and share sit with the offer, on the right. */}
          {systemHeader || split ? null : actions}
        </View>
  );

  const posterCard = (
        <Pressable
          onPress={() => setShowPerson(true)}
          accessibilityRole="button"
          accessibilityLabel={`About ${displayName}`}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 13,
            // On a phone it sits on a card of its own too (task 1.32 A), like the desktop's one column.
            marginTop: split ? 12 : 0,
          }}
        >
          {/* The customer's face is jade and a worker's royal blue, whatever mode you are in (V08a, "two palettes"). */}
          <PersonFace
            role={isService ? 'worker' : 'poster'}
            look="solid"
            name={displayName}
            lastSeen={other ? other.lastSeen : undefined}
            ring={t.colors.surface}
          />
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <RNText style={tx('700', 15, t.colors.ink)}>{displayName}</RNText>
              {ratingText ? (
                <RNText style={tx('400', 12, t.colors.muted)}>{ratingText}</RNText>
              ) : null}
            </View>
            <RNText style={tx('400', 12, t.colors.muted, { marginTop: 3 })}>{displayMeta}</RNText>
            {/* "Tasks posted" lives here, once, when the task card itself no longer carries it (the two panes show it below). */}
            {sameCard && !split && posterRecord ? <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })}>{posterRecord}</RNText> : null}
            {other ? (
              <View style={{ marginTop: 5 }}>
                <PresenceLabel lastSeen={other.lastSeen} />
              </View>
            ) : null}
          </View>
          <Icon name="chevronRight" size={16} color={t.colors.muted} />
        </Pressable>
  );

  // An emergency task's top block (docs/design/now-button/NowCard.dc.html): the red card with the EMERGENCY badge, the title,
  // the price big, the poster's note, and the place and distance. Everything below it is the normal page.
  const nowHead = isNow ? (
    <View
      testID="now-task-card"
      style={{
        backgroundColor: t.colors.nowFill,
        borderRadius: 26,
        padding: 20,
        gap: 14,
        shadowColor: t.colors.nowFill,
        shadowOpacity: 0.3,
        shadowRadius: 26,
        shadowOffset: { width: 0, height: 12 },
        elevation: 6,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <NowBadge size="md" />
        {live?.createdAt ? <RNText style={tx('700', 13, t.colors.onNowSoft)}>Posted {timeAgo(live.createdAt)}</RNText> : null}
      </View>
      <View style={{ gap: 6 }}>
        {titleInHeader ? null : (
          <RNText accessibilityRole="header" style={tx('800', 30, t.colors.onNow, { letterSpacing: -0.8, lineHeight: 36 })}>{detail.title}</RNText>
        )}
        <RNText style={tx('800', 56, t.colors.onNow, { letterSpacing: -2.2, lineHeight: 60, fontVariant: ['tabular-nums'] })}>{formatINR(detail.amountMinor)}</RNText>
        {live?.unit ? <RNText style={tx('700', 14, t.colors.onNowSoft, { fontVariant: ['tabular-nums'] })}>{live.unit}</RNText> : null}
      </View>
      {body ? <RNText style={tx('600', 15, t.colors.onNow, { lineHeight: 22 })}>{body}</RNText> : null}
      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Icon name="pin" size={20} color={t.colors.onNow} />
          <RNText style={tx('700', 15, t.colors.onNow, { flex: 1 })}>
            {[live?.place, distanceValue].filter(Boolean).join(' · ')}
          </RNText>
        </View>
        {shownBy ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Icon name="clock" size={20} color={t.colors.onNow} />
            <RNText style={tx('700', 15, t.colors.onNow, { flex: 1 })}>{noDate ? shownBy : `Needed by ${shownBy}`}</RNText>
          </View>
        ) : null}
      </View>
    </View>
  ) : null;

  const titleBlock = (
        <>
        {/* A phone draws the red card above the task card, not inside it. */}
        {phone ? null : nowHead}
        {isNow ? null : (
        <RNText style={tx('700', 10, tagInk(t, detail.tag), { letterSpacing: 1.6 })}>
          {detail.category ? detail.category.toUpperCase() : detail.tag}
        </RNText>
        )}
        {live?.only && !isNow ? <OnlyOnTaskDropPill style={{ marginTop: 8 }} /> : null}
        {titleInPage && !isNow ? (
          <RNText accessibilityRole="header" style={tx('800', 25, t.colors.ink, { letterSpacing: -0.7, marginTop: 8, lineHeight: 30 })}>{detail.title}</RNText>
        ) : null}
        {body && !isNow ? (
          <View style={{ marginTop: titleInPage ? 14 : 10 }}>
            <TaskDescription text={body} title={detail.title} />
          </View>
        ) : null}

        {/* One attachment, shown properly. This used to be two grey squares
            with a glyph in them — a picture of a photo, not the photo. */}
        {mediaPath && <TaskMediaHero path={mediaPath} kind={mediaKind} seconds={mediaSeconds} />}
        </>
  );

  // The price's neighbour: a request's deadline, a service's delivery time. A service never shows "Complete by".
  const delivers = deliveryIn(live?.minutes ?? detail.minutes ?? null);
  const secondStat = isService ? (delivers ? { label: 'DELIVERS IN', value: delivers } : null) : shownBy ? { label: 'COMPLETE BY', value: shownBy } : null;

  // An emergency task's red card already has the price and "Needed by", so the row is left out there.
  const priceRow = isNow ? null : (
        <View
          style={{
            flexDirection: 'row',
            marginTop: split || desk ? 0 : 18,
            borderTopWidth: desk ? 0 : 1,
            borderTopColor: t.colors.line,
            borderBottomWidth: desk ? 0 : 1,
            borderBottomColor: t.colors.line,
          }}
        >
          <View style={{ flex: 1, paddingVertical: 14 }}>
            <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2 })}>{priceLabel}</RNText>
            <RNText style={tx('800', 22, t.colors.accentDeep, { marginTop: 4, fontVariant: ['tabular-nums'], letterSpacing: -0.4 })}>{priceText}</RNText>
            {live?.unit ? <RNText style={tx('600', 12, t.colors.muted, { marginTop: 2, fontVariant: ['tabular-nums'] })}>{live.unit}</RNText> : null}
          </View>
          {/* Only shown when there is a real deadline. A worker's service listing
              has none — the poster sets it when engaging — so the column is
              omitted rather than showing a placeholder. */}
          {secondStat ? (
            <View style={{ flex: 1, paddingVertical: 14 }}>
              <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2 })}>{secondStat.label}</RNText>
              <RNText style={tx('700', 20, t.colors.ink, { marginTop: 4, letterSpacing: -0.3 })}>{secondStat.value}</RNText>
            </View>
          ) : null}
        </View>
  );

  const optionsRow = detail.options?.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
            {detail.options.map((o) => (
              <Badge key={o} label={o} tone={o === 'Flash Drop' ? 'signal' : 'accent'} />
            ))}
          </View>
        ) : null;

  const detailRowsBlock = (
        <>
        {detailRows.map((r) => (
          <View
            key={r.label}
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              paddingVertical: 14,
              borderBottomWidth: 1,
              borderBottomColor: t.colors.line,
            }}
          >
            <RNText style={tx('400', 14, t.colors.muted)}>{r.label}</RNText>
            <RNText style={tx('700', 14, t.colors.ink)}>{r.value}</RNText>
          </View>
        ))}

        <RNText style={tx('400', 12, t.colors.muted, { lineHeight: 18, marginTop: 13 })}>
          Phone numbers stay hidden until the work starts.
        </RNText>
        </>
  );

  const sameCardBlock = (() => {
    if (!sameCard) return null;
    const closes = live
      ? live.dueAt && !noDate
        ? formatDeadline(new Date(live.dueAt)) + (timeLeft(live.dueAt) ? ` · ${timeLeft(live.dueAt)}` : '')
        : 'No fixed date · open task'
      : detail.by || null;
    const lat = live ? live.lat : detail.lat;
    const location =
      live || lat !== undefined
        ? taskCardLocation('worker', { address: fullAddress, locLabel: fullTask?.loc_label ?? null, hasPin: lat !== null && lat !== undefined, rough: roughPlace })
        : null;
    const steps = milestonesOf(fullTask?.milestones);
    const rows = taskCardRows({
      viewer: 'worker',
      descFacts: parseDescription(body).facts,
      budget: formatINR(detail.amountMinor) + (live?.unit ? ` · ${live.unit}` : ''),
      closes,
      category: fullTask ? categoryLabel(fullTask) : (detail.category ?? detail.tag),
      difficulty: fullTask?.difficulty ?? null,
      location,
      distance: distanceValue && distanceValue !== 'Remote / online' ? distanceValue : null,
      skills: fullTask?.skills ?? [],
    });
    const lead =
      (titleInPage && !isNow) || live?.only || optionsRow ? (
        <View style={{ marginBottom: 12 }}>
          {live?.only ? <OnlyOnTaskDropPill style={{ marginBottom: 8 }} /> : null}
          {titleInPage ? <RNText accessibilityRole="header" style={tx('800', 20, t.colors.ink, { letterSpacing: -0.5, lineHeight: 26 })}>{detail.title}</RNText> : null}
          {optionsRow}
        </View>
      ) : null;
    return (
      <>
        <TaskCard
          viewer="worker"
          title={detail.title}
          description={body}
          rows={rows}
          media={mediaPath ? { path: mediaPath, kind: mediaKind === 'video' ? 'video' : 'image', seconds: mediaSeconds } : null}
          steps={steps}
          base={fullTask?.benchmark_minor ?? detail.amountMinor}
          topGap={0}
          lead={lead}
        />
        <RNText style={tx('400', 12, t.colors.muted, { lineHeight: 18, marginTop: 10 })}>Phone numbers stay hidden until the work starts.</RNText>
      </>
    );
  })();

  const questionsBlock =
    worker && !isService && realId && !verdict ? (
      <TaskQuestions taskId={realId} role="ask" posterName={other?.name} style={{ marginTop: 0 }} />
    ) : null;

  // What other workers are offering on this open request, before and after sending your own (V08b). Workers
  // only, signed in, never on a service, a City Hunt or your own task; the server decides the rest (migration 324).
  // On a phone the list is the Offers tab (task 1.32 A), drawn from the page's own read below.
  const offersBoard =
    boardOn && realId && !phone ? (
      <TaskOffersBoard taskId={realId} refreshKey={offersKey} style={split ? { marginTop: 16 } : undefined} />
    ) : null;

  // Two panes: the offer card sits at the top of the right column, with the poster card under it. A column of cards
  // (desktop, phone) spaces them itself.
  const offerGap = split ? { marginTop: 0, marginBottom: 12 } : { marginTop: 0, marginBottom: 0 };
  // Plan B invite (task 292): a helper invited with several others sees it here; it draws nothing when there is none.
  const inviteCard =
    worker && realId && userId ? (
      <WorkerInviteCard taskId={realId} title={detail.title} style={offerGap} onLive={setInviteLive} />
    ) : null;
  // Take the offer back: the row is deleted on the server, so the page goes back to the price box.
  const doWithdraw = async () => {
    if (!realId || withdrawing) return;
    setWithdrawing(true);
    try {
      await withdrawOffer(realId);
      setWithdrawAsk(false);
      setMyOffer(null);
      setVerdict(null);
      setOffersKey((k) => k + 1);
      flash('Offer withdrawn');
    } catch (e) {
      setWithdrawAsk(false);
      flash(e instanceof Error && e.message ? e.message : 'Could not withdraw the offer');
    } finally {
      setWithdrawing(false);
    }
  };

  return { ...s, actions, outlined, deskHeader, desk, phone, boardOn, tabbed, tab, setTab, board, offersTotal, scrollRef, focusUntil, onOfferLayout, titleInHeader, titleInPage, deskCard, headerRow, posterCard, nowHead, titleBlock, delivers, secondStat, priceRow, optionsRow, detailRowsBlock, sameCardBlock, questionsBlock, offersBoard, offerGap, inviteCard, doWithdraw };
}
