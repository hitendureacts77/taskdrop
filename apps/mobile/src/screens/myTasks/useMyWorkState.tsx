import { successPercent } from '../../lib/taskStatusText';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl } from 'react-native';
import { useUnsaveConfirm } from '../../components/UnsaveConfirm';
import { useTheme } from '../../providers/ThemeProvider';
import { useNav, useFocusTick } from '../../providers/NavProvider';
import { useFees } from '../../lib/useFees';
import { useApp } from '../../providers/AppStateProvider';
import { useAuth } from '../../providers/AuthProvider';
import { listGuestSaves, loadGuestSavedTasks, setGuestSaved } from '../../lib/guestSaves';
import { attachPosters, getTask, listMyAssignments, listMyBids, listMyTasks, myPastCounts, myStats, type MyStats, type Profile, type Task, type TaskWithPoster } from '../../data/api';
import { listNotifications, listSavedTasks, listSavedTaskIds, setSaved } from '../../data/extras';
import { workerLists, type NoticeLite } from '../../lib/offerResults';
import { resultChipFromParam, workTabFromParam, workTabIndex, type ResultChipKey } from '../../lib/workTabs';
import { mergeById, nearEnd } from '../../lib/pagedPast';
import { usePaged } from '../../lib/usePaged';
import { openRow, workerRows, type ViewRow } from '../../lib/taskRows';
import { customerShown, workerNeeds, type Need } from '../../lib/myTasksBoard';
import { type LeavingJob } from '../../components/LeaveJobDialog';
import { useMyOffers } from '../../lib/useMyOffers';
import { useLayout } from '../../lib/layout';
import { useDesktopHeaderPortal } from '../../components/pageHeader';
import { HeaderButton } from '../../components/myTasks/bits';
import { DESK_PAGE, WORKER_TABS, TAB } from './shared';

export function useMyWorkState() {
  const t = useTheme();
  // Desktop: the Needs you now card and a table; elsewhere the phone layout (board MyWork).
  const { desktop } = useLayout();
  const px = desktop ? 0 : 20;
  const { go, params } = useNav();
  const { flash, setOpenTask } = useApp();
  const { userId, guest } = useAuth();
  const fees = useFees();
  const focusTick = useFocusTick();
  const [pickedTab, setTab] = useState(0);
  const [chip, setChip] = useState<ResultChipKey>('received');
  // A tab is opened by name (`workTab`, and `workChip` for Offer results), once per params object: "See it in My work"
  // on the Offer sent sheet, the Offer results card on Profile, the win pop-up's "and 2 more".
  const seenWorkTab = useRef<unknown>(null);
  useEffect(() => {
    const key = workTabFromParam(params.workTab);
    if (!key || seenWorkTab.current === params) return;
    seenWorkTab.current = params;
    setTab(workTabIndex(key));
    const c = resultChipFromParam(params.workChip);
    if (key === 'results' && c) setChip(c);
  }, [params]);
  // A guest only has the jobs saved on this phone (B175).
  const tab = guest ? TAB.saved : pickedTab;
  const [notices, setNotices] = useState<NoticeLite[]>([]);
  const [rows, setRows] = useState<ViewRow[] | null>(null);
  // The task behind each row (assignments and offers carry it) and when each offer was sent.
  const [taskById, setTaskById] = useState<Map<string, Task>>(new Map());
  const [sentAt, setSentAt] = useState<Map<string, string>>(new Map());
  // The customer of each started job: named to the worker only once the job starts.
  const [customers, setCustomers] = useState<Map<string, Profile | null>>(new Map());
  const askedCustomers = useRef(new Set<string>());
  const [saved, setSavedTasks] = useState<TaskWithPoster[] | null>(null);
  // Services this worker listed; posters browse these (migration 050).
  const [listings, setListings] = useState<Task[]>([]);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const unsaveConfirm = useUnsaveConfirm();
  // A job the worker can still leave: its ⋯ menu, then the question.
  const [jobMenu, setJobMenu] = useState<ViewRow | null>(null);
  const [leaving, setLeaving] = useState<LeavingJob | null>(null);
  const [stats, setStats] = useState<MyStats | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [limit, setLimit] = useState(DESK_PAGE);
  const { columns } = useLayout();
  // Closed jobs and saved tasks come a page at a time; the server counts them for the tabs meanwhile (F17).
  const { wanted: closedWanted, more: moreClosed, done: closedRead, next: nextClosed } = usePaged();
  const { wanted: savedWanted, more: moreSaved, done: savedRead, next: nextSaved } = usePaged();
  const [pastCounts, setPastCounts] = useState<{ closed: number; saved: number | null } | null>(null);
  const loadSeq = useRef(0);
  const offers = useMyOffers(userId, (saved ?? []).map((r) => r.id), !guest);

  const load = useCallback(async () => {
    if (!userId) {
      setRows([]);
      if (guest) {
        // Nothing of theirs yet, but the tasks they saved on this phone are listed.
        setSavedTasks(await attachPosters(await loadGuestSavedTasks(getTask)).catch(() => [] as TaskWithPoster[]));
        setSavedIds(new Set(await listGuestSaves()));
      }
      return;
    }
    const seq = ++loadSeq.current;
    const [liveBids, pastBids, liveHires, pastHires, totals, s, sv, ids, mine, bell] = await Promise.all([
      listMyBids(userId, { part: 'active' }),
      listMyBids(userId, { part: 'past', limit: closedWanted }),
      listMyAssignments(userId, { part: 'active' }),
      listMyAssignments(userId, { part: 'past', limit: closedWanted }),
      myPastCounts('worker').catch(() => null),
      myStats('worker').catch(() => null),
      listSavedTasks({ limit: savedWanted }).then(attachPosters).catch(() => [] as TaskWithPoster[]),
      listSavedTaskIds().catch(() => new Set<string>()),
      listMyTasks(userId, 'service').catch(() => [] as Task[]),
      // The bell tells what the offer lists cannot: a declined offer (its row is deleted) and a waiting invite.
      listNotifications(50).catch(() => [] as NoticeLite[]),
    ]);
    // A newer load (a page more, a pull-down) has started: its answer is the one to show.
    if (seq !== loadSeq.current) return;
    const bids = mergeById(liveBids, pastBids);
    const assignments = mergeById(liveHires, pastHires);
    setPastCounts(totals);
    closedRead(
      closedWanted,
      Math.max(
        pastHires.filter((a) => a.status === 'released' || a.status === 'refunded').length,
        pastBids.filter((b) => !b.is_locked && b.tasks?.status !== 'OPEN').length,
      ),
    );
    savedRead(savedWanted, sv.length);
    setListings(mine.filter((x) => x.status !== 'CANCELLED'));
    setRows(workerRows(assignments, bids));
    const byId = new Map<string, Task>();
    for (const b of bids) if (b.tasks) byId.set(b.task_id, b.tasks);
    for (const a of assignments) if (a.tasks) byId.set(a.task_id, a.tasks);
    setTaskById(byId);
    setSentAt(new Map(bids.map((b) => [b.task_id, b.created_at])));
    setStats(s);
    setNotices(bell);
    setSavedTasks(sv);
    setSavedIds(ids);
    setFailed(false);
  }, [userId, guest, focusTick, closedWanted, savedWanted, closedRead, savedRead]);

  const loadOrFail = useCallback(
    () =>
      load().catch(() => {
        setFailed(true);
        setRows((prev) => prev ?? []);
      }),
    [load],
  );

  useEffect(() => {
    void loadOrFail();
  }, [loadOrFail]);

  // The customers of jobs that have started (privacy: never before), in one read of the posters.
  useEffect(() => {
    const want = (rows ?? [])
      .filter((r) => r.bucket === 1 && r.taskId && !askedCustomers.current.has(r.taskId))
      .map((r) => taskById.get(r.taskId!))
      .filter((x): x is Task => !!x && customerShown(x));
    if (want.length === 0) return;
    want.forEach((x) => askedCustomers.current.add(x.id));
    let alive = true;
    void attachPosters(want)
      .then((list) => {
        if (!alive) return;
        setCustomers((cur) => {
          const next = new Map(cur);
          for (const x of list) next.set(x.id, x.poster);
          return next;
        });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [rows, taskById]);

  const refresh = async () => {
    setRefreshing(true);
    await loadOrFail();
    setRefreshing(false);
  };

  // taskRows buckets: 1 accepted/active, 2 pending offer, 3 closed; lib/offerResults sorts them into the tab lists.
  const lists = useMemo(() => workerLists(rows ?? [], notices), [rows, notices]);
  const received = chip === 'received';
  const list = [lists.active, lists.sent, received ? lists.received : lists.notAccepted, lists.closed][tab] ?? [];
  const lostLoaded = (rows ?? []).filter((r) => r.lost).length;
  const loadedCounts = WORKER_TABS.map((_, i) =>
    i === TAB.saved
      ? (saved?.length ?? 0)
      : i === TAB.services
        ? listings.length
        : i === TAB.results
          ? lists.received.length
          : [lists.active, lists.sent, [], lists.closed][i]!.length,
  );
  // The server counts every past offer in "closed"; the ones sorted into Not accepted are not Closed any more.
  const counts = loadedCounts.map((n, i) =>
    i === TAB.closed && moreClosed
      ? Math.max(n, (pastCounts?.closed ?? 0) - lostLoaded)
      : i === TAB.saved && moreSaved
        ? Math.max(n, pastCounts?.saved ?? 0)
        : n,
  );
  useEffect(() => setLimit(DESK_PAGE), [tab, chip]);

  // Closed jobs and not-accepted offers both come from the past page of the lists: one pager serves both.
  const pastTab = tab === TAB.closed || (tab === TAB.results && !received);
  // The next page, when the end of the Closed or Saved list is reached, or only a few rows of it are here.
  const loadNext = pastTab ? nextClosed : tab === TAB.saved && !guest ? nextSaved : null;
  useEffect(() => {
    if (loadNext && (pastTab ? list.length : (saved?.length ?? 0)) < DESK_PAGE) loadNext();
  }, [pastTab, list.length, saved, loadNext]);
  const waiting = list.length === 0 && pastTab && moreClosed && !failed;
  const onScroll = (e: Parameters<typeof nearEnd>[0]) => {
    if (loadNext && nearEnd(e)) loadNext();
  };

  const w = stats && stats.role === 'worker' ? stats : null;
  // No stats yet (or they failed), or no offers sent: a dash like the other tiles, not a made-up 0%.
  const success = w ? successPercent(w.quotesPlaced, w.quotesWon, counts[TAB.sent]) : '–';

  // A pending offer opens the task page on its offer box (task 1.32 A, owner 5 Dec 2026): the task, the offer and
  // Edit offer in one place, not a bare sheet over the list. The page says so when the task is gone.
  const editQuote = (taskId?: string) => {
    if (taskId) go('taskDetail', { taskId, focus: 'offer' });
  };
  const openWorkRow = (row: ViewRow) =>
    tab === TAB.sent && row.state === 'PENDING' ? editQuote(row.taskId) : openRow(row, { go, flash, setOpenTask });

  const needItems = useMemo(
    () =>
      guest || !rows
        ? []
        : workerNeeds(rows, { dueOf: (id) => (id ? taskById.get(id)?.due_at : null), pendingOffers: lists.sent.length, now: Date.now() }),
    // lists.sent is counted from rows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, taskById, guest, lists.sent.length],
  );
  const onNeed = (n: Need) => {
    if (n.kind === 'offers') return setTab(TAB.sent);
    const row = (rows ?? []).find((r) => r.taskId === n.taskId && r.bucket === 1);
    if (row) openRow(row, { go, flash, setOpenTask });
  };

  const unsave = async (id: string) => {
    try {
      if (guest) await setGuestSaved(id, false);
      else await setSaved(id, false);
      setSavedTasks((s) => (s ?? []).filter((x) => x.id !== id));
      setPastCounts((c) => (c && c.saved != null ? { ...c, saved: Math.max(0, c.saved - 1) } : c));
      setSavedIds((s) => {
        const n = new Set(s);
        n.delete(id);
        return n;
      });
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not update saved');
    }
  };

  const refreshControl = <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.purple} />;

  const portal = useDesktopHeaderPortal({ title: 'My work', right: <HeaderButton label="Offer a service" onPress={() => go('listing')} /> });

  return { t, desktop, px, go, params, flash, setOpenTask, userId, guest, fees, focusTick, pickedTab, setTab, chip, setChip, seenWorkTab, tab, notices, setNotices, rows, setRows, taskById, setTaskById, sentAt, setSentAt, customers, setCustomers, askedCustomers, saved, setSavedTasks, listings, setListings, savedIds, setSavedIds, unsaveConfirm, jobMenu, setJobMenu, leaving, setLeaving, stats, setStats, refreshing, setRefreshing, failed, setFailed, limit, setLimit, columns, closedWanted, moreClosed, closedRead, nextClosed, savedWanted, moreSaved, savedRead, nextSaved, pastCounts, setPastCounts, loadSeq, offers, load, loadOrFail, refresh, lists, received, list, lostLoaded, loadedCounts, counts, pastTab, loadNext, waiting, onScroll, w, success, editQuote, openWorkRow, needItems, onNeed, unsave, refreshControl, portal };
}
