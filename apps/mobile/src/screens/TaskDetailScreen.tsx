import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { NowBadge } from '../components/NowParts';
import { isNowTask } from '../lib/nowTask';
import { unitLine } from '../lib/priceUnit';
import { workTabParams } from '../lib/workTabs';
import { Badge, BackButton, ConfirmDialog, EmptyState, IconButton, LoadFailed, SwipeTabs, TopBar, UnderlineTabs, systemHeader, timeAgo, timeLeft } from '../components/kit';
import { ReportSheet } from '../components/ReportSheet';
import { TaskQuestions } from '../components/TaskQuestions';
import { Icon } from '../components/Icon';
import { View, Text as RNText, Pressable, TextInput, Platform, ScrollView, type ScrollViewInstance } from 'react-native';
import { findContactIssue, maskContacts, offerIssueMessage } from '../lib/mask';
import { Screen, Card, Button, formatINR, cardSurface } from '../components/ui';
import { AmountField } from '../components/AmountField';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useActions } from '../providers/AppStateProvider';
import { useAuth } from '../providers/AuthProvider';
import { isNeedsAccount, needAccount } from '../lib/guest';
import {
  placeBid,
  canQuoteOn,
  getTaskDetail,
  getPosterStats,
  getProfile,
  getTask,
  getMyBid,
  withdrawOffer,
  type Bid,
  type Profile,
  type Task,
} from '../data/api';
import { PRICE_LIMITS, distanceKm, formatDistance } from '@taskdrop/rules';
import { priceNote } from '../lib/limits';
import { ShareSheet, useShare } from '../components/ShareSheet';
import { taskUrl } from '../lib/links';
import { TASK_LOAD_FAILED, TASK_UNAVAILABLE, readTaskLink } from '../lib/taskLink';
import { type Theme } from '../theme';
import type { FeedRow } from './HomeScreen';
import { FadeIn, tx } from '../components/primitives';
import { TaskDescription, parseDescription } from '../components/TaskDescription';
import { TaskCard, milestonesOf } from '../components/TaskCard';
import { categoryLabel } from '../components/WorkCard';
import { formatDeadline } from '../components/DateTimeSheet';
import { taskCardLocation, taskCardRows } from '../lib/taskCardRows';
import { TaskMediaHero } from '../components/TaskMediaHero';
import { PersonSheet } from '../components/PersonSheet';
import { BidSheet } from '../components/BidSheet';
import { OfferSentSheet, type OfferSent } from '../components/OfferSentSheet';
import { DateTimeSheet } from '../components/DateTimeSheet';
import { OfferTimingPicker } from '../components/OfferTimingPicker';
import { sendOfferWords, withdrawOfferWords } from '../lib/consequences';
import { useFees } from '../lib/useFees';
import { WorkerInviteCard } from '../components/WorkerInviteCard';
import { initialTiming, timingFields, type OfferTiming } from '../lib/offerTiming';
import { roughPlace } from '../lib/place';
import { PresenceLabel } from '../components/PresenceDot';
import { PersonFace } from '../components/JobPageParts';
import { TaskOffersBoard, TaskOffersCard, useTaskOffers } from '../components/TaskOffersBoard';
import { HuntFinderPanel } from '../components/Hunt';
import { isHunt } from '../lib/hunt';
import { OFFER_COPY, isDuplicateOfferError } from '../lib/offerState';
import { taskPageView } from '../lib/taskView';
import { noteMyOffer } from '../lib/useMyOffers';
import { useLayout } from '../lib/layout';
import { TwoPane } from '../components/TwoPane';
import { useDesktopHeaderPortal } from '../components/pageHeader';
import { ASK_FOR_PRICE, servicePriceMinor, shortService } from '../lib/serviceWords';
import { presenceOf } from '../lib/presence';
import { publicProfileStats } from '../data/extras';
import { deliveryIn, fromRate, sendTaskParams, serviceDistance, serviceFactRows } from '../lib/serviceFacts';
import { isOnlyOnTaskDrop } from '../lib/onlyOnTaskDrop';
import { OnlyOnTaskDropPill } from '../components/OnlyOnTaskDropPill';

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

type Detail = {
  id?: string;
  who: string;
  rating: string;
  whoMeta: string;
  tag: 'SERVICES' | 'PRODUCTS' | 'LOCAL HELP';
  /** The category the list card shows; the eyebrow uses it when there is one (B179). */
  category?: string;
  title: string;
  body: string;
  amountMinor: number;
  by: string | null;
  hasMedia: boolean;
  glyph: '▶' | '▤' | '';
  mediaPath: string | null;
  mediaKind: 'image' | 'video' | null;
  mediaSeconds: number | null;
  dur: string | null;
  /** The poster's options, as short labels (Flash Drop, Crew 1 of 3...). */
  options?: string[];
  /** From the list that opened the page: what it is and who stands behind it (see FeedRow). */
  kind?: 'request' | 'service';
  posterId?: string;
  poster?: Profile | null;
  minutes?: number;
  lat?: number | null;
  lng?: number | null;
};

const QUOTE_STEP_MINOR = 5000; // ₹50
const MIN_QUOTE_MINOR = PRICE_LIMITS.MIN_MINOR; // ₹20, the smallest offer

function tagInk(t: Theme, tag: Detail['tag']): string {
  if (tag === 'SERVICES') return t.colors.accentDeep;
  if (tag === 'PRODUCTS') return t.colors.ink;
  return t.colors.muted;
}

function isFeedRow(v: unknown): v is FeedRow {
  return !!v && typeof v === 'object' && 'title' in v && 'amountMinor' in v;
}

/**
 * A shared link to a task that does not exist or is closed (B148): a plain message and a way back, not silently Home.
 */
function TaskUnavailable() {
  const { back, go } = useNav();
  return (
    <Screen padded={false}>
      <TopBar title="Task" onBack={back} />
      <EmptyState icon="briefcase" title={TASK_UNAVAILABLE} body="It may have been closed or removed." actionLabel="Go to Home" onAction={() => go('home')} />
    </Screen>
  );
}

/**
 * A shared link whose read failed (no connection, a blocked request, a server error): the task may be live, so it says
 * it could not load and offers Try again, which reads it again and opens it (or "not available") on this same step.
 */
function TaskLoadFailed() {
  const { params, back, replace } = useNav();
  const [busy, setBusy] = useState(false);
  const taskId = typeof params.taskId === 'string' ? params.taskId : null;
  const retry = () => {
    if (!taskId || busy) return;
    setBusy(true);
    void readTaskLink(taskId, getTask, roughPlace).then((to) => {
      setBusy(false);
      if (!('loadFailed' in to.params)) replace(to.screen, { ...to.params, taskId });
    });
  };
  return (
    <Screen padded={false}>
      <TopBar title="Task" onBack={back} />
      <LoadFailed title={TASK_LOAD_FAILED} onRetry={retry} />
    </Screen>
  );
}

/**
 * Opened with only a task id (the support ticket's "About this task"): the task is read first, then this same step
 * shows it, "not available" or "couldn't load".
 */
function TaskById() {
  const { params, back, replace } = useNav();
  const taskId = typeof params.taskId === 'string' ? params.taskId : null;
  const focusOffer = params.focus === 'offer';
  useEffect(() => {
    if (!taskId) return;
    let alive = true;
    void readTaskLink(taskId, getTask, roughPlace).then((to) => {
      // An Apply or Edit offer that opened the page by id keeps asking for the offer box (task 1.32 A).
      if (alive) replace(to.screen, { ...to.params, taskId, ...(focusOffer ? { focus: 'offer' } : {}) });
    });
    return () => {
      alive = false;
    };
  }, [taskId, replace, focusOffer]);
  if (!taskId) return <TaskUnavailable />;
  return (
    <Screen padded={false}>
      <TopBar title="Task" onBack={back} />
    </Screen>
  );
}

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
  const t = useTheme();
  const { params, back, go } = useNav();
  const { mode, setMode } = useMode();
  const { flash } = useActions();
  const { userId, guest } = useAuth();
  const [busy, setBusy] = useState(false);
  const worker = mode === 'worker';
  // Wide desktop: the task on the left, the price, offer and poster on the right (components/TwoPane.tsx).
  const { twoPane: split, contentWidth } = useLayout();
  const detail: Detail = useMemo(() => {
    const row = params.row as FeedRow;
    return {
      id: row.id,
      who: row.who,
      rating: row.rating,
      whoMeta: row.whoMeta,
      tag: row.tag,
      ...(row.category ? { category: row.category } : {}),
      title: row.title,
      body: row.body,
      amountMinor: row.amountMinor,
      by: row.by,
      hasMedia: row.hasMedia,
      glyph: row.glyph,
      mediaPath: row.mediaPath,
      mediaKind: row.mediaKind,
      mediaSeconds: row.mediaSeconds,
      dur: row.dur,
      options: row.options ?? [],
      ...(row.kind ? { kind: row.kind } : {}),
      ...(row.posterId ? { posterId: row.posterId } : {}),
      ...(row.poster ? { poster: row.poster } : {}),
      ...(typeof row.minutes === 'number' ? { minutes: row.minutes } : {}),
      ...(row.lat !== undefined ? { lat: row.lat } : {}),
      ...(row.lng !== undefined ? { lng: row.lng } : {}),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.row]);
  useDocumentTitle(detail.title);

  const [quote, setQuote] = useState(detail.amountMinor);
  // A worker either accepts the posted price (the stepper stays hidden and the offer is the budget) or chooses to
  // send a counteroffer (the stepper opens at the budget). A task with no price posted can only be a quote.
  const [counterOn, setCounterOn] = useState(false);
  const counterMode = counterOn || detail.amountMinor <= 0;
  useEffect(() => {
    if (!counterOn) setQuote(detail.amountMinor);
  }, [counterOn, detail.amountMinor]);

  const realId = detail.id && /^[0-9a-f-]{36}$/i.test(detail.id) ? detail.id : null;

  const share = useShare(flash);
  const [me, setMe] = useState<Profile | null>(null);
  const [showPerson, setShowPerson] = useState(false);
  const [reporting, setReporting] = useState(false);
  // The other person: the poster of a request, the worker behind a service. Seeded from the list's row so the header is
  // complete on the first frame, then replaced by what the page reads (never blank on one open and full on the next).
  const [otherId, setOtherId] = useState<string | null>(detail.posterId ?? null);
  const [person, setPerson] = useState<{ profile: Profile | null; requestsPosted: number | null; jobsDone: number | null } | null>(
    detail.poster ? { profile: detail.poster, requestsPosted: null, jobsDone: null } : null,
  );
  // The task is gone (a closed link, a removed listing, a deleted worker): the page says so instead of the row's last words.
  const [gone, setGone] = useState(false);
  // The task as the database has it. The feed row is a summary — it carries no
  // description and, until now, the fetched task was used only for the poster
  // and then discarded, so a worker deciding whether to quote could see neither
  // the description nor the photo.
  // Why this person cannot send a new offer here, asked before the button is drawn.
  // "The task closed" or "you already sent an offer" (then the offer is fetched so it can be edited) —
  // a worker looking at his own request is redirected to the poster side instead of refused.
  const [verdict, setVerdict] = useState<{ code: 'own' | 'closed' | 'duplicate' | 'declined'; reason: string } | null>(null);
  const [myOffer, setMyOffer] = useState<Bid | null>(null);
  // Withdraw your offer (migration 328): the confirm sheet and the call in flight.
  const [withdrawAsk, setWithdrawAsk] = useState(false);
  const [inviteLive, setInviteLive] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [live, setLive] = useState<{
    body: string;
    mediaPath: string | null;
    mediaKind: 'image' | 'video' | null;
    mediaSeconds: number | null;
    /** Where the job is (rounded for strangers by the database), not where the poster lives. */
    lat: number | null;
    lng: number | null;
    /** A request someone posted, or a service someone offers. The page is drawn by this, not only by Hire/Earn. */
    kind: 'request' | 'service' | null;
    /** When it is due, when it was posted, and how it is hired (the desktop page's chips and stat strip). */
    dueAt: string | null;
    createdAt: string | null;
    auto: boolean;
    /** Still OPEN (plan 1.19 J): a passed date never hides it. */
    open: boolean;
    /** The task's flag: 'emergency' is an emergency task (the Emergency button), drawn as a red card. */
    flag: string | null;
    /** Only on TaskDrop (Unique, option 2): the server marked it from the kind it was posted from. */
    only: boolean;
    /** The job's area name (never the street). */
    place: string | null;
    /** A service's delivery time. */
    minutes: number | null;
    /** A counted price ("₹200/hr · 3 hrs"); null for a whole-task price. */
    unit: string | null;
  } | null>(null);
  const [huntTask, setHuntTask] = useState<Task | null>(null);
  // The whole task row and the address the server gave this person (task 1.34: the worker reads the poster's card).
  const [fullTask, setFullTask] = useState<Task | null>(null);
  const [fullAddress, setFullAddress] = useState<string | null>(null);

  useEffect(() => {
    // Also signed out: a shared link (/task/<id>) opens this page for anyone, and getTaskDetail and getPosterStats
    // are guest reads the server allows without an account. Without them a request showed as someone's service
    // ("Send Customer a task") to a visitor from WhatsApp (task 128).
    if (!realId) return;
    let alive = true;
    void (async () => {
      try {
        // Whether this worker may quote is asked beside the task, not after it: one round trip, not two.
        // A service takes no offers, so a service opened from a list is not asked whether this person may quote on it.
        const [mine, td, verdictNow] = await Promise.all([
          userId ? getProfile(userId) : null,
          getTaskDetail(realId),
          worker && userId && detail.kind !== 'service' ? canQuoteOn(realId, userId) : null,
        ]);
        if (!alive) return;
        setMe(mine);
        if (!td) setGone(true);
        // A City Hunt takes finds, not offers (D19); its own panel replaces the offer box.
        setHuntTask(td?.task && isHunt(td.task) ? td.task : null);
        if (td?.task && isHunt(td.task) && userId && td.task.poster_id === userId) {
          go('taskManage', { taskId: realId, title: td.task.title });
          return;
        }
        if (td?.task) {
          setFullTask(td.task);
          setFullAddress(td.address ?? null);
          const kind = td.task.media_kind;
          setLive({
            body: td.task.description ?? '',
            mediaPath: td.task.media_path ?? null,
            mediaKind: kind === 'image' || kind === 'video' ? kind : null,
            mediaSeconds: td.task.media_seconds ?? null,
            lat: td.task.loc_lat ?? null,
            lng: td.task.loc_lng ?? null,
            kind: td.task.kind === 'request' || td.task.kind === 'service' ? td.task.kind : null,
            dueAt: td.task.due_at ?? null,
            createdAt: td.task.created_at ?? null,
            auto: td.task.assignment_mode === 'auto',
            open: td.task.status === 'OPEN',
            flag: td.task.flag ?? null,
            only: isOnlyOnTaskDrop(td.task),
            place: roughPlace(td.task.loc_label),
            minutes: td.task.time_limit_minutes ?? null,
            unit: unitLine(td.task),
          });
        }
        if (verdictNow && td?.task.kind !== 'service') {
          if (!verdictNow.allowed && verdictNow.code === 'own') {
            // Not a refusal — the wrong screen. Your own request has a poster
            // side, and what you want there is the quotes it has received.
            go('compare', {
              title: td?.task.title ?? '',
              priceMinor: td?.task.benchmark_minor ?? 0,
              taskId: realId,
            });
            return;
          }
          setVerdict(verdictNow.allowed ? null : { code: verdictNow.code, reason: verdictNow.reason });
          if (!verdictNow.allowed && verdictNow.code === 'duplicate' && userId) {
            const sent = await getMyBid(realId, userId).catch(() => null);
            if (!alive) return;
            if (sent) {
              setMyOffer(sent);
              noteMyOffer(userId, realId);
            }
          }
        }
        const posterId = td?.task.poster_id;
        if (!posterId) return;
        setOtherId(posterId);
        if (td.task.kind === 'service') {
          // The worker behind a service: the profile comes with the task; what they have done comes from their public
          // stats (a poster's "requests posted" says nothing about a worker).
          setPerson((p) => ({ profile: td.poster ?? p?.profile ?? null, requestsPosted: null, jobsDone: p?.jobsDone ?? null }));
          const s = await publicProfileStats(posterId).catch(() => null);
          if (!alive) return;
          setPerson((p) => ({ profile: p?.profile ?? null, requestsPosted: null, jobsDone: s?.jobsDone ?? null }));
          return;
        }
        const stats = await getPosterStats(posterId);
        if (!alive) return;
        setPerson({ profile: stats.profile, requestsPosted: stats.requestsPosted, jobsDone: null });
      } catch {
        /* leave the row's own words in place */
      }
    })();
    return () => {
      alive = false;
    };
    // `detail.kind` is the row's, fixed for this page (it is keyed by the task).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [realId, userId, guest, worker, go]);

  const body = live?.body || detail.body;
  // An emergency task: the feed row says so until the task is read, then the task itself does.
  const isNow = live ? isNowTask(live) : (params.row as { meta?: string } | undefined)?.meta === 'Emergency';
  const mediaPath = live ? live.mediaPath : detail.mediaPath;
  const mediaKind = live ? live.mediaKind : detail.mediaKind;
  const mediaSeconds = live ? live.mediaSeconds : detail.mediaSeconds;
  // A request carries the poster's budget; a service listing carries the worker's rate.
  // Drawn by the task's kind (the list's row says it on the first frame, the task itself after): in Hire mode someone's
  // request still shows its budget, not a rate, and in Earn mode a service is still a service, not a request.
  const view = taskPageView(mode, live?.kind ?? detail.kind);
  const isService = !view.asRequest;
  // An open task with no date, or whose date passed: the server switches it to no fixed date within
  // 15 minutes (plan 1.19 J and K), so it reads the same either way. A service has no date at all: it delivers in a time.
  const noDate = !isService && !!live && live.open && (!live.dueAt || new Date(live.dueAt).getTime() <= Date.now());
  const shownBy = isService ? null : noDate ? 'No fixed date' : detail.by;

  const priceLabel = huntTask ? 'REWARD FOR THE FINDER' : view.asRequest ? 'BUDGET' : 'THEIR RATE';
  // A service's price is optional (owner, 1 Dec 2026): none reads "Ask for a price", never ₹0; one reads "From ₹450".
  const noPrice = (live?.kind ?? detail.kind) !== 'request' && !huntTask && servicePriceMinor(detail.amountMinor) === null;
  const priceText = noPrice ? ASK_FOR_PRICE : isService ? (fromRate(detail.amountMinor, formatINR) ?? ASK_FOR_PRICE) : formatINR(detail.amountMinor);
  const delta = quote - detail.amountMinor;
  // W2-11 / W3-11: an offer outside the limits gets the post flow's plain words, and what was typed is kept as typed.
  const quoteNote = priceNote(quote / 100);
  const underMin = quoteNote !== null;
  const deltaText = quoteNote
    ? quoteNote
    : delta === 0 ? 'same as asked' : delta > 0 ? `+${formatINR(delta)} above` : `−${formatINR(-delta)} below`;
  const deltaColor = underMin ? t.colors.signalDeep : delta === 0 ? t.colors.muted : delta > 0 ? t.colors.goldInk : t.colors.accentDeep;

  // The other person, as read from the profile: a request's poster is judged by their poster record, a service's worker by
  // their worker one. The two are never mixed (a worker's page said "1 request posted").
  const prof = person?.profile ?? null;
  const other = prof
    ? {
        name: prof.display_name || (isService ? 'This worker' : 'Customer'),
        username: prof.username ?? null,
        rating: Number((isService ? prof.worker_rating_avg : prof.poster_rating_avg) ?? 0),
        ratingCount: (isService ? prof.worker_rating_count : prof.poster_rating_count) ?? 0,
        locLabel: roughPlace(prof.loc_label),
        lastSeen: prof.last_seen_at ?? null,
      }
    : null;
  // Whether the worker's profile could not be read at all once the task was: a removed worker, so the page says so.
  const workerGone = isService && person !== null && prof === null && (live !== null || gone);

  const recordLabel = isService ? 'Tasks done' : 'Tasks posted';
  const requests = person?.requestsPosted ?? null;
  // For the person sheet, which shows the rating (or "No reviews yet") itself.
  const posterRecord = other && requests !== null ? requests + (requests === 1 ? ' task posted' : ' tasks posted') : null;
  const serviceRows = serviceFactRows({
    priceMinor: detail.amountMinor,
    minutes: live?.minutes ?? detail.minutes ?? null,
    area: live?.place ?? other?.locLabel ?? null,
    remote: live ? live.lat === null : detail.lat === null,
    distance: serviceDistance(
      { lat: me?.loc_lat ?? null, lng: me?.loc_lng ?? null },
      // The listing's own pin (rounded to about a kilometre by the database), the same source on every open.
      { lat: live ? live.lat : (detail.lat ?? null), lng: live ? live.lng : (detail.lng ?? null) },
    ),
    jobsDone: person?.jobsDone ?? null,
    ratingAvg: other?.rating ?? null,
    ratingCount: other?.ratingCount ?? null,
    lastSeenLabel: other ? presenceOf(other.lastSeen).label : null,
  });
  // The jobs line is the worker's record in the header sheet and the desktop card.
  // Under the "Tasks posted" label the row is only the number (the rating is beside the name above).
  const recordValue = isService
    ? (serviceRows.find((r) => r.label === 'Tasks done')?.value ?? null)
    : posterRecord && other
      ? `${requests}${other.ratingCount > 0 ? '' : ' · no reviews yet'}`
      : null;

  // Never claim "nearby" when neither side has shared a location: the row is then left out, not "Not shared".
  const distanceValue: string | null =
    formatDistance(
      distanceKm(
        { lat: me?.loc_lat ?? null, lng: me?.loc_lng ?? null },
        // Only the job's own place, never the poster's saved home (it said "2368 km" for a job round the
        // corner when the poster's profile was elsewhere; task 1.21 row A: a task is where the work is).
        { lat: live?.lat ?? null, lng: live?.lng ?? null },
      ),
    ) ??
    (live && live.lat === null ? 'Remote / online' : null);

  // Identity in the header comes from the same loaded profile as the rows
  // below, so the two can never disagree.
  const displayName = other?.name ?? (isService && detail.who === 'Customer' ? 'This worker' : detail.who);
  const ratingText = other
    ? other.ratingCount > 0
      ? '★ ' + other.rating.toFixed(1)
      : null
    : !isService && detail.rating && detail.rating !== '—' && detail.rating !== 'new'
      ? '★ ' + detail.rating
      : null;
  const displayMeta = isService
    ? [other?.username ? '@' + other.username : null, live?.place ?? other?.locLabel ?? null].filter(Boolean).join(' · ')
    : (other?.locLabel ?? detail.whoMeta);
  const detailRows: { label: string; value: string }[] = isService
    ? serviceRows
    : [
        ...(recordValue ? [{ label: recordLabel, value: recordValue }] : []),
        // The emergency card already says how far it is.
        ...(distanceValue && !isNow ? [{ label: 'Distance', value: distanceValue }] : []),
      ];

  // Task 1.34 (owner 6 Dec 2026): a worker on a request reads the same task card the customer sees, with the offer box
  // under it. Services, City Hunts, emergency tasks and Hire mode keep their own cards.
  const sameCard = worker && view.asRequest && !huntTask && !isNow;

  // Asking for the posted price is an offer; asking for a different one is a
  // counteroffer, and the button says which, so nobody wonders what it sends.
  const countering = quote !== detail.amountMinor;
  // A worker chooses price only, or a price with a short proposal. The button
  // always says what it sends, with the amount.
  const [withProposal, setWithProposal] = useState(false);
  const [proposal, setProposal] = useState('');
  const proposalShort = withProposal && proposal.trim().length < 10;
  // When the worker can finish (plan 1.19 J and K, owner note 26 Nov): on a no-date task a date or a number
  // of hours; on a dated task "That works" or "Ask for more time". If the customer accepts an offer with a
  // date, the task takes it (migration 216).
  const [timing, setTiming] = useState<OfferTiming | null>(null);
  const shownTiming = timing ?? initialTiming(noDate);
  const [finishPicker, setFinishPicker] = useState(false);
  // W2-2: a phone number or email in the proposal is refused as it is typed, as in a post or the bio (the
  // server refuses it too).
  const proposalIssue = withProposal ? findContactIssue(proposal) : null;
  const cta = `${countering ? 'Send counteroffer' : 'Send offer'}${withProposal ? ' with proposal' : ''} · ${formatINR(quote)}`;

  // The detailed bid: a proposal, hours and a delivery date on top of the
  // price. Same placeBid underneath, so the same checks apply.
  const [bidTask, setBidTask] = useState<Task | null>(null);
  // Both offer forms end here: the same "Offer sent" sheet (review B6).
  const [sentOffer, setSentOffer] = useState<OfferSent | null>(null);
  // Bumped when this worker sends or edits their offer, so "Offers on this task" shows it straight away.
  const [offersKey, setOffersKey] = useState(0);
  const openBid = async () => {
    if (!realId) return;
    const task = await getTask(realId).catch(() => null);
    if (!task) return flash('This task is no longer available');
    setBidTask(task);
  };


  // Every offer asks first, as the task cards do (useQuickOffer): the customer can hire on it without asking again (1.40 A).
  const [offerAsk, setOfferAsk] = useState(false);
  const { commission } = useFees();
  const onSendPress = () => void sendQuote(false);
  const sendQuote = async (confirmed = true) => {
    if (busy) return;
    if (worker) {
      if (!realId) return;
      if (guest) return needAccount('offer', () => void sendQuote(false));
      if (!userId) return flash('Sign in to send an offer');
      if (quoteNote) return flash(quoteNote);
      if (proposalShort) return flash('Tell the customer a little about how you will do it');
      if (proposalIssue) return flash(offerIssueMessage(proposalIssue));
      // A choice made while the task had a date keeps no meaning once it has none (and the other way round).
      const pick = timing && (noDate ? timing.mode === 'date' || timing.mode === 'hours' : timing.mode === 'keep' || timing.mode === 'more') ? timing : initialTiming(noDate);
      const timed = timingFields(pick, noDate ? null : (live?.dueAt ?? null), Date.now());
      if ('error' in timed) return flash(timed.error);
      if (!confirmed) {
        setOfferAsk(true);
        return;
      }
      const lines = [...(withProposal ? [maskContacts(proposal.trim()).text] : []), ...timed.lines];
      setBusy(true);
      try {
        const bid = await placeBid({
          mayHire: Boolean(live?.auto) && quote <= detail.amountMinor,
          taskId: realId,
          workerId: userId,
          priceMinor: quote,
          timeLimitMinutes: timed.timeLimitMinutes ?? 240,
          ...(lines.length ? { message: lines.join('\n') } : null),
          ...(timed.proposedDueAt ? { proposedDueAt: timed.proposedDueAt } : null),
        });
        noteMyOffer(userId, realId);
        setOffersKey((k) => k + 1);
        setSentOffer({ priceMinor: quote, poster: displayName, counter: countering, autoHire: bid.autoHire });
      } catch (e) {
        // placeBid already turns a policy refusal into a sentence. Whatever it
        // is, it also means the quote box should not still be offered.
        if (isNeedsAccount(e)) return;
        if (isDuplicateOfferError(e)) {
          // One offer per task: show the sent offer with an Edit button instead of a raw error.
          const sent = await getMyBid(realId, userId).catch(() => null);
          if (sent) setMyOffer(sent);
          setVerdict({ code: 'duplicate', reason: OFFER_COPY.edit.note });
          return;
        }
        const msg = e instanceof Error ? e.message : 'Could not send the offer';
        setVerdict({ code: 'closed', reason: msg });
        flash(msg);
      } finally {
        setBusy(false);
      }
    }
  };

  // Reverse direction: the customer asks this worker to do a task of their own. It starts a new request with
  // the worker named first, so the same person can be sent many tasks (each is its own request).
  const sendThemATask = () => {
    if (!otherId) return flash('Try again in a moment');
    if (!other) return flash('This worker is not available right now');
    // The New task box opens empty: the poster says what they need, not what the worker offers. The worker stays the one
    // to notify ("Also notify ..." is on at Extras), and the listing's category and a placeholder naming them go with it.
    go('aiPost', { ...sendTaskParams({ id: otherId, name: displayName }, { service: shortService(detail.title, ''), category: detail.category }) });
  };

  // The poster looking at their own task can write to support about it (the contact page links the task).
  const ownerIsMe = Boolean(userId && otherId && otherId === userId);
  const ownTask = Boolean(realId && ownerIsMe);
  const getHelp = () => go('contact', { taskId: realId, taskTitle: detail.title, topic: 'task' });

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
  const titleInPage = phone ? !titleInHeader : detail.title.length > 56;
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
          <RNText style={tx('800', 25, t.colors.ink, { letterSpacing: -0.7, marginTop: 8, lineHeight: 30 })}>{detail.title}</RNText>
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
          {titleInPage ? <RNText style={tx('800', 20, t.colors.ink, { letterSpacing: -0.5, lineHeight: 26 })}>{detail.title}</RNText> : null}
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
  const offerPanel = huntTask ? (
          <View style={offerGap}>
            <HuntFinderPanel task={huntTask} />
          </View>
        ) : worker && verdict ? (
          /* Say why instead of showing a price box that cannot be sent. The
             reasons — closed, already sent an offer — each leave the person
             somewhere different to go next. */
          <Card style={offerGap}>
            {/* Closed or accepted: the sentence below says it, so no caption over it. */}
            {verdict.code === 'duplicate' && !myOffer?.is_locked ? (
              <RNText style={tx('600', 13, t.colors.muted, { marginBottom: 8 })}>OFFER SENT</RNText>
            ) : null}
            <RNText style={tx('600', 15, t.colors.ink, { lineHeight: 22 })}>
              {verdict.code === 'duplicate'
                ? myOffer?.is_locked
                  ? OFFER_COPY.accepted.note
                  : myOffer
                    ? // Your price is your own row ("You") in Offers on this task when that list is on the page.
                      `${offersBoard ? '' : `Your offer: ${formatINR(myOffer.price_minor)}. `}You can change the price, message, hours or date until the customer picks someone.`
                    : verdict.reason
                : verdict.reason}
            </RNText>
            {verdict.code === 'duplicate' && myOffer?.is_locked ? null : (
              <Button
                label={verdict.code === 'duplicate' ? OFFER_COPY.edit.button! : OFFER_COPY.closed.button!}
                onPress={() => (verdict.code === 'duplicate' ? void openBid() : go('explore'))}
                style={{ marginTop: t.spacing.lg }}
              />
            )}
            {/* The server keeps the offer of someone hired here before, and one with a live invite. */}
            {verdict.code === 'duplicate' && !myOffer?.is_locked && !myOffer?.once_hired && !inviteLive ? (
              <>
                <Button
                  label="Withdraw offer"
                  variant="ghost"
                  onPress={() => setWithdrawAsk(true)}
                  style={{ marginTop: t.spacing.sm, borderWidth: 1.5, borderColor: t.colors.signalDeep }}
                />
                <ConfirmDialog
                  visible={withdrawAsk}
                  {...withdrawOfferWords(displayName)}
                  busy={withdrawing}
                  onConfirm={() => void doWithdraw()}
                  onCancel={() => setWithdrawAsk(false)}
                />
              </>
            ) : null}
          </Card>
        ) : view.panel === 'switchToEarn' ? (
          /* Hire mode on someone's request: it is their ask, not a service. Offers are sent from Earn mode. */
          <Card style={offerGap}>
            <RNText style={tx('700', 11, t.colors.muted, { marginBottom: 10, letterSpacing: 1.2 })}>
              {otherId && otherId === userId ? 'YOUR TASK' : 'SEND AN OFFER'}
            </RNText>
            <RNText style={tx('600', 15, t.colors.ink, { lineHeight: 22 })}>
              {otherId && otherId === userId
                ? 'This is your own task.'
                : `${displayName} is asking for help with this. Switch to Earn to send an offer.`}
            </RNText>
          </Card>
        ) : isService && ownerIsMe ? (
          /* Your own listing, in either mode: nothing to send yourself; what you can do is change it. */
          <Card style={offerGap}>
            <RNText style={tx('700', 11, t.colors.muted, { marginBottom: 10, letterSpacing: 1.2 })}>YOUR SERVICE</RNText>
            <RNText style={tx('600', 15, t.colors.ink, { lineHeight: 22 })}>This is your own service. People who find it can send you a task.</RNText>
            {realId ? <Button label="Edit this service" onPress={() => go('listing', { taskId: realId })} style={{ marginTop: t.spacing.lg }} /> : null}
          </Card>
        ) : workerGone ? (
          /* The worker behind the listing is gone (removed, or their profile cannot be read): no button to send to nobody. */
          <Card style={offerGap}>
            <RNText style={tx('700', 11, t.colors.muted, { marginBottom: 10, letterSpacing: 1.2 })}>NOT AVAILABLE</RNText>
            <RNText style={tx('600', 15, t.colors.ink, { lineHeight: 22 })}>This worker is not available right now, so you cannot send them a task. Post it for everyone instead.</RNText>
            <Button label="Post a task" onPress={() => go('aiPost')} style={{ marginTop: t.spacing.lg }} />
          </Card>
        ) : view.panel === 'switchToHire' ? (
          /* Earn mode on a worker's service: a service takes no offers. Sending them a task is the Hire side. */
          <Card style={offerGap}>
            <RNText style={tx('700', 11, t.colors.muted, { marginBottom: 10, letterSpacing: 1.2 })}>SEND THEM A TASK</RNText>
            <RNText style={tx('600', 15, t.colors.ink, { lineHeight: 22 })}>
              {`This is ${displayName}'s service. Switch to Hire to send them a task.`}
            </RNText>
            <Button
              label="Switch to Hire"
              onPress={() => {
                setMode('poster');
              }}
              style={{ marginTop: t.spacing.lg }}
            />
          </Card>
        ) : view.panel === 'sendTask' ? (
          /* Reverse direction: a customer looking at a worker's service. They do not "send an offer" to a
             listing; they post their own task (open to everyone) and the worker is notified with its link. */
          <Card style={offerGap}>
            <RNText style={tx('700', 11, t.colors.muted, { marginBottom: 10, letterSpacing: 1.2 })}>SEND THEM A TASK</RNText>
            <RNText style={tx('600', 15, t.colors.ink, { lineHeight: 22 })}>
              {`Want ${displayName} to do this? Post your task. It is open to everyone, and ${displayName} gets a notification with the link. You can send them more than one task.`}
            </RNText>
            <Button label={`Send ${displayName} a task`} onPress={sendThemATask} style={{ marginTop: t.spacing.lg }} />
          </Card>
        ) : (
        <Card style={offerGap}>
          <RNText style={tx('700', 11, t.colors.muted, { marginBottom: 10, letterSpacing: 1.2 })}>
            {countering ? 'YOUR COUNTEROFFER' : 'YOUR OFFER'}
          </RNText>
          {worker && detail.amountMinor > 0 ? (
            <View style={{ gap: 8, marginBottom: 14 }}>
              {([
                [`Accept ${formatINR(detail.amountMinor)}`, false],
                ['Send a counteroffer', true],
              ] as const).map(([label, on]) => {
                const picked = counterOn === on;
                return (
                  <Pressable
                    key={label}
                    onPress={() => {
                      setCounterOn(on);
                      if (!on) setQuote(detail.amountMinor);
                    }}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: picked, checked: picked }}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      minHeight: 48,
                      paddingHorizontal: 14,
                      borderRadius: 14,
                      borderWidth: 1.5,
                      borderColor: picked ? t.colors.accent : t.colors.line,
                      backgroundColor: picked ? t.colors.accentSoft : t.colors.surface,
                      opacity: pressed ? 0.85 : 1,
                    })}
                  >
                    <View
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: 999,
                        borderWidth: 2,
                        borderColor: picked ? t.colors.accent : t.colors.line,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {picked ? <View style={{ width: 10, height: 10, borderRadius: 999, backgroundColor: t.colors.accent }} /> : null}
                    </View>
                    <RNText style={tx('700', 14.5, picked ? t.colors.accentDeep : t.colors.ink, { flex: 1 })}>{label}</RNText>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          {worker && realId ? (
            <View style={{ flexDirection: 'row', backgroundColor: t.colors.surface2, borderRadius: 14, padding: 4, gap: 4, marginBottom: 14 }}>
              {([['Price only', false], ['Price + proposal', true]] as const).map(([label, on]) => (
                <Pressable
                  key={label}
                  onPress={() => setWithProposal(on)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: withProposal === on }}
                  style={{
                    flex: 1,
                    height: 40,
                    borderRadius: 11,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: withProposal === on ? t.colors.surface : 'transparent',
                    borderWidth: withProposal === on ? 1 : 0,
                    borderColor: t.colors.line,
                  }}
                >
                  <RNText style={tx('700', 13.5, withProposal === on ? t.colors.ink : t.colors.muted)}>{label}</RNText>
                </Pressable>
              ))}
            </View>
          ) : null}
          {/* Accepting the posted price: the "Accept" choice above already names it. */}
          {worker && !counterMode ? null : (
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Pressable
              onPress={() => setQuote((q) => Math.max(MIN_QUOTE_MINOR, q - QUOTE_STEP_MINOR))}
              accessibilityRole="button"
              accessibilityLabel="Lower your offer"
              style={({ pressed }) => ({
                width: 40,
                height: 40,
                borderRadius: 999,
                borderWidth: 1.5,
                borderColor: t.colors.line,
                backgroundColor: t.colors.surface,
                alignItems: 'center',
                justifyContent: 'center',
                transform: [{ scale: pressed ? 0.92 : 1 }],
              })}
            >
              <Icon name="minus" size={18} color={t.colors.ink} strokeWidth={2.2} />
            </Pressable>

            <View style={{ flex: 1, alignItems: 'center' }}>
              <AmountField
                rupees={quote > 0 ? Math.round(quote / 100) : null}
                onChangeRupees={(r) => setQuote((r ?? 0) * 100)}
                min={0}
                style={tx('800', 34, t.colors.ink, { letterSpacing: -0.8 })}
              />
              <RNText style={tx('500', 12, deltaColor, { marginTop: 2 })}>{deltaText}</RNText>
            </View>

            <Pressable
              onPress={() => setQuote((q) => q + QUOTE_STEP_MINOR)}
              accessibilityRole="button"
              accessibilityLabel="Raise your offer"
              style={({ pressed }) => ({
                width: 40,
                height: 40,
                borderRadius: 999,
                borderWidth: 1.5,
                borderColor: t.colors.line,
                backgroundColor: t.colors.surface,
                alignItems: 'center',
                justifyContent: 'center',
                transform: [{ scale: pressed ? 0.92 : 1 }],
              })}
            >
              <Icon name="plus" size={18} color={t.colors.ink} strokeWidth={2.2} />
            </Pressable>
          </View>
          )}


          {worker && withProposal ? (
            <View style={{ marginTop: t.spacing.lg }}>
              <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2, marginBottom: 6 })}>YOUR PROPOSAL</RNText>
              <View style={{ borderWidth: 1.5, borderColor: t.colors.accentBorder, backgroundColor: t.colors.surface, borderRadius: 14, padding: 12 }}>
                <TextInput
                  value={proposal}
                  onChangeText={setProposal}
                  multiline
                  maxLength={500}
                  placeholder="Say how you will do it and when you can start"
                  placeholderTextColor={t.colors.muted}
                  accessibilityLabel="Your proposal"
                  style={tx('400', 14, t.colors.ink, {
                    minHeight: 96,
                    padding: 0,
                    textAlignVertical: 'top',
                    lineHeight: 20,
                    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
                  })}
                />
                <RNText style={tx('400', 11.5, t.colors.muted, { alignSelf: 'flex-end', marginTop: 4 })}>{proposal.length} / 500</RNText>
              </View>
              {proposalIssue ? (
                <RNText accessibilityRole="alert" style={tx('600', 12, t.colors.signalDeep, { marginTop: 6, lineHeight: 17 })}>
                  {offerIssueMessage(proposalIssue)}
                </RNText>
              ) : null}
            </View>
          ) : (
            // With the offers list on the page, the line over the button says who sees what: not twice.
            worker && realId && !boardOn ? (
              <RNText style={tx('400', 13, t.colors.muted, { marginTop: 14, textAlign: 'center' })}>
                Quick. The customer sees your price and your profile.
              </RNText>
            ) : null
          )}

          {worker && realId && (noDate || live?.dueAt) ? (
            <View style={{ marginTop: t.spacing.lg }}>
              <OfferTimingPicker
                caps
                noDate={noDate}
                taskDueAt={noDate ? null : (live?.dueAt ?? null)}
                value={shownTiming}
                onChange={setTiming}
                onPickDate={() => setFinishPicker(true)}
              />
            </View>
          ) : null}

          {worker && realId ? (
            /* Other workers see the offers on an open task (V08b, migration 324): say what they see before it is sent. */
            <RNText style={tx('500', 12, t.colors.muted, { marginTop: t.spacing.lg, textAlign: 'center', lineHeight: 17 })}>
              Other workers can see your name, rating and price. Your message goes only to the customer.
            </RNText>
          ) : null}
          <Button
            label={busy ? 'Sending…' : cta}
            disabled={busy || proposalShort || proposalIssue !== null || (worker && underMin)}
            onPress={onSendPress}
            style={{ marginTop: t.spacing.lg }}
          />
          <RNText style={tx('500', 12, t.colors.muted, { marginTop: 10, textAlign: 'center' })}>
            One offer per task. You can edit it later.
          </RNText>
        </Card>
        );

  const sheets = (
      <>
      <ConfirmDialog
        visible={offerAsk}
        {...sendOfferWords({
          counter: countering,
          message: countering ? `${formatINR(quote)} to ${displayName} (their budget is ${formatINR(detail.amountMinor)}).` : `${formatINR(quote)} to ${displayName}.`,
          net: formatINR(Math.round(quote * (1 - commission))),
          commission,
          auto: Boolean(live?.auto) && quote <= detail.amountMinor,
          sendLabel: `Send ${formatINR(quote)}`,
        })}
        onConfirm={() => {
          setOfferAsk(false);
          void sendQuote(true);
        }}
        onCancel={() => setOfferAsk(false)}
      />
      <BidSheet
        task={bidTask}
        visible={bidTask !== null}
        inviteLive={inviteLive}
        onClose={() => setBidTask(null)}
        quietSent
        onPlaced={(info) => {
          // An edit changes the price: refresh the "Your offer" card so it never shows the old one.
          if (realId && userId) void getMyBid(realId, userId).then((b) => b && setMyOffer(b)).catch(() => {});
          setOffersKey((k) => k + 1);
          if (info?.created) setSentOffer({ priceMinor: info.priceMinor, poster: displayName, counter: info.counter, autoHire: info.autoHire });
          else go('myTasks');
        }}
      />
      <OfferSentSheet
        sent={sentOffer}
        onClose={() => setSentOffer(null)}
        onSeeIt={() => {
          setSentOffer(null);
          go('myTasks', workTabParams('sent'));
        }}
      />
      <DateTimeSheet
        visible={finishPicker}
        title="When can you finish it?"
        subtitle={shownTiming.mode === 'more' ? 'Pick a date after the customer’s date. They see it on your offer.' : 'The customer sees this on your offer.'}
        confirmLabel="Set finish date"
        initial={shownTiming.finishBy ?? undefined}
        onCancel={() => setFinishPicker(false)}
        onConfirm={(d) => { setFinishPicker(false); setTiming({ ...shownTiming, finishBy: d }); }}
      />
      <ReportSheet
        visible={reporting}
        onClose={() => setReporting(false)}
        targetType="task"
        targetId={realId}
        personId={otherId && otherId !== userId ? otherId : null}
        personName={other?.name}
      />
      <ShareSheet visible={share.open} item={share.item} onClose={share.close} flash={flash} />

      <PersonSheet
        visible={showPerson}
        onClose={() => setShowPerson(false)}
        userId={otherId}
        name={displayName}
        meta={[isService ? recordValue : posterRecord, displayMeta].filter(Boolean).join(' · ') || displayMeta}
        rating={other?.rating ?? 0}
        ratingCount={other?.ratingCount ?? 0}
        // A worker is looking at whoever posted the task, and vice versa.
        role={view.asRequest ? 'poster' : 'worker'}
      />
      </>
  );

  // Desktop cards: the task (title card, details) on the left, the price, offer and poster on the right.
  const deskLeft = (top: number) => (
    <View style={{ paddingTop: top, gap: 16 }}>
      {sameCardBlock ? (
        <View testID="task-card">{sameCardBlock}</View>
      ) : (
        <>
          <View style={deskCard}>
            {titleBlock}
            {optionsRow}
          </View>
          <View style={{ ...deskCard, paddingVertical: 8 }}>{detailRowsBlock}</View>
        </>
      )}
      {questionsBlock}
      {offersBoard}
    </View>
  );
  const deskRight = (top: number) => (
    <View style={{ paddingTop: top, gap: 16 }}>
      {priceRow && !sameCardBlock ? <View style={{ ...deskCard, paddingVertical: 0 }}>{priceRow}</View> : null}
      {inviteCard}
      {offerPanel}
      <View style={{ ...deskCard, padding: 18 }}>{posterCard}</View>
    </View>
  );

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
