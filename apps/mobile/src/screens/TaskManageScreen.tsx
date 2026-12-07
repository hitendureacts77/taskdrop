import { useCallback, useEffect, useRef, useState } from 'react';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { HoldLine } from '../components/HoldLine';
import { TaskPromotionResults } from '../components/PromotionResultsCard';
import { View, Text as RNText, ScrollView, Pressable, Platform, RefreshControl, type ScrollViewInstance, type ViewInstance } from 'react-native';
import { Screen, formatINR, cardSurface } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import {
  Badge,
  BottomSheet,
  ConfirmDialog,
  EmptyState,
  IconButton,
  LoadFailed,
  SwipeTabs,
  MenuRow,
  PrimaryButton,
  Shimmer,
  TopBar,
  UnderlineTabs,
  rupees,
  timeAgo,
  timeLeft,
} from '../components/kit';
import { categoryLabel } from '../components/WorkCard';
import { FadeIn, tx } from '../components/primitives';
import { parseDescription } from '../components/TaskDescription';
import { StepsCard, TaskCard, milestonesOf } from '../components/TaskCard';
import { taskCardLocation, taskCardRows } from '../lib/taskCardRows';
import { ReportSheet } from '../components/ReportSheet';
import { AvatarPresence, PresenceLabel } from '../components/PresenceDot';
import { useTheme } from '../providers/ThemeProvider';
import { useFocusTick, useNav } from '../providers/NavProvider';
import { MAX_INVITES, inviteButtonLabel, inviteIsLive, roundHeadline, roundIsOpen, togglePick } from '../lib/inviteText';
import { useAuth } from '../providers/AuthProvider';
import { noteOffersSeen } from '../lib/seenOffersStore';
import { workersNear } from '../data/extras';
import { roughPlace } from '../lib/place';
import { taskShareItem } from '../lib/links';
import { ShareSheet, useShare } from '../components/ShareSheet';
import { SendToRegularsButton } from '../components/SendToRegularsButton';
import { countToldHelpers, toldLine, TOLD_LIMIT, TOLD_RADIUS_KM, type ToldHelpers } from '../lib/toldHelpers';
import { useApp } from '../providers/AppStateProvider';
import {
  cancelTask,
  getTaskDetail,
  isOfferChanged,
  offerChangedMessage,
  listBidsForTask,
  lockBid,
  getTaskInvites,
  inviteHelpers,
  type TaskInvites,
  myTaskPeople,
  refundEscrow,
  WalletShortError,
  type Bid,
  type Profile,
  setTaskDue,
  type TaskDetail,
} from '../data/api';
import { openRow, posterRow } from '../lib/taskRows';
import { statusBadge } from './MyTasksScreen';
import { useLayout } from '../lib/layout';
import { DateTimeSheet, formatDeadline } from '../components/DateTimeSheet';
import { ReportProblemSheet } from '../components/ReportProblemSheet';
import { canGiveMoreTime, canReportTask, moreTimeStart } from '../lib/taskRights';
import { messageWithoutTiming, offerTimingLine } from '../lib/offerTiming';
import { dueFor } from '../lib/taskBrief';
import { openDatePassed, ratedLabel } from '../lib/myTasksBoard';
import { liveRound, settledMoney } from '../lib/taskMoney';
import { useFees } from '../lib/useFees';
import { claimCheckoutWindow, dropCheckoutWindow, handOffCheckoutWindow, newAutoPayToken } from '../lib/checkoutWindow';
import { offerChosenToast } from '../lib/payStep';
import { saveTemplate } from '../lib/postTemplatesStore';
import { reportError } from '../lib/errors';
import { countOf } from '../lib/plural';
import { FEES, posterEscrowCharge } from '@taskdrop/rules';
import { cancelFineNow, closeTaskText, hireFineNote } from '../lib/closeTaskText';
import { useRunningPromotions } from '../lib/useRunningPromotions';
import { KeepTaskSheet } from '../components/KeepTaskSheet';
import { TopUpSheet } from '../components/TopUpSheet';
import { AddFundsSheet } from '../components/AddFundsSheet';
import { useMoneyMode } from '../lib/useMoneyMode';
import { hireRefusal } from '../lib/moneyText';
import { TaskOptionsPanel } from '../components/TaskOptionsPanel';
import { PromoteMyTaskCard } from '../components/PromoteMyTaskCard';
import { TaskQuestions } from '../components/TaskQuestions';
import { HuntPosterPanel } from '../components/Hunt';
import { huntPhase, isHunt } from '../lib/hunt';
import { paymentLine, showAssignmentChip } from '../lib/taskStatusText';
import { HireConfirm } from '../components/HireMoneyFlow';
import { declineOfferWords, moreTimeNote, OPEN_DATE_NOTE } from '../lib/consequences';
import { ReportCard, WorkTracker, type ReportInfo } from '../components/TaskProgressCards';
import { orderTimeline, showsWorkTracker, workDeadline, type TimelineStage } from '../lib/taskProgress';
import { listDisputeReasons } from '../data/extras';
import { declineOffer, listProofs, type Proof } from '../data/api';
import { createDeclineQueue, type DeclineQueue } from '../lib/declineQueue';

type QuoteFilter = 'newest' | 'cheapest' | 'budget' | 'rated' | 'fastest';
const QUOTE_FILTERS: { key: QuoteFilter; label: string }[] = [
  { key: 'newest', label: 'Newest' },
  { key: 'cheapest', label: 'Lowest price' },
  { key: 'budget', label: 'Within budget' },
  { key: 'rated', label: 'Top rated' },
  { key: 'fastest', label: 'Fastest' },
];

type Event = { at: string; title: string; body?: string; icon: IconName; stage: TimelineStage };

/** Statuses that may carry a report: open now, or decided (the task then ends COMPLETED or CANCELLED). */
const REPORT_STATUSES = ['DISPUTED', 'COMPLETED', 'AUTO_COMPLETED', 'CANCELLED'];

/**
 * One of my tasks, as its poster manages it: the overview (description,
 * milestones, what has happened, the details) and the work (quotes while it is
 * open, the worker once someone is on it). Every action routes into the
 * existing flows -- compare, escrow, active, confirm, review -- so the money
 * rules stay in the one place they already live.
 */
export function TaskManageScreen() {
  const fees = useFees();
  const { planB } = useMoneyMode();
  const t = useTheme();
  const { twoPane, desktop } = useLayout();
  const { params, back, go } = useNav();
  const { flash, celebrate, setOpenTask } = useApp();
  const taskId = typeof params.taskId === 'string' ? params.taskId : null;
  // Opened straight after posting (AiPostScreen): the card leads with "Share your task" (task 128).
  const justPosted = params.posted === true || params.posted === '1';
  const { userId } = useAuth();
  const [detail, setDetail] = useState<TaskDetail | null | undefined>(undefined);
  // My own rating of this task once it is finished (one review per task, migration 284); null = not given yet.
  const [myRating, setMyRating] = useState<number | null>(null);
  // Read again when the page comes back into view, so "Rate the worker" turns into "You rated" after a review.
  const focusTick = useFocusTick();
  useDocumentTitle(detail?.task.title);
  const [bids, setBids] = useState<(Bid & { profiles: Profile | null })[]>([]);
  // Decline with an Undo (migration 328): rows folded to one grey line for 5 s, then the decline is sent.
  const [folded, setFolded] = useState<string[]>([]);
  const declineQ = useRef<DeclineQueue | null>(null);
  const [declineAsk, setDeclineAsk] = useState<{ id: string; name: string } | null>(null);
  if (!declineQ.current) {
    declineQ.current = createDeclineQueue({
      onChange: setFolded,
      send: (id) => {
        declineOffer(id)
          .then(() => setBids((b) => b.filter((x) => x.id !== id)))
          .catch((e) => flash(e instanceof Error && e.message ? e.message : 'Could not decline that offer'));
      },
    });
  }
  // Leaving the page inside the 5 s sends the decline then.
  useEffect(() => () => declineQ.current?.flush(), []);
  // 'offers' in the address (My tasks, the new-offer alert) opens the Worker offers tab straight away.
  const [tab, setTab] = useState(params.tab === 'offers' ? 1 : 0);
  const share = useShare(flash);
  // Who can see this new task: a real count of helpers nearby who do its kind of work; null until known.
  const [told, setTold] = useState<ToldHelpers | null>(null);
  const [menu, setMenu] = useState(false);
  const [closing, setClosing] = useState(false);
  const [keepIt, setKeepIt] = useState(false);
  const [topUp, setTopUp] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  // Owner, 3 Dec: closing a post with a paid promotion running says its money is not refunded.
  const promoted = useRunningPromotions(confirmClose ? taskId : null);
  // 'focus: promote' (from Promotions, "Promote an existing task"): scroll to the Promote my task card and flash it.
  const scrollRef = useRef<ScrollViewInstance>(null);
  const promoteRef = useRef<ViewInstance>(null);
  const [promoteFlash, setPromoteFlash] = useState(false);
  const wantsPromote = params.focus === 'promote';
  const ready = detail !== undefined && detail !== null;
  useEffect(() => {
    if (!wantsPromote || !ready) return;
    // Twice: the page below the card (questions, offers) is still loading at first and moves the card down.
    const goTo = () => {
      const card = promoteRef.current;
      const inner = (scrollRef.current as unknown as { getInnerViewRef?: () => ViewInstance | null } | null)?.getInnerViewRef?.();
      if (!card || !inner) return;
      card.measureLayout(
        inner as never,
        (_x: number, y: number) => scrollRef.current?.scrollTo({ y: Math.max(0, y - 80), animated: true }),
        () => undefined,
      );
    };
    const first = setTimeout(() => {
      goTo();
      setPromoteFlash(true);
    }, 450);
    const second = setTimeout(goTo, 1500);
    const off = setTimeout(() => setPromoteFlash(false), 3500);
    return () => {
      clearTimeout(first);
      clearTimeout(second);
      clearTimeout(off);
    };
  }, [wantsPromote, ready]);
  // The date picker for an open post (plan 1.19 J): a new date, or no fixed date.
  const [dateOpen, setDateOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // The first load failed (not the same as a task that does not exist).
  const [loadFailed, setLoadFailed] = useState(false);
  const [quoteFilter, setQuoteFilter] = useState<QuoteFilter>('newest');
  const [selecting, setSelecting] = useState<{ bidId: string; name: string; priceMinor: number; dueAt?: string | null; newDate?: string; workerId?: string | null } | null>(null);
  // "Report this offer" from the hire-and-pay sheet: the person who sent it.
  const [reportingOffer, setReportingOffer] = useState<{ workerId: string; name: string } | null>(null);
  const [locking, setLocking] = useState(false);
  // Plan B "Invite several" (task 292): tick up to 5 offers, pay once, the first to accept gets the task.
  // Read again on coming back to this page (focusTick above), e.g. after paying in the browser.
  const [inviteMode, setInviteMode] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [inviting, setInviting] = useState(false);
  const [invites, setInvites] = useState<TaskInvites | null>(null);
  useEffect(() => {
    if (!taskId || !planB) return setInvites(null);
    let live = true;
    void getTaskInvites(taskId)
      .then((r) => live && setInvites(r))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [taskId, planB, focusTick]);
  // Set when the wallet cannot cover the chosen offer: exactly what is missing.
  const [shortBy, setShortBy] = useState<{ minor: number; pick: { bidId: string; name: string; priceMinor: number; dueAt?: string | null } } | null>(null);

  const load = useCallback(async () => {
    if (!taskId) return setDetail(null);
    // Both or neither: an offers list that quietly failed would read as "no offers yet".
    const [d, b, mine] = await Promise.all([
      getTaskDetail(taskId),
      listBidsForTask(taskId),
      // Only a nicety for the page: a failed read just keeps "Rate the worker" (the server refuses a repeat).
      myTaskPeople([taskId]).catch(() => []),
    ]);
    setDetail(d);
    setBids(b);
    setMyRating(mine.find((x) => x.taskId === taskId)?.myReview?.rating ?? null);
    setLoadFailed(false);
    // These offers are now seen on this device: My tasks stops calling them new (lib/seenOffers).
    if (userId) void noteOffersSeen(userId, taskId, b.length);
    // focusTick: read again on coming back to this page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, userId, focusTick]);

  useEffect(() => {
    void load().catch((e) => {
      reportError(e, 'task-manage');
      setLoadFailed(true);
    });
  }, [load]);

  // Right after posting: how many helpers nearby do this kind of work (the same list the map shows). Read once
  // per task; a failure just leaves the line out, never a made-up number.
  const openTask = detail?.task ?? null;
  const toldFor = openTask && openTask.status === 'OPEN' && openTask.kind !== 'service' ? openTask : null;
  const toldId = toldFor?.id ?? null;
  const toldLat = toldFor?.loc_lat ?? null;
  const toldLng = toldFor?.loc_lng ?? null;
  const toldCategory = toldFor?.category ?? null;
  useEffect(() => {
    setTold(null);
    if (!toldId || toldLat == null || toldLng == null) return;
    let live = true;
    workersNear({ lat: toldLat, lng: toldLng }, TOLD_RADIUS_KM, TOLD_LIMIT)
      .then((list) => { if (live) setTold(countToldHelpers(list, toldCategory)); })
      .catch(() => {});
    return () => { live = false; };
  }, [toldId, toldLat, toldLng, toldCategory]);

  // The report card (V07): what was reported, by whom and when, and the latest proof of work. Read for a task that
  // is or may have been reported; undefined while loading, null when there is no report row.
  const reportStatus = detail?.task.status ?? null;
  const reportFor = detail && reportStatus && REPORT_STATUSES.includes(reportStatus) ? detail.task.id : null;
  const [report, setReport] = useState<ReportInfo | null | undefined>(undefined);
  const [lastProof, setLastProof] = useState<Proof | null>(null);
  useEffect(() => {
    setReport(undefined);
    setLastProof(null);
    if (!reportFor) return;
    let live = true;
    void Promise.all([listDisputeReasons([reportFor]), listProofs(reportFor)])
      .then(([reasons, proofs]) => {
        if (!live) return;
        setReport(reasons.get(reportFor) ?? null);
        const newest = [...proofs].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];
        setLastProof(newest ?? null);
      })
      .catch((e) => {
        reportError(e, 'task-manage');
        if (live) setReport(null);
      });
    return () => { live = false; };
  }, [reportFor, reportStatus, focusTick]);

  const refresh = async () => {
    setRefreshing(true);
    await load().catch((e) => {
      reportError(e, 'task-manage');
      flash('Couldn’t refresh. Pull down to try again.');
    });
    setRefreshing(false);
  };

  if (detail === undefined && loadFailed) {
    return (
      <Screen padded={false}>
        <TopBar title="Task" onBack={back} />
        <LoadFailed
          title="Couldn’t load this task"
          onRetry={() => {
            setLoadFailed(false);
            void load().catch((e) => {
              reportError(e, 'task-manage');
              setLoadFailed(true);
            });
          }}
        />
      </Screen>
    );
  }
  if (detail === undefined) {
    return (
      <Screen padded={false}>
        {/* Desktop: the title is the page header's, so the page does not repeat it. */}
        <TopBar title={desktop && typeof params.title === 'string' && params.title ? params.title : 'Task'} onBack={back} />
        <View style={{ paddingHorizontal: 20, gap: 12 }}>
          {/* The row you tapped already told us the title: show it now rather than a grey box. */}
          {typeof params.title === 'string' && params.title ? (
            desktop ? null : <RNText style={tx('800', 22, t.colors.ink, { letterSpacing: -0.6 })}>{params.title}</RNText>
          ) : (
            <Shimmer height={60} />
          )}
          <Shimmer height={200} />
        </View>
      </Screen>
    );
  }
  if (detail === null) {
    return (
      <Screen padded={false}>
        <TopBar title="Task" onBack={back} />
        <EmptyState icon="list" title="This task could not be found" body="It may have been removed." />
      </Screen>
    );
  }

  const { task } = detail;
  // A hire that ended while the task went back to offers is over: nobody is on an open task, and nothing is due.
  const ended = task.status === 'OPEN' && detail.assignment?.status === 'refunded';
  const assignment = ended ? null : detail.assignment;
  const worker = ended ? null : detail.worker;
  // While an invite round is live the server takes no other choice: the invites page is where it goes on.
  const roundLive = task.status === 'OPEN' && (invites?.mine === 'poster' ? roundIsOpen(invites.status) : liveRound(task) !== null);
  const invited = new Set(invites?.mine === 'poster' ? invites.invites.filter((i) => inviteIsLive(i.status)).map((i) => i.worker_id) : []);
  // The server keeps the offer of someone hired here before, and one with a live invite: no Decline on those.
  const keepsOffer = (b: (typeof bids)[number]) => Boolean(b.once_hired) || invited.has(b.worker_id);
  const badge = statusBadge(task);
  const row = posterRow(task, bids.length);
  const milestones = milestonesOf(task.milestones);
  const base = task.locked_minor ?? task.benchmark_minor;
  const escrow = assignment?.escrow_minor ?? posterEscrowCharge(base, fees.posterFee);
  const left = timeLeft(task.due_at);
  // City Hunt (D19): while it is open the page is the Hunt's finds, not offers.
  const hunting = isHunt(task) && task.status === 'OPEN';

  // Which card leads Overview (V07): the report card for a task that is or was reported, else the work tracker.
  const reportShown = task.status === 'DISPUTED' || Boolean(report && REPORT_STATUSES.includes(task.status));
  const trackShown = !reportShown && Boolean(assignment) && showsWorkTracker(task.status);

  // Oldest first, top to bottom, in life-cycle order (owner, 4 Dec 2026, V06): lib/taskProgress orderTimeline.
  // Said once a screen: with the work tracker on the page it is the one timeline (it starts at "Task created"), and
  // this card is left out; the report card is the only place that says a problem was reported and what is held.
  const events: Event[] = orderTimeline<Event>([
    { at: task.created_at, title: 'Task created', icon: 'plus', stage: 'created' },
    ...(isHunt(task) ? [] : bids).map((b): Event => ({
      at: b.created_at,
      title: `Offer received · ${rupees(b.price_minor / 100)}`,
      body: b.profiles?.display_name ? `from ${b.profiles.display_name}` : undefined,
      icon: 'tag',
      stage: 'offer',
    })),
    ...(assignment ? [{ at: assignment.created_at, title: isHunt(task) ? 'Find accepted' : 'Offer accepted', body: worker?.display_name ? `${worker.display_name} was picked` : undefined, icon: 'check', stage: 'accepted' } as Event] : []),
    ...(task.funded_at ? [{ at: task.funded_at, title: 'Payment held safely', body: reportShown ? undefined : formatINR(escrow), icon: 'lock', stage: 'paid' } as Event] : []),
    ...(task.started_at && !isHunt(task) ? [{ at: task.started_at, title: 'Work started', icon: 'play', stage: 'started' } as Event] : []),
    ...(task.work_done_at ? [{ at: task.work_done_at, title: isHunt(task) ? 'Find opened' : 'Work submitted', body: task.status === 'WORK_DONE' && !isHunt(task) ? 'Review it and release the payment' : undefined, icon: 'flag', stage: 'submitted' } as Event] : []),
    // A closed task also carries completed_at; only an approved one paid anybody.
    ...(task.completed_at && (task.status === 'COMPLETED' || task.status === 'AUTO_COMPLETED') ? [{ at: task.completed_at, title: 'Completed', body: reportShown || settledMoney(task.money)?.backMinor ? undefined : 'Payment released to the worker', icon: 'trophy', stage: 'end' } as Event] : []),
    ...(task.status === 'CANCELLED' ? [{ at: task.updated_at, title: 'Task closed', icon: 'close', stage: 'end' } as Event] : []),
  ]);
  // What happened before the hire, shown at the top of the work tracker.
  const firstOffer = events.find((e) => e.stage === 'offer');
  const beforeHire = [
    { label: 'Task created', at: task.created_at },
    ...(firstOffer ? [{ label: bids.length === 1 ? '1 offer received' : `${bids.length} offers received`, at: firstOffer.at }] : []),
  ];

  // The fine rate the server has now (the admin can change it), else the built-in one.
  const cancelPct = fees.cancelFine ?? FEES.POST_START_CANCEL_PENALTY_PCT;
  const fineOf = (lockedMinor: number) => Math.round(lockedMinor * cancelPct);

  // W2-3: once the worker has started, closing costs the fine; the menu and dialog say so.
  const closeWords = closeTaskText({
    title: task.title,
    status: task.status,
    funded: Boolean(task.funded_at),
    fineMinor: cancelFineNow(task, cancelPct),
    finePct: Math.round(cancelPct * 100),
    money: formatINR,
    refundTo: planB || (task.funded_via ?? 'wallet') !== 'wallet' ? 'source' : 'wallet',
    promotionRunning: promoted.has(task.id),
    repeats: Boolean(task.repeat_every),
  });

  const primary: { label: string; onPress: () => void } | null =
    row.act === 'compare'
      ? // No offers: no button (the notice above says it is waiting). The count is on the tab, not repeated here.
        bids.length === 0
        ? null
        : roundLive
          ? { label: 'See invites', onPress: () => go('invites', { taskId: task.id, title: task.title }) }
        : { label: bids.length === 1 ? 'Review the offer' : 'Compare offers', onPress: () => openRow(row, { go, flash, setOpenTask }) }
      : row.act === 'pay'
        ? { label: `Pay ${formatINR(escrow)} now`, onPress: () => openRow(row, { go, flash, setOpenTask }) }
        : row.act === 'confirm'
          ? { label: 'Review the work and release', onPress: () => openRow(row, { go, flash, setOpenTask }) }
          : row.act === 'active'
            ? // The progress is on this page now (Work progress card); this opens the live work page with the proof.
              { label: isHunt(task) ? (task.status === 'LOCKED' ? 'Open the find' : 'See the find') : task.status === 'WORK_DONE' ? 'Review the work' : 'Open the work page', onPress: () => openRow(row, { go, flash, setOpenTask }) }
            : row.act === 'review'
              ? {
                  // Once rated, the button reads the review back (read-only); there is no second review.
                  label: myRating != null ? ratedLabel(myRating) : 'Rate the worker',
                  onPress: () => {
                    const price = formatINR(settledMoney(task.money)?.paidMinor ?? escrow);
                    setOpenTask({ title: task.title, price });
                    go('review', { title: task.title, taskId: task.id, price, side: 'hire' });
                  },
                }
              : null;

  // Choosing an offer pays for it from the wallet in the same step. A wallet
  // that is short opens a top-up for exactly the difference, and the offer is
  // chosen by itself once that money lands.
  const lockPick = async (pick: { bidId: string; name: string; priceMinor: number; dueAt?: string | null }) => {
    if (locking) return;
    setLocking(true);
    // Plan B, one confirm (review A6): web claims the payment tab inside this tap, before any wait.
    const win = planB ? claimCheckoutWindow() : null;
    try {
      // The price and finish date shown are the ones hired on: a changed offer is refused (B53, 227).
      await lockBid(pick.bidId, 'one_time', pick.priceMinor, pick.dueAt);
      setSelecting(null);
      if (planB) {
        // Pay per task: the offer is chosen, and the payment opens straight away. Nobody is hired until it is held.
        handOffCheckoutWindow(win);
        celebrate(offerChosenToast(pick.name, true));
        go('escrow', { taskId: task.id, title: task.title, who: pick.name, priceMinor: pick.priceMinor, autoPay: newAutoPayToken() });
        return;
      }
      celebrate(offerChosenToast(pick.name, false));
      // The hire went through; if the screen cannot refresh now, the next pull-down will.
      await load().catch((e) => reportError(e, 'task-manage'));
    } catch (e) {
      dropCheckoutWindow(win);
      if (e instanceof WalletShortError && !planB) {
        setSelecting(null);
        setShortBy({ minor: e.shortMinor, pick });
      } else if (isOfferChanged(e)) {
        setSelecting(null);
        setShortBy(null);
        flash(offerChangedMessage(e));
        await load().catch((err) => reportError(err, 'task-manage'));
      } else {
        flash(e instanceof Error ? hireRefusal(e.message) : 'Could not choose that offer');
      }
    } finally {
      setLocking(false);
    }
  };
  const lockSelected = () => (selecting ? lockPick(selecting) : undefined);

  // Invite the ticked offers; the poster pays on the Invites screen. The price sent is the one shown here.
  const sendInvites = async () => {
    if (inviting || picked.length === 0) return;
    const picks = bids.filter((b) => picked.includes(b.id)).map((b) => ({ bidId: b.id, priceMinor: b.price_minor }));
    setInviting(true);
    try {
      const out = await inviteHelpers(task.id, picks);
      setInvites(out);
      setInviteMode(false);
      setPicked([]);
      go('invites', { taskId: task.id, title: task.title });
    } catch (e) {
      if (isOfferChanged(e)) {
        flash(offerChangedMessage(e));
        await load().catch((err) => reportError(err, 'task-manage'));
      } else {
        flash(e instanceof Error ? e.message : 'Could not send the invites');
      }
    } finally {
      setInviting(false);
    }
  };

  const visibleBids = bids
    .filter((b) => (quoteFilter === 'budget' ? b.price_minor <= task.benchmark_minor : true))
    .sort((a, b) => {
      if (quoteFilter === 'cheapest' || quoteFilter === 'budget') return a.price_minor - b.price_minor;
      if (quoteFilter === 'rated') {
        return Number(b.profiles?.worker_rating_avg ?? 0) - Number(a.profiles?.worker_rating_avg ?? 0);
      }
      if (quoteFilter === 'fastest') return a.time_limit_minutes - b.time_limit_minutes;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

  const close = async () => {
    setClosing(true);
    try {
      await cancelTask(task.id);
      setConfirmClose(false);
      flash(planB && task.funded_at ? 'Your refund has started. It goes back to the card or UPI you paid with.' : 'Task closed');
      // Show it closed now: the refund below can take several seconds (round 7, P1-19).
      setDetail((d) => (d ? { ...d, task: { ...d.task, status: 'CANCELLED' } } : d));
      void load().catch((e) => reportError(e, 'task-manage'));
      try {
        const out = await refundEscrow(task.id);
        if (!planB && out.refundedMinor > 0) flash(formatINR(out.refundedMinor) + ' is on its way back to you');
      } catch {
        flash('Closed. Your refund is being processed — it can take a few days.');
      }
      // The task is closed; if the screen cannot refresh now, the next pull-down will.
      await load().catch((e) => reportError(e, 'task-manage'));
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not close that task');
    } finally {
      setClosing(false);
    }
  };

  // A new date on an open post, or none (open-ended): the date is just a plan, the task stays open (plan 1.19 J).
  const changeDate = async (at: Date | null) => {
    setDateOpen(false);
    try {
      const out = await setTaskDue(task.id, at ? at.toISOString() : null);
      const dueAt = out?.due_at ?? (at ? at.toISOString() : null);
      setDetail((d) => (d ? { ...d, task: { ...d.task, due_at: dueAt, due_lapsed_at: null } } : d));
      flash(at ? `New date set: ${formatDeadline(at)}.` : 'No fixed date now. It stays open until you pick someone.');
      void load().catch((e) => reportError(e, 'task-manage'));
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not change the date');
    }
  };

  const card = { ...cardSurface(t, 18), padding: 15, marginTop: 12 } as const;

  // Wide desktop (W4): Overview and the offers side by side, each under its
  // own heading, in place of the tabs, once the column has room for two panes
  // (lib/layout.ts). Narrower screens keep the tabs.
  const sideBySide = twoPane;
  const offersLabel = task.status === 'OPEN' ? `Worker offers${bids.length ? ` (${bids.length})` : ''}` : 'Worker';
  // An open post whose date passed with nobody picked: it is open with no fixed date now (plan 1.19 J).
  const datePassed = openDatePassed(task, Date.now());
  const lapsedAt = task.due_lapsed_at ?? (datePassed ? task.due_at : null);
  // The task's public link with its title and rough area, never the exact address (task 128).
  const shareTask = () => share.start(taskShareItem(task));
  // After posting: who can see the task, and a way to share it (Hire jade green). Opened straight from
  // posting (AiPostScreen passes posted), it says so and makes sharing the main button (task 128).
  const toldCard =
    task.status === 'OPEN' && !hunting && bids.length === 0 && task.kind !== 'service' ? (
      // A notice, not the task (owner, 4 Dec 2026, V04a): compact, icon on the left, its own tinted card.
      <View accessibilityRole="summary" style={{ ...card, padding: 14, backgroundColor: t.colors.accentSoft, borderColor: t.colors.accentBorder }}>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: t.colors.surface, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={justPosted ? 'check' : 'bell'} size={16} color={t.colors.accentDeep} />
          </View>
          <View style={{ flex: 1 }}>
            <RNText style={tx('800', 14.5, t.colors.accentDeep)}>{justPosted ? 'Your task is posted' : 'Waiting for offers'}</RNText>
            <RNText style={tx('500', 13, t.colors.text, { marginTop: 3, lineHeight: 19 })}>
              {task.loc_lat == null
                ? 'This task is remote, so workers anywhere can already see it.'
                : told
                  ? toldLine(told, (roughPlace(task.loc_label) ?? '').split(',')[0] || null, task.category)
                  : 'Workers nearby can already see your task.'}{' '}
              You will get a notification as soon as an offer comes in.
            </RNText>
          </View>
        </View>
        <RNText style={tx('500', 12, t.colors.muted, { marginTop: 10, lineHeight: 17 })}>
          Want more offers? Share it in a WhatsApp group or on Instagram. Totally optional.
        </RNText>
        {/* One tap to every regular (row N, owner 1 Dec 2026), beside sharing; hidden with no regulars. */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 8 }}>
          <SendToRegularsButton taskId={task.id} flash={flash} />
          <Pressable
            onPress={shareTask}
            accessibilityRole="button"
            accessibilityLabel="Share this task, optional"
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              minHeight: 36,
              paddingHorizontal: 14,
              borderRadius: 999,
              borderWidth: 1.5,
              borderColor: t.colors.accentBorder,
              transform: [{ scale: pressed ? 0.97 : 1 }],
            })}
          >
            <Icon name="share" size={14} color={t.colors.accentDeep} />
            <RNText style={tx('700', 13, t.colors.accentDeep)}>Share this task</RNText>
          </Pressable>
        </View>
      </View>
    ) : null;
  // V07: the report card leads a task that is or was reported; the work tracker leads a hired one. Both sit at the
  // top of Overview, so "See the report" and "Track work" land with them in view.
  const workerFirst = worker?.display_name?.trim() || 'the worker';
  const reportCard =
    reportShown ? (
      <ReportCard
        role="poster"
        status={task.status}
        report={report}
        otherName={worker?.display_name?.trim() || 'the worker'}
        heldText={task.funded_at ? formatINR(task.funded_minor ?? escrow) : null}
        refundTo={planB || (task.funded_via ?? 'wallet') !== 'wallet' ? 'source' : 'wallet'}
        proof={lastProof ? { summary: lastProof.summary, files: Array.isArray(lastProof.files) ? lastProof.files.length : 0, at: lastProof.created_at } : null}
        onAddInfo={() => go('contact', { taskId: task.id, taskTitle: task.title, topic: 'task' })}
        style={{ marginTop: 12 }}
      />
    ) : null;
  const tracker =
    trackShown && assignment ? (
      <WorkTracker task={task} hiredAt={assignment.created_at} workerName={workerFirst} before={beforeHire} style={{ marginTop: 12 }} />
    ) : null;
  // The tracker's deadline line ("Submit by …") replaces the Closes by row below.
  const trackDeadline = tracker ? workDeadline(task, Date.now()) : null;
  // One details list (owner, 5 Dec): the description's own facts, then the task's facts, all under "Your task".
  const descFacts = parseDescription(task.description).facts;
  const detailRows = taskCardRows({
    viewer: 'poster',
    descFacts,
    // While open, the offers count is on the tab and the way of choosing is the chip under the title.
    offers: task.status === 'OPEN' || trackShown ? null : String(bids.length),
    budget: rupees(task.benchmark_minor / 100),
    acceptedOffer: task.locked_minor ? rupees(task.locked_minor / 100) : null,
    // An open report shows the money held in its own Money row.
    payment: task.status === 'DISPUTED' && task.funded_at ? null : paymentLine(task, !!assignment, formatINR(escrow), Boolean(tracker), formatINR),
    // No countdown once the work is sent, reported or the task has ended.
    closes:
      trackDeadline || reportShown || ['WORK_DONE', 'COMPLETED', 'AUTO_COMPLETED', 'CANCELLED'].includes(task.status)
        ? null
        : task.due_at ? formatDeadline(new Date(task.due_at)) + (left ? ` · ${left}` : '') : 'No fixed date · open task',
    category: categoryLabel(task),
    difficulty: task.difficulty,
    assignment: task.status !== 'OPEN' ? (task.assignment_mode === 'auto' ? 'Auto-hire' : 'See offers') : null,
    // A remote task has no place: say so, in the worker page's words, not "Not set" (1.32 live check).
    location: taskCardLocation('poster', { address: detail?.address, locLabel: task.loc_label, hasPin: task.loc_lat != null, rough: roughPlace }),
    skills: task.skills ?? [],
  });
  const hasNotices = Boolean(reportCard || tracker || (!twoPane && toldCard) || datePassed);
  const overview = (
    <>
      {/* Notices first (owner, 4 Dec 2026, V04a): the report or the progress, then the waiting/told card, the hold
          line, promotions and a passed date. They read as updates about the task, not as the task. */}
      {reportCard}
      {tracker}
      {twoPane ? null : toldCard}
      {/* With a progress or report card on the page, where the money is is said there; only a stuck hold is added. */}
      {/* On a finished or closed task the payment row below says where the money went. */}
      <HoldLine taskId={task.id} onlyStuck={Boolean(reportCard || tracker) || (settledMoney(task.money) !== null && task.status !== 'OPEN')} />
      <TaskPromotionResults taskId={task.id} />
      {datePassed ? (
        <View style={{ ...card, backgroundColor: t.colors.goldSoft, borderColor: t.colors.goldSoft }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="clock" size={16} color={t.colors.goldInk} />
            <RNText style={tx('800', 15, t.colors.goldInk, { flex: 1 })}>Your date passed: still open</RNText>
          </View>
          <RNText style={tx('500', 13, t.colors.goldInk, { marginTop: 6, lineHeight: 19 })}>
            {`Nobody was picked${lapsedAt ? ` by ${formatDeadline(new Date(lapsedAt))}` : ''}, so the task now has no fixed date. Workers can still offer and say when they can finish.`}
          </RNText>
          <View style={{ flexDirection: 'row', marginTop: 12 }}>
            <PrimaryButton label="Set a new date" tone="quiet" onPress={() => setDateOpen(true)} />
          </View>
        </View>
      ) : null}
      {/* A clear break between the notices above and the task itself (V04a). */}
      <TaskCard
        viewer="poster"
        title={task.title}
        description={task.description}
        rows={detailRows}
        media={task.media_path ? { path: task.media_path, kind: task.media_kind === 'video' ? 'video' : 'image', seconds: task.media_seconds } : null}
        topGap={hasNotices ? 26 : 16}
      />

      <TaskOptionsPanel task={task} onChanged={() => void load().catch((e) => reportError(e, 'task-manage'))} />

      <StepsCard steps={milestones} base={base} />

      <TaskQuestions taskId={task.id} role="answer" style={{ padding: 15, marginTop: 12 }} />

      {trackShown ? null : (
      <View style={card}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name="trending" size={16} color={t.colors.accentDeep} />
          <RNText style={tx('800', 15, t.colors.ink)}>Activity timeline</RNText>
        </View>
        {events.map((e, i) => (
          <FadeIn key={e.title + e.at} duration={300} delay={i * 40}>
            <View style={{ flexDirection: 'row', gap: 12, marginTop: 12 }}>
              <View style={{ alignItems: 'center' }}>
                <View style={{ width: 26, height: 26, borderRadius: 999, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={e.icon} size={13} color={t.colors.accentDeep} strokeWidth={2} />
                </View>
                {i < events.length - 1 ? <View style={{ width: 1, flex: 1, backgroundColor: t.colors.line, marginTop: 3 }} /> : null}
              </View>
              <View style={{ flex: 1, paddingBottom: 2 }}>
                <View style={{ flexDirection: 'row' }}>
                  <RNText style={tx('700', 13, t.colors.ink, { flex: 1 })}>{e.title}</RNText>
                  <RNText style={tx('400', 11, t.colors.muted)}>{timeAgo(e.at)}</RNText>
                </View>
                {e.body ? <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })}>{e.body}</RNText> : null}
              </View>
            </View>
          </FadeIn>
        ))}
      </View>
      )}

      {task.status === 'OPEN' && (!hunting || huntPhase(task) === 'live') ? <PromoteMyTaskCard ref={promoteRef} taskId={task.id} highlight={promoteFlash} /> : null}
    </>
  );
  // A small card linking to the invite round, when this task has one.
  const invitesCard =
    invites && invites.mine === 'poster' ? (
      <Pressable
        onPress={() => go('invites', { taskId: task.id, title: task.title })}
        accessibilityRole="button"
        style={({ pressed }) => ({
          ...card,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          backgroundColor: t.colors.accentSoft,
          borderColor: t.colors.accentBorder,
          transform: [{ scale: pressed ? 0.98 : 1 }],
        })}
      >
        <Icon name="users" size={18} color={t.colors.accentDeep} />
        <View style={{ flex: 1 }}>
          <RNText style={tx('800', 14, t.colors.accentDeep)}>Invites</RNText>
          <RNText style={tx('400', 12.5, t.colors.accentDeep, { marginTop: 2, lineHeight: 18 })}>
            {roundHeadline(invites.status, invites.invites.find((i) => i.status === 'accepted')?.name)}
          </RNText>
        </View>
        <Icon name="chevronRight" size={16} color={t.colors.accentDeep} />
      </Pressable>
    ) : null;
  const offers = (
    <>
      {worker ? (
        <View style={card}>
          {/* No "WORKER" caption: the tab (or the column heading) over this card is already called Worker. */}
          <Pressable
            onPress={() => go('publicProfile', { userId: worker.id })}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
            accessibilityRole="button"
          >
            <View style={{ width: 42, height: 42, borderRadius: 999, backgroundColor: t.colors.purpleFill, alignItems: 'center', justifyContent: 'center' }}>
              <RNText style={tx('800', 16, '#FFFFFF')}>{worker.display_name.charAt(0).toUpperCase()}</RNText>
            </View>
            <View style={{ flex: 1 }}>
              <RNText style={tx('700', 15, t.colors.ink)}>{worker.display_name}</RNText>
              <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })}>
                {worker.worker_rating_count > 0
                  ? `★ ${Number(worker.worker_rating_avg).toFixed(1)} · ${countOf(worker.worker_rating_count, 'review')}`
                  : 'New worker'}
              </RNText>
            </View>
            <Icon name="chevronRight" size={16} color={t.colors.muted} />
          </Pressable>
          <Pressable
            onPress={() => go('chat', { taskId: task.id, title: task.title })}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 14, borderWidth: 1.5, borderColor: t.colors.accentBorder, backgroundColor: t.colors.accentSoft, borderRadius: 999, minHeight: 46, transform: [{ scale: pressed ? 0.97 : 1 }] })}
            accessibilityRole="button"
          >
            <Icon name="chat" size={16} color={t.colors.accentDeep} />
            <RNText style={tx('700', 14, t.colors.accentDeep)}>Message</RNText>
          </Pressable>
        </View>
      ) : null}

      {task.status === 'OPEN' ? (
        bids.length === 0 ? (
          // The waiting notice already says a notification comes with the first offer; the empty state is only for
          // a task without that notice (a service listing).
          toldCard ?? <EmptyState icon="users" title="No offers yet" body="You’ll get a notification when an offer comes in." />
        ) : (
          <>
            {invitesCard}
            {planB && bids.length >= 2 && !roundLive ? (
              <View style={{ marginTop: 14, flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <Pressable
                  onPress={() => {
                    setInviteMode((v) => !v);
                    setPicked([]);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: inviteMode }}
                  style={({ pressed }) => ({
                    paddingVertical: 9,
                    paddingHorizontal: 15,
                    borderRadius: 999,
                    borderWidth: 1.5,
                    borderColor: t.colors.accentBorder,
                    backgroundColor: inviteMode ? t.colors.accentSoft : t.colors.surface,
                    transform: [{ scale: pressed ? 0.96 : 1 }],
                  })}
                >
                  <RNText style={tx('700', 13, t.colors.accentDeep)}>{inviteMode ? 'Done inviting' : 'Invite several'}</RNText>
                </Pressable>
                {inviteMode ? (
                  <RNText style={tx('400', 12, t.colors.muted, { flex: 1, lineHeight: 17 })}>
                    Tick up to {MAX_INVITES} offers. The first to accept gets the task.
                  </RNText>
                ) : null}
              </View>
            ) : null}
            {inviteMode ? (
              <View style={{ marginTop: 12 }}>
                <PrimaryButton
                  label={inviteButtonLabel(picked.length)}
                  onPress={() => void sendInvites()}
                  busy={inviting}
                  disabled={picked.length === 0}
                />
              </View>
            ) : null}
            {roundLive ? null : (
              <RNText style={tx('400', 12, t.colors.muted, { marginTop: 14, lineHeight: 17 })}>
                {/* How many is on the tab ("Worker offers (3)"); this line only says what to do. */}
                {bids.length === 1 ? 'Select it now, or wait for more.' : 'Filter them, then select the one you want.'}
              </RNText>
            )}
            {/* Desktop: the filters wrap inside the column instead of scrolling sideways (the last one was cut off). */}
            <ScrollView
              horizontal={!desktop}
              scrollEnabled={!desktop}
              showsHorizontalScrollIndicator={false}
              style={{ marginTop: 12, marginHorizontal: desktop ? 0 : -20, flexGrow: 0 }}
              contentContainerStyle={{ paddingHorizontal: desktop ? 0 : 20, gap: 8, ...(desktop ? { flexDirection: 'row', flexWrap: 'wrap' } : null) }}
            >
              {QUOTE_FILTERS.map((f) => {
                const on = quoteFilter === f.key;
                return (
                  <Pressable
                    key={f.key}
                    onPress={() => setQuoteFilter(f.key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      paddingVertical: 8,
                      paddingHorizontal: 13,
                      borderRadius: 999,
                      backgroundColor: on ? t.colors.ink : t.colors.surface,
                      borderWidth: 1,
                      borderColor: on ? t.colors.ink : t.colors.line,
                      transform: [{ scale: pressed ? 0.95 : 1 }],
                    })}
                  >
                    {f.key === 'newest' ? <Icon name="filter" size={13} color={on ? t.colors.bg : t.colors.muted} /> : null}
                    <RNText style={tx('700', 12, on ? t.colors.bg : t.colors.ink)}>{f.label}</RNText>
                  </Pressable>
                );
              })}
            </ScrollView>
            {visibleBids.length === 0 ? (
              <View style={[card, { alignItems: 'center', paddingVertical: 22 }]}>
                <RNText style={tx('700', 14, t.colors.ink)}>No offers within your budget yet</RNText>
                <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4, textAlign: 'center' })}>
                  Try another filter, or wait for more offers to come in.
                </RNText>
              </View>
            ) : null}
            {visibleBids.map((b, i) => {
              const who = b.profiles;
              const name = who?.display_name || (who?.username ? '@' + who.username : 'Worker');
              const diff = b.price_minor - task.benchmark_minor;
              // When they can finish (plan 1.19 J, 26 Nov): a date, hours, or more time than the customer's date.
              const timing = offerTimingLine(b as { proposed_due_at?: string | null; message?: string | null }, datePassed ? null : task.due_at, (d) => formatDeadline(d));
              const shownMessage = messageWithoutTiming(b.message);
              if (folded.includes(b.id)) {
                return (
                  <View
                    key={b.id}
                    style={[card, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: t.colors.surface2 }]}
                  >
                    <RNText style={tx('600', 13, t.colors.muted)} numberOfLines={1}>{`${name} · Declined`}</RNText>
                    <RNText
                      accessibilityRole="button"
                      onPress={() => declineQ.current?.undo(b.id)}
                      style={tx('800', 13, t.colors.accentDeep, { paddingVertical: 4, paddingLeft: 12 })}
                    >
                      Undo
                    </RNText>
                  </View>
                );
              }
              return (
                <FadeIn key={b.id} duration={300} delay={Math.min(i, 6) * 50}>
                  <View style={card}>
                    <Pressable
                      onPress={() => who && go('publicProfile', { userId: who.id })}
                      accessibilityRole="button"
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}
                    >
                      <View>
                        <View style={{ width: 40, height: 40, borderRadius: 999, backgroundColor: t.colors.purpleFill, alignItems: 'center', justifyContent: 'center' }}>
                          <RNText style={tx('800', 15, '#FFFFFF')}>{(who?.display_name || '?').charAt(0).toUpperCase()}</RNText>
                        </View>
                        <AvatarPresence lastSeen={who?.last_seen_at} ring={t.colors.surface} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <RNText style={tx('700', 14, t.colors.ink)} numberOfLines={1}>{name}</RNText>
                        {who?.username && who.display_name ? (
                          <RNText style={tx('500', 11, t.colors.muted, { marginTop: 1 })} numberOfLines={1}>@{who.username}</RNText>
                        ) : null}
                        {/* Wraps: a long "Last seen 2 days ago" must drop to the next line, not run under the price. */}
                        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 6, marginTop: 2 }}>
                          <RNText style={tx('600', 11, who && who.worker_rating_count > 0 ? t.colors.goldInk : t.colors.muted)}>
                            {who && who.worker_rating_count > 0 ? `★ ${Number(who.worker_rating_avg).toFixed(1)} (${who.worker_rating_count})` : 'New worker'}
                          </RNText>
                          <PresenceLabel lastSeen={who?.last_seen_at} />
                        </View>
                      </View>
                      <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
                        <RNText style={tx('800', 17, t.colors.ink)}>{rupees(b.price_minor / 100)}</RNText>
                        <RNText style={tx('600', 10, diff > 0 ? t.colors.goldInk : t.colors.accentDeep, { marginTop: 1 })}>
                          {diff === 0 ? 'Your budget' : diff > 0 ? `${rupees(diff / 100)} over budget` : `${rupees(-diff / 100)} under budget`}
                        </RNText>
                      </View>
                    </Pressable>
                    {timing?.kind === 'more' ? (
                      <View style={{ marginTop: 10, borderLeftWidth: 3, borderLeftColor: t.colors.accent, paddingLeft: 10 }}>
                        <RNText style={tx('700', 12.5, t.colors.accentDeep)}>{timing.text}</RNText>
                        <RNText style={tx('500', 11.5, t.colors.muted, { marginTop: 2 })}>{timing.yours}</RNText>
                        {timing.reason ? (
                          <RNText style={tx('400', 12.5, t.colors.text, { marginTop: 4, lineHeight: 18 })}>“{timing.reason}”</RNText>
                        ) : null}
                      </View>
                    ) : timing ? (
                      <RNText style={tx('700', 12.5, t.colors.accentDeep, { marginTop: 10 })}>{timing.text}</RNText>
                    ) : null}
                    {shownMessage ? (
                      <View style={{ marginTop: 11, backgroundColor: t.colors.surface2, borderRadius: 10, padding: 11 }}>
                        <RNText style={tx('400', 13, t.colors.text, { lineHeight: 19 })} numberOfLines={4}>“{shownMessage}”</RNText>
                      </View>
                    ) : null}
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 }}>
                      <View style={{ flex: 1 }}>
                        <RNText style={tx('400', 11, t.colors.muted)}>Offered {timeAgo(b.created_at)}</RNText>
                        <RNText style={tx('600', 11, t.colors.text, { marginTop: 2 })}>
                          Done in ~{Math.max(1, Math.round(b.time_limit_minutes / 60))} hr{Math.round(b.time_limit_minutes / 60) === 1 ? '' : 's'}
                        </RNText>
                      </View>
                      {inviteMode ? (
                        <Pressable
                          onPress={() => setPicked((p) => togglePick(p, b.id))}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: picked.includes(b.id) }}
                          accessibilityLabel={`Invite ${name}, offer of ${rupees(b.price_minor / 100)}`}
                          style={({ pressed }) => ({
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 8,
                            paddingVertical: 10,
                            paddingHorizontal: 16,
                            borderRadius: 999,
                            borderWidth: 1.5,
                            borderColor: picked.includes(b.id) ? t.colors.btn : t.colors.line,
                            backgroundColor: picked.includes(b.id) ? t.colors.btn : t.colors.surface,
                            transform: [{ scale: pressed ? 0.96 : 1 }],
                          })}
                        >
                          {picked.includes(b.id) ? <Icon name="check" size={14} color={t.colors.onAccent} strokeWidth={2.4} /> : null}
                          <RNText style={tx('800', 13, picked.includes(b.id) ? t.colors.onAccent : t.colors.ink)}>
                            {picked.includes(b.id) ? 'Ticked' : 'Tick to invite'}
                          </RNText>
                        </Pressable>
                      ) : null}
                    </View>
                    {!inviteMode && !(roundLive && keepsOffer(b)) ? (
                      <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                        {/* No "Choose" while invites are out; the Invites card above leads on. */}
                        {roundLive ? null : (
                        <View style={{ flex: 2 }}>
                      <Pressable
                        onPress={() =>
                          setSelecting({
                            bidId: b.id,
                            workerId: (b as { worker_id?: string | null }).worker_id ?? null,
                            name,
                            priceMinor: b.price_minor,
                            dueAt: (b as { proposed_due_at?: string | null }).proposed_due_at ?? null,
                            ...(timing?.kind === 'more' ? { newDate: timing.text.replace('Asks for more time: ', '') } : null),
                          })
                        }
                        accessibilityRole="button"
                        accessibilityLabel={`Select ${name}'s offer of ${rupees(b.price_minor / 100)}`}
                        style={({ pressed }) => ({
                          justifyContent: 'center',
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                          paddingVertical: 10,
                          paddingHorizontal: 16,
                          borderRadius: 999,
                          backgroundColor: t.colors.btn,
                          transform: [{ scale: pressed ? 0.96 : 1 }],
                        })}
                      >
                        <Icon name="check" size={14} color={t.colors.onAccent} strokeWidth={2.4} />
                        <RNText style={tx('800', 13, t.colors.onAccent)}>{timing?.kind === 'more' ? 'Choose with the new date' : 'Choose this offer'}</RNText>
                      </Pressable>
                        </View>
                        )}
                        {keepsOffer(b) ? null : (
                        <Pressable
                          onPress={() => setDeclineAsk({ id: b.id, name })}
                          accessibilityRole="button"
                          accessibilityLabel={`Decline ${name}'s offer`}
                          style={({ pressed }) => ({
                            flex: 1,
                            alignItems: 'center',
                            justifyContent: 'center',
                            paddingVertical: 10,
                            borderRadius: 999,
                            borderWidth: 1.5,
                            borderColor: t.colors.line,
                            transform: [{ scale: pressed ? 0.96 : 1 }],
                          })}
                        >
                          <RNText style={tx('800', 13, t.colors.ink)}>Decline</RNText>
                        </Pressable>
                        )}
                      </View>
                    ) : null}
                  </View>
                </FadeIn>
              );
            })}
          </>
        )
      ) : !worker ? (
        <EmptyState icon="briefcase" title="No one is on this task" />
      ) : null}
    </>
  );
  const colHead = (icon: IconName, label: string) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 18 }}>
      <Icon name={icon} size={17} color={t.colors.accentDeep} />
      <RNText style={tx('800', 16, t.colors.ink, { letterSpacing: -0.3 })}>{label}</RNText>
    </View>
  );

  return (
    <Screen padded={false}>
      <TopBar
        title={task.title}
        onBack={back}
        right={<IconButton icon="dots" label="Task options" onPress={() => setMenu(true)} />}
      />
      {/* On the web the chips tuck up under the in-page title; on a phone the title is the native header,
          and pulled up under it the chips' tops were cut off (P1-18). */}
      <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 20, marginTop: Platform.OS === 'web' ? -4 : 8 }}>
        <Badge label={badge.label} tone={badge.tone} />
        {isHunt(task) || showAssignmentChip(task.status) ? (
          <Badge
            label={isHunt(task) ? 'Hunt' : task.assignment_mode === 'auto' ? 'Auto-hire' : 'Choose from offers'}
            tone={isHunt(task) ? 'gold' : 'neutral'}
          />
        ) : null}
      </View>
      {sideBySide || hunting ? null : (
        <View style={{ marginTop: 10 }}>
          {/* While the task is open the second tab is where quotes land; once
              someone is hired it is where that worker is. */}
          <UnderlineTabs
            tabs={['Overview', task.status === 'OPEN' ? `Worker offers${bids.length ? ` (${bids.length})` : ''}` : 'Worker']}
            active={tab}
            onPick={setTab}
          />
        </View>
      )}

      {hunting ? (
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 24 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}
        >
          <HuntPosterPanel task={task} onChanged={() => void load().catch((e) => reportError(e, 'task-manage'))} />
          {overview}
        </ScrollView>
      ) : sideBySide ? (
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}
        >
          <View style={{ flexDirection: 'row', gap: 20, alignItems: 'flex-start' }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              {colHead('list', 'Overview')}
              {overview}
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              {colHead('users', offersLabel)}
              {offers}
            </View>
          </View>
        </ScrollView>
      ) : (
        <SwipeTabs index={tab} count={2} onChange={setTab}>
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}
        >
          {tab === 0 ? overview : offers}
        </ScrollView>
        </SwipeTabs>
      )}

      {primary && !hunting ? (
        <View
          style={{
            paddingHorizontal: 20,
            paddingBottom: 16,
            paddingTop: 6,
            // Desktop: a button of its own width at the right, not one the width of the page.
            ...(desktop ? { alignItems: 'flex-end', borderTopWidth: 1, borderTopColor: t.colors.line, marginHorizontal: 20, paddingHorizontal: 0, paddingTop: 14 } : null),
          }}
        >
          <PrimaryButton
            label={primary.label}
            onPress={primary.onPress}
            style={desktop ? { minWidth: 260, paddingHorizontal: 32 } : undefined}
          />
        </View>
      ) : null}

      <DateTimeSheet
        visible={dateOpen}
        title={task.status === 'OPEN' ? 'Close this task by' : 'Give more time until'}
        subtitle={task.status === 'OPEN' ? OPEN_DATE_NOTE : moreTimeNote(task.status, cancelPct)}
        confirmLabel={task.status === 'OPEN' ? 'Set closing time' : 'Give more time'}
        initial={task.status !== 'OPEN' ? moreTimeStart(task, Date.now()) : task.due_at && new Date(task.due_at).getTime() > Date.now() ? new Date(task.due_at) : dueFor('2days')}
        onCancel={() => setDateOpen(false)}
        onConfirm={(d) => void changeDate(d)}
        onOpenEnded={task.status === 'OPEN' ? () => void changeDate(null) : undefined}
        openEndedLabel={datePassed ? 'Keep no fixed date' : undefined}
      />
      <ReportProblemSheet taskId={task.id} visible={reporting} onClose={() => setReporting(false)} onReported={() => void load().catch((e) => reportError(e, 'task-manage'))} />
      <BottomSheet visible={menu} onClose={() => setMenu(false)} title="Task options">
        {task.status === 'OPEN' ? (
          <MenuRow icon="share" label="Share this task" sub="Optional: send its link to a group or friend" onPress={() => { setMenu(false); shareTask(); }} />
        ) : null}
        <MenuRow icon="help" label="Get help with this task" sub="Write to the TaskDrop team" onPress={() => { setMenu(false); go('contact', { taskId: task.id, taskTitle: task.title, topic: 'task' }); }} />
        <MenuRow icon="copy" label="Create similar" sub="Start a new post from this one" onPress={() => { setMenu(false); go('aiPost', { similar: task }); }} />
        {task.status === 'OPEN' ? (
          <MenuRow icon="trending" label="Promote this task" sub="Pay to show it to more people" onPress={() => { setMenu(false); go('promote', { taskId: task.id }); }} />
        ) : null}
        {userId ? (
          <MenuRow
            icon="bookmark"
            label="Save as template"
            sub="Start your next post from this one in one tap"
            onPress={() => {
              setMenu(false);
              void saveTemplate(userId, { title: task.title, description: task.description, category: task.category, budget: Math.round(task.benchmark_minor / 100) }).then((ok) =>
                flash(ok ? 'Saved. It shows under Your templates when you post.' : 'Couldn’t save the template. Try again.'),
              );
            }}
          />
        ) : null}
        {task.status === 'OPEN' ? (
          <MenuRow icon="calendar" label="Change the date" sub="A new date, or no fixed date" onPress={() => { setMenu(false); setDateOpen(true); }} />
        ) : canGiveMoreTime(task) ? (
          <MenuRow icon="calendar" label="Give more time" sub="Move the agreed date later" onPress={() => { setMenu(false); setDateOpen(true); }} />
        ) : null}
        {canReportTask('poster', task, Date.now()) ? (
          <MenuRow icon="flag" label="Report a problem" sub="The payment stays held until our team decides" onPress={() => { setMenu(false); setReporting(true); }} />
        ) : null}
        {assignment ? (
          <MenuRow icon="chat" label="Message the worker" onPress={() => { setMenu(false); go('chat', { taskId: task.id, title: task.title }); }} />
        ) : null}
        {row.cancellable ? (
          <MenuRow
            icon="close"
            label="Delete task"
            sub={closeWords.sub}
            danger
            onPress={() => {
              setMenu(false);
              setKeepIt(true);
            }}
          />
        ) : null}
      </BottomSheet>

      <KeepTaskSheet
        task={keepIt ? task : null}
        hasWorker={Boolean(assignment)}
        flash={flash}
        onKeep={() => setKeepIt(false)}
        onDelete={() => { setKeepIt(false); setConfirmClose(true); }}
        onTopUp={() => setTopUp(true)}
        onSimilar={(k) => go('aiPost', { similar: k })}
        onMessage={(k) => go('chat', { taskId: k.id, title: k.title })}
      />
      <TopUpSheet
        task={topUp ? task : null}
        onClose={() => setTopUp(false)}
        flash={flash}
        onRaised={() => void load().catch((e) => reportError(e, 'task-manage'))}
      />

      <ConfirmDialog
        visible={confirmClose}
        {...closeWords.alert}
        busy={closing}
        onCancel={() => setConfirmClose(false)}
        onConfirm={() => void close()}
      />

      <ConfirmDialog
        visible={declineAsk !== null}
        {...declineOfferWords(declineAsk?.name ?? 'The worker')}
        onCancel={() => setDeclineAsk(null)}
        onConfirm={() => {
          const d = declineAsk;
          setDeclineAsk(null);
          if (d) declineQ.current?.start(d.id);
        }}
      />

      <ShareSheet visible={share.open} item={share.item} onClose={share.close} flash={flash} />
      {/* Hire and pay (owner, 4 Dec 2026, V05): the price, how the money works in four steps, one Pay button. */}
      <HireConfirm
        visible={selecting !== null}
        name={selecting?.name ?? ''}
        priceMinor={selecting?.priceMinor ?? 0}
        feeRate={fees.posterFee}
        planB={planB}
        fineNote={hireFineNote({ fineMinor: fineOf(selecting?.priceMinor ?? 0), finePct: Math.round(cancelPct * 100), money: formatINR })}
        newDate={selecting?.newDate}
        busy={locking}
        onCancel={() => setSelecting(null)}
        onConfirm={() => void lockSelected()}
        onHelp={() => {
          setSelecting(null);
          go('contact', { topic: 'task', taskId: task.id, taskTitle: task.title });
        }}
        onReport={
          selecting?.workerId
            ? () => {
                setReportingOffer({ workerId: selecting.workerId as string, name: selecting.name });
                setSelecting(null);
              }
            : undefined
        }
      />
      <ReportSheet
        visible={reportingOffer !== null}
        onClose={() => setReportingOffer(null)}
        targetType="user"
        targetId={reportingOffer?.workerId ?? null}
        personId={reportingOffer?.workerId ?? null}
        personName={reportingOffer?.name}
      />
      <AddFundsSheet
        visible={shortBy !== null}
        initialMinor={shortBy?.minor}
        reason={
          shortBy
            ? `Your wallet is ${formatINR(shortBy.minor)} short for ${shortBy.pick.name}’s offer. Add at least that much, and the offer is chosen as soon as the money arrives.`
            : undefined
        }
        onClose={() => setShortBy(null)}
        flash={flash}
        onFunded={() => {
          const pick = shortBy?.pick;
          setShortBy(null);
          if (pick) void lockPick(pick);
        }}
      />
    </Screen>
  );
}
