import { useEffect, useMemo, useState } from 'react';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { isNowTask } from '../../lib/nowTask';
import { unitLine } from '../../lib/priceUnit';
import { findContactIssue, maskContacts, offerIssueMessage } from '../../lib/mask';
import { formatINR } from '../../components/ui';
import { useTheme } from '../../providers/ThemeProvider';
import { useNav } from '../../providers/NavProvider';
import { useMode } from '../../providers/ModeProvider';
import { useActions } from '../../providers/AppStateProvider';
import { useAuth } from '../../providers/AuthProvider';
import { isNeedsAccount, needAccount } from '../../lib/guest';
import { placeBid, canQuoteOn, getTaskDetail, getPosterStats, getProfile, getTask, getMyBid, type Bid, type Profile, type Task } from '../../data/api';
import { distanceKm, formatDistance } from '@taskdrop/rules';
import { priceNote } from '../../lib/limits';
import { useShare } from '../../components/ShareSheet';
import { FeedRow } from '../HomeScreen';
import { type OfferSent } from '../../components/OfferSentSheet';
import { useFees } from '../../lib/useFees';
import { initialTiming, timingFields, type OfferTiming } from '../../lib/offerTiming';
import { roughPlace } from '../../lib/place';
import { isHunt } from '../../lib/hunt';
import { OFFER_COPY, isDuplicateOfferError } from '../../lib/offerState';
import { taskPageView } from '../../lib/taskView';
import { noteMyOffer } from '../../lib/useMyOffers';
import { useLayout } from '../../lib/layout';
import { ASK_FOR_PRICE, servicePriceMinor, shortService } from '../../lib/serviceWords';
import { presenceOf } from '../../lib/presence';
import { publicProfileStats } from '../../data/extras';
import { fromRate, sendTaskParams, serviceDistance, serviceFactRows } from '../../lib/serviceFacts';
import { isOnlyOnTaskDrop } from '../../lib/onlyOnTaskDrop';
import { Detail } from './types';
import { currentPriceMinor } from '../../lib/currentPrice';
import { measureFrom } from '../../lib/reachPoint';

export function useTaskDetailState() {
  const t = useTheme();
  const { params, back, go } = useNav();
  const { mode, setMode } = useMode();
  const { flash } = useActions();
  const { userId, guest } = useAuth();
  const [busy, setBusy] = useState(false);
  const worker = mode === 'worker';
  // Wide desktop: the task on the left, the price, offer and poster on the right (components/TwoPane.tsx).
  const { twoPane: split, contentWidth } = useLayout();
  // The whole task row and the address the server gave this person (task 1.34: the worker reads the poster's card).
  const [fullTask, setFullTask] = useState<Task | null>(null);
  const listDetail: Detail = useMemo(() => {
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
  // H86: the price is the task's current read; the list price stands only until the read arrives.
  const detail: Detail = useMemo(
    () => ({ ...listDetail, amountMinor: currentPriceMinor(listDetail.amountMinor, fullTask) }),
    [listDetail, fullTask],
  );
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
        // The same point the list measures from (picked place, else GPS, else saved area), so one task says one km.
        measureFrom({ lat: me?.loc_lat ?? null, lng: me?.loc_lng ?? null }),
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

  return { t, params, back, go, mode, setMode, flash, userId, guest, busy, setBusy, worker, split, contentWidth, detail, quote, setQuote, counterOn, setCounterOn, counterMode, realId, share, me, setMe, showPerson, setShowPerson, reporting, setReporting, otherId, setOtherId, person, setPerson, gone, setGone, verdict, setVerdict, myOffer, setMyOffer, withdrawAsk, setWithdrawAsk, inviteLive, setInviteLive, withdrawing, setWithdrawing, live, setLive, huntTask, setHuntTask, fullTask, setFullTask, fullAddress, setFullAddress, body, isNow, mediaPath, mediaKind, mediaSeconds, view, isService, noDate, shownBy, priceLabel, noPrice, priceText, delta, quoteNote, underMin, deltaText, deltaColor, prof, other, workerGone, recordLabel, requests, posterRecord, serviceRows, recordValue, distanceValue, displayName, ratingText, displayMeta, detailRows, sameCard, countering, withProposal, setWithProposal, proposal, setProposal, proposalShort, timing, setTiming, shownTiming, finishPicker, setFinishPicker, proposalIssue, cta, bidTask, setBidTask, sentOffer, setSentOffer, offersKey, setOffersKey, openBid, offerAsk, setOfferAsk, commission, onSendPress, sendQuote, sendThemATask, ownerIsMe, ownTask, getHelp };
}
