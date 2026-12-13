import { useCallback, useEffect, useRef, useState } from 'react';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { type ScrollViewInstance, type ViewInstance } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { useFocusTick, useNav } from '../../providers/NavProvider';
import { useAuth } from '../../providers/AuthProvider';
import { noteOffersSeen } from '../../lib/seenOffersStore';
import { workersNear, listDisputeReasons } from '../../data/extras';
import { useShare } from '../../components/ShareSheet';
import { countToldHelpers, TOLD_LIMIT, TOLD_RADIUS_KM, type ToldHelpers } from '../../lib/toldHelpers';
import { useApp } from '../../providers/AppStateProvider';
import { getTaskDetail, listBidsForTask, getTaskInvites, type TaskInvites, myTaskPeople, type Bid, type Profile, type TaskDetail, declineOffer, listProofs, type Proof } from '../../data/api';
import { useLayout } from '../../lib/layout';
import { useFees } from '../../lib/useFees';
import { reportError } from '../../lib/errors';
import { useRunningPromotions } from '../../lib/useRunningPromotions';
import { type ReportInfo } from '../../components/TaskProgressCards';
import { createDeclineQueue, type DeclineQueue } from '../../lib/declineQueue';
import { QuoteFilter, REPORT_STATUSES } from './shared';

export function useTaskManageState() {
  const fees = useFees();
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
    if (!taskId) return setInvites(null);
    let live = true;
    void getTaskInvites(taskId)
      .then((r) => live && setInvites(r))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [taskId, focusTick]);

  // Only the newest read is shown: a slow answer for an older request must not land over a newer one.
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const my = ++loadSeq.current;
    if (!taskId) return setDetail(null);
    // Both or neither: an offers list that quietly failed would read as "no offers yet".
    const [d, b, mine] = await Promise.all([
      getTaskDetail(taskId),
      listBidsForTask(taskId),
      // Only a nicety for the page: a failed read just keeps "Rate the worker" (the server refuses a repeat).
      myTaskPeople([taskId]).catch(() => []),
    ]);
    if (my !== loadSeq.current) return;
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

  return { fees, t, twoPane, desktop, params, back, go, flash, celebrate, setOpenTask, taskId, justPosted, userId, detail, setDetail, myRating, setMyRating, focusTick, bids, setBids, folded, setFolded, declineQ, declineAsk, setDeclineAsk, tab, setTab, share, told, setTold, menu, setMenu, closing, setClosing, keepIt, setKeepIt, topUp, setTopUp, confirmClose, setConfirmClose, promoted, scrollRef, promoteRef, promoteFlash, setPromoteFlash, wantsPromote, ready, dateOpen, setDateOpen, reporting, setReporting, refreshing, setRefreshing, loadFailed, setLoadFailed, quoteFilter, setQuoteFilter, selecting, setSelecting, reportingOffer, setReportingOffer, locking, setLocking, inviteMode, setInviteMode, picked, setPicked, inviting, setInviting, invites, setInvites, load, openTask, toldFor, toldId, toldLat, toldLng, toldCategory, reportStatus, reportFor, report, setReport, lastProof, setLastProof, refresh };
}
