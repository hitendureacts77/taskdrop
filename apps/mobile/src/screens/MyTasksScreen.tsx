import { countOrDash, successPercent } from '../lib/taskStatusText';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text as RNText, Animated, FlatList, Pressable, TextInput, RefreshControl } from 'react-native';
import { Screen, cardSurface, formatINR } from '../components/ui';
import { TabTitle } from '../components/TabTitle';
import { myTasksLine, myWorkLine } from '../lib/tabLines';
import { AppHeader } from '../components/AppHeader';
import { Icon } from '../components/Icon';
import { BottomSheet, ConfirmDialog, EmptyState, Grid, LoadFailed, MenuRow, Pill, PillTabs, Shimmer, StatTile, timeAgo, useSwipeTabs } from '../components/kit';
import { WorkCard } from '../components/WorkCard';
import { useUnsaveConfirm } from '../components/UnsaveConfirm';
import { DateTimeSheet, formatDeadline } from '../components/DateTimeSheet';
import { dueFor } from '../lib/taskBrief';
import { tx } from '../components/primitives';
import { ShowMore } from '../components/ShowMore';
import { listDrafts, removeDraft, type PostDraft } from '../lib/drafts';
import { useTheme, ring } from '../providers/ThemeProvider';
import { useNav, useFocusTick } from '../providers/NavProvider';
import { cancelFineNow, closeTaskText } from '../lib/closeTaskText';
import { useRunningPromotions } from '../lib/useRunningPromotions';
import { KeepTaskSheet } from '../components/KeepTaskSheet';
import { TopUpSheet } from '../components/TopUpSheet';
import { useMoneyMode } from '../lib/useMoneyMode';
import { useFees } from '../lib/useFees';
import { FEES, posterEscrowCharge } from '@taskdrop/rules';
import { useMode } from '../providers/ModeProvider';
import { useApp, useActions } from '../providers/AppStateProvider';
import { useAuth } from '../providers/AuthProvider';
import { newOffers } from '../lib/seenOffers';
import { canTopUp } from '../lib/topUp';
import { loadSeenOffers, saveSeenOffers } from '../lib/seenOffersStore';
import { GUEST_DRAFTS_OWNER } from '../lib/guest';
import { listGuestSaves, loadGuestSavedTasks, setGuestSaved } from '../lib/guestSaves';
import { GuestAccountCard, GuestNote } from '../components/GuestBits';
import {
  attachPosters,
  cancelTask,
  getTask,
  getTaskDetail,
  countBidsByTask,
  listMyAssignments,
  listMyBids,
  listMyTasks,
  myPastCounts,
  myStats,
  myTaskPeople,
  refundEscrow,
  setTaskClosed,
  setTaskDue,
  type MyStats,
  type MyTaskPerson,
  type Profile,
  type Task,
  type TaskWithPoster,
} from '../data/api';
import { listNotifications, listSavedTasks, listSavedTaskIds, setSaved } from '../data/extras';
import { workerLists, type NoticeLite } from '../lib/offerResults';
import { RESULT_CHIPS, WORK_TABS, resultChipFromParam, workTabFromParam, workTabIndex, type ResultChipKey } from '../lib/workTabs';
import { mergeById, nearEnd } from '../lib/pagedPast';
import { countsAlongside, noteOpen, openGuess } from '../lib/offerCountsAlongside';
import { chunk } from '../lib/chunk';
import { usePaged } from '../lib/usePaged';
import { openPostedTask, openRow, workerRows, type ViewRow } from '../lib/taskRows';
import { closeMoveOf, closedLine, customerShown, isHired, needsBesides, posterNeeds, posterTabOf, workerNeeds, type Need } from '../lib/myTasksBoard';
import { settledMoney } from '../lib/taskMoney';
import { OPEN_DATE_NOTE } from '../lib/consequences';
import { LEAVE_LABEL, LeaveJobDialog, leavingJob, type LeavingJob } from '../components/LeaveJobDialog';
import { messageOf } from '../lib/errors';
import { ListingCard } from '../components/ListingCard';
import { AlertsCard } from '../components/AlertsCard';
import { taskToFeedRow } from '../lib/openTask';
import { useMyOffers } from '../lib/useMyOffers';
import { useLayout } from '../lib/layout';
import { ListPage, SegmentedTabs } from '../components/ListPage';
import { CONTENT_INSET } from '../navigation/DesktopPage';
import { useDesktopHeaderPortal } from '../components/pageHeader';
import { NeedsNow } from '../components/myTasks/NeedsNow';
import { PosterCard } from '../components/myTasks/PosterCard';
import { CrewPostCard } from '../components/myTasks/CrewPostCard';
import { groupPosts, mergeCrewNeeds, unitTab, unitTasks, type PostUnit } from '../lib/crewCards';
import { NotifyHelperSheet, type NotifyHelper } from '../components/NotifyHelperSheet';
import { WorkerCard } from '../components/myTasks/WorkerCard';
import { DeskTiles } from '../components/myTasks/DeskTiles';
import { DeskTableCard, POSTER_COLUMNS, PosterDeskRow, TableFooter, WORKER_COLUMNS, WorkerDeskRow } from '../components/myTasks/DeskTable';
import { HeaderButton } from '../components/myTasks/bits';

// Shared with Home's sections and the task page; the words live in lib/myTasksBoard.
export { statusBadge } from '../lib/myTasksBoard';

// The desktop page's scroll content: ListPage's own padding, plus the inset the page header's content sits at.
const LIST_SCROLL = { paddingTop: 8, paddingBottom: 32, paddingHorizontal: CONTENT_INSET } as const;

/** Desktop table rows shown before "Show more". */
const DESK_PAGE = 10;

/** The server answers the hired-person look-up for up to this many tasks per call (myTaskPeople). */
const PEOPLE_CHUNK = 100;

/** One row of the phone list. The phone draws only the rows near the screen (review C9). */
type ListRow = { key: string; node: () => React.ReactNode };
const rowKey = (r: ListRow) => r.key;
const drawRow = ({ item }: { item: ListRow }) => <View>{item.node()}</View>;
/** Cards drawn straight away, after the blocks above the list. */
const FIRST_CARDS = 8;
/** Phone: cards of My tasks shown before "Show more" (and each tap adds this many). */
const PHONE_FIRST = 5;

/**
 * My Tasks (posting) / My Work (earning), the Upwork way (D31 v11).
 *
 * The poster side opens with what needs them now, then the task list: an open task is a post getting offers,
 * a task with someone picked is hired work (who, the money held, where it stands, the next step). From a list a
 * poster opens a task, posts a similar one, or closes it (which refunds any escrow, the same path the orders
 * list has always used). On a desktop the list is a table under four summary tiles.
 */
export function MyTasksScreen() {
  const { mode } = useMode();
  return mode === 'worker' ? <MyWork /> : <MyPosted />;
}

// --------------------------------------------------------------- poster -----

const POSTER_TABS = ['Open', 'In progress', 'Completed', 'Closed'] as const;
const TAB_NOUN = ['open tasks', 'tasks in progress', 'completed tasks', 'closed tasks'] as const;

function MyPosted() {
  const t = useTheme();
  // Desktop: tiles, the Needs you now card and a table. Everywhere else the phone layout (board MyTasks).
  const { desktop } = useLayout();
  const px = desktop ? 0 : 20;
  const { go } = useNav();
  const { flash, setOpenTask } = useActions();
  const { userId, guest } = useAuth();
  const fees = useFees();
  // A guest's drafts wait on this phone under one shared owner until the account is made.
  const draftOwner = userId ?? (guest ? GUEST_DRAFTS_OWNER : null);
  const focusTick = useFocusTick();
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [quotes, setQuotes] = useState<Map<string, number>>(new Map());
  // "N new" per open task, against what this device saw when it last opened the offers (lib/seenOffers).
  const [freshOffers, setFreshOffers] = useState<Map<string, number>>(new Map());
  const [tab, setTab] = useState(0);
  const [q, setQ] = useState('');
  const [needs, setNeeds] = useState(false);
  // Phone: the search sits behind the magnifier in the header; the drafts are one pill that opens their list.
  const [searchOpen, setSearchOpen] = useState(false);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [menu, setMenu] = useState<Task | null>(null);
  const [closing, setClosing] = useState(false);
  const [keepIt, setKeepIt] = useState<Task | null>(null);
  const [confirmClose, setConfirmClose] = useState<Task | null>(null);
  const { planB } = useMoneyMode();
  // The open post whose Top up picker is showing (D31; the server prices the change, migration 194).
  const [topUp, setTopUp] = useState<Task | null>(null);
  // The open post whose date picker is showing (plan 1.19 J: a passed date, or "No fixed date").
  const [dateFor, setDateFor] = useState<Task | null>(null);
  // The person hired for a finished task, being told about a task (task 1.21 C: it replaced "Book again").
  const [notify, setNotify] = useState<NotifyHelper | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // True when the last load failed (offline, server hiccup): an empty list is then
  // "could not load", not "you have no tasks".
  const [failed, setFailed] = useState(false);
  // Half-written posts kept on this device (see lib/drafts).
  const [drafts, setDrafts] = useState<PostDraft[]>([]);
  // The draft whose X was tapped: it goes only once they say yes (P1-21).
  const [confirmDraft, setConfirmDraft] = useState<PostDraft | null>(null);
  // Per hired task: who was hired, what was held and my own review (myTaskPeople, one read per 100 tasks).
  const [people, setPeople] = useState<Map<string, MyTaskPerson>>(new Map());
  // Desktop: how many table rows are shown.
  const [limit, setLimit] = useState(DESK_PAGE);
  // Phone: five cards first, then Show more / Show less (task 1.31 C).
  const [phoneLimit, setPhoneLimit] = useState(PHONE_FIRST);
  const { columns } = useLayout();
  // Completed and closed tasks come a page at a time; the server counts them for the tabs meanwhile (F17).
  const { wanted: pastWanted, more: morePast, done: pastRead, next: nextPast, all: allPast } = usePaged();
  const [pastCounts, setPastCounts] = useState<{ completed: number; closed: number } | null>(null);
  const loadSeq = useRef(0);
  useEffect(() => {
    if (!draftOwner) return setDrafts([]);
    let alive = true;
    void listDrafts(draftOwner).then((d) => alive && setDrafts(d));
    return () => {
      alive = false;
    };
  }, [draftOwner, focusTick]);

  const load = useCallback(async () => {
    if (!userId) {
      setTasks([]);
      return;
    }
    // Every figure on this screen is counted from this one list, so the
    // summary card and the tab counts can never disagree. Only the Completed and Closed figures can be
    // ahead of it, while older ones are still to be loaded.
    const seq = ++loadSeq.current;
    const lists = Promise.all([
      listMyTasks(userId, 'request', { part: 'active' }),
      listMyTasks(userId, 'request', { part: 'past', limit: pastWanted }),
      myPastCounts('poster').catch(() => null),
    ]);
    // The offer counts for the tasks open last time go out with the lists, in the same request; only a task
    // opened since costs a second ask (task 1.32 C: it used to be a second round trip on every read).
    const openIds = lists.then(([live, past]) => mergeById(live, past).filter((r) => r.status === 'OPEN').map((r) => r.id));
    const countsP = countsAlongside(openGuess(userId), openIds, countBidsByTask);
    const [[live, past, totals], counts] = await Promise.all([lists, countsP]);
    const rows = mergeById(live, past);
    noteOpen(userId, await openIds);
    // A newer load (a page more, a pull-down) has started: its answer is the one to show.
    if (seq !== loadSeq.current) return;
    setTasks(rows);
    setPastCounts(totals);
    pastRead(pastWanted, past.filter((x) => posterTabOf(x.status) >= 2).length);
    setQuotes(counts);
    setFailed(false);
    const { fresh, seed } = newOffers(counts, await loadSeenOffers(userId));
    if (seed) void saveSeenOffers(userId, seed);
    setFreshOffers(fresh);
  }, [userId, focusTick, pastWanted, pastRead]);

  // On failure keep whatever is already on screen; with nothing yet, show the retry card.
  const loadOrFail = useCallback(
    () =>
      load().catch(() => {
        setFailed(true);
        setTasks((prev) => prev ?? []);
      }),
    [load],
  );

  useEffect(() => {
    void loadOrFail();
  }, [loadOrFail]);

  // Who was hired on every hired task, and whether I reviewed it: read again whenever the list is (a focus, a
  // pull-down, a review just posted), so a card flips to "You rated" at once. A miss leaves the card's defaults.
  // It used to be getTaskDetail one task at a time for the first 12 only, so later finished cards had no name.
  useEffect(() => {
    const ids = (tasks ?? []).filter((x) => isHired(x.status)).map((x) => x.id);
    if (ids.length === 0) return;
    let alive = true;
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += PEOPLE_CHUNK) chunks.push(ids.slice(i, i + PEOPLE_CHUNK));
    void Promise.all(chunks.map((c) => myTaskPeople(c)))
      .then((lists) => {
        if (!alive) return;
        setPeople(new Map(lists.flat().map((x) => [x.taskId, x])));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [tasks]);

  const refresh = async () => {
    setRefreshing(true);
    await loadOrFail();
    setRefreshing(false);
  };

  // One card per post: a crew's slots (one task row per helper) fold into one card (lib/crewCards, owner 3 Dec).
  const units = useMemo(() => (tasks ? groupPosts(tasks, (id) => quotes.get(id) ?? 0) : null), [tasks, quotes]);
  const needsProvider = (u: PostUnit<Task>) => unitTasks(u).some((x) => x.status === 'OPEN' && (quotes.get(x.id) ?? 0) === 0);
  const needCount = (units ?? []).filter(needsProvider).length;
  const loadedCounts = POSTER_TABS.map((_, i) => (units ?? []).filter((u) => unitTab(u) === i).length);
  const counts =
    morePast && pastCounts
      ? [loadedCounts[0]!, loadedCounts[1]!, Math.max(loadedCounts[2]!, pastCounts.completed), Math.max(loadedCounts[3]!, pastCounts.closed)]
      : loadedCounts;
  const historyTab = !needs && tab >= 2;

  const shown = useMemo(() => {
    if (!units) return null;
    const needle = q.trim().toLowerCase();
    return units.filter((u) => {
      if (needs) {
        if (!needsProvider(u)) return false;
      } else if (unitTab(u) !== tab) return false;
      if (!needle) return true;
      const x = u.kind === 'crew' ? u.lead : u.task;
      return [x.title, x.description, x.category ?? ''].join(' ').toLowerCase().includes(needle);
    });
    // needsProvider only reads quotes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [units, tab, q, needs, quotes]);

  // A new tab, filter or search starts the desktop table from its first page.
  useEffect(() => {
    setLimit(DESK_PAGE);
    setPhoneLimit(PHONE_FIRST);
  }, [tab, needs, q]);

  // A search looks through all of history; a history tab with only a few rows loaded asks for the next page.
  const shownCount = shown?.length ?? 0;
  useEffect(() => {
    if (!historyTab || !morePast) return;
    if (q.trim()) allPast();
    else if (shownCount < DESK_PAGE) nextPast();
  }, [historyTab, morePast, q, shownCount, allPast, nextPast]);
  // Nothing of this tab loaded yet but more to come: still loading, not empty.
  const waiting = shown !== null && shown.length === 0 && historyTab && morePast && !failed;

  // W3-6: the menu and the dialog name the cancel fine in rupees before it can happen.
  const cancelPct = fees.cancelFine ?? FEES.POST_START_CANCEL_PENALTY_PCT;
  // Owner, 3 Dec: closing a post with a paid promotion running says its money is not refunded.
  const promoted = useRunningPromotions(confirmClose?.id ?? null);
  const closeWordsFor = (task: Task) =>
    closeTaskText({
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

  // Money previews from packages/rules with the live fee rate; the server prices the real charge.
  const priceOf = (task: Task) => task.locked_minor ?? task.benchmark_minor;
  const payTextOf = (task: Task) => formatINR(posterEscrowCharge(priceOf(task), fees.posterFee));
  // What was held (and, once done, paid: a split decision less what came back): the payment on record, else the hold
  // the server keeps, else the preview.
  const heldTextOf = (task: Task) =>
    formatINR((posterTabOf(task.status) === 2 ? settledMoney(task.money)?.paidMinor : null) ?? task.funded_minor ?? people.get(task.id)?.escrowMinor ?? posterEscrowCharge(priceOf(task), fees.posterFee));
  const closedTextOf = (task: Task) => closedLine(task, { money: formatINR, hired: people.get(task.id)?.hired });

  const close = async (task: Task) => {
    setClosing(true);
    try {
      await cancelTask(task.id);
      setConfirmClose(null);
      flash(planB && task.funded_at ? 'Your refund has started. It goes back to the card or UPI you paid with.' : 'Task closed');
      // Show it closed now: the refund below can take several seconds, and the list sat unchanged until a pull-down (round 7, P1-15).
      setTasks((prev) => (prev ? prev.map((x) => (x.id === task.id ? { ...x, status: 'CANCELLED' } : x)) : prev));
      void load().catch(() => {});
      try {
        const out = await refundEscrow(task.id);
        if (!planB && out.refundedMinor > 0) flash(formatINR(out.refundedMinor) + ' is on its way back to you');
      } catch {
        flash('Closed. Your refund is being processed — it can take a few days.');
      }
      // The task is closed whatever this read says; a failed refresh must not read as "could not close".
      await load().catch(() => {});
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not close that task');
    } finally {
      setClosing(false);
    }
  };

  // A new date on an open post, or none (open-ended): the date is just a plan, the task stays open.
  const changeDate = async (task: Task, at: Date | null) => {
    setDateFor(null);
    try {
      const out = await setTaskDue(task.id, at ? at.toISOString() : null);
      const dueAt = out?.due_at ?? (at ? at.toISOString() : null);
      setTasks((prev) => (prev ? prev.map((x) => (x.id === task.id || (task.crew_id && x.crew_id === task.crew_id && x.status === 'OPEN') ? { ...x, due_at: dueAt, due_lapsed_at: null } : x)) : prev));
      flash(at ? `New date set: ${formatDeadline(at)}.` : 'No fixed date now. It stays open until you pick someone.');
      void load().catch(() => {});
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not change the date');
    }
  };

  // Owner video notes 5 Dec: file a completed task under Closed once everything is done, or move it back. Only a
  // flag on the task (migration 325); its status stays Completed. Moved at once here, put back if the server says no.
  const moveClosed = async (task: Task, closed: boolean) => {
    const at = closed ? new Date().toISOString() : null;
    const moves = (x: Task) => x.id === task.id || Boolean(task.crew_id && x.crew_id === task.crew_id && closeMoveOf(x) !== null);
    const before = new Map((tasks ?? []).filter(moves).map((x) => [x.id, x.poster_closed_at ?? null]));
    const put = (value: (x: Task) => string | null) =>
      setTasks((prev) => (prev ? prev.map((x) => (before.has(x.id) ? { ...x, poster_closed_at: value(x) } : x)) : prev));
    const shift = closed ? 1 : -1;
    const count = (by: number) => setPastCounts((prev) => (prev ? { completed: Math.max(0, prev.completed - by), closed: Math.max(0, prev.closed + by) } : prev));
    put(() => at);
    count(shift);
    flash(closed ? 'Moved to Closed' : 'Moved back to Completed');
    try {
      await setTaskClosed(task.id, closed);
      void load().catch(() => {});
    } catch (e) {
      put((x) => before.get(x.id) ?? null);
      count(-shift);
      flash(messageOf(e, closed ? 'Could not move that task to Closed. Please try again.' : 'Could not move that task back. Please try again.'));
    }
  };

  const reviewCount = (tasks ?? []).filter((x) => x.status === 'WORK_DONE').length;

  // What needs the poster now, from the live states only (lib/myTasksBoard).
  const needItems = useMemo(
    () =>
      guest || !tasks
        ? []
        : mergeCrewNeeds(
            posterNeeds(tasks, {
              offersOf: (id) => quotes.get(id) ?? 0,
              nameOf: (id) => people.get(id)?.worker?.display_name ?? null,
              payText: (x) => payTextOf(x as Task),
              now: Date.now(),
            }),
            (id) => tasks.find((x) => x.id === id)?.crew_id,
          ),
    // payTextOf only reads the fee rate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasks, quotes, people, guest, fees.posterFee],
  );
  const onNeed = (n: Need) => {
    if (n.crewId) return go('crew', { crewId: n.crewId, member: true });
    const task = (tasks ?? []).find((x) => x.id === n.taskId);
    if (!task) return;
    if (n.kind === 'repost') return setDateFor(task);
    openPostedTask(task, go, { offers: (quotes.get(task.id) ?? 0) > 0 });
  };

  // The finished task's review, with the same figure the card shows ("₹824 paid": offer + service fee). The review
  // screen reads whether I already rated it and then shows it read-only.
  const review = (task: Task) => {
    const price = heldTextOf(task);
    setOpenTask({ title: task.title, price });
    go('review', { title: task.title, taskId: task.id, price, side: 'hire' });
  };

  const refreshControl = <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />;
  const pickTab = (i: number) => {
    setNeeds(false);
    setTab(i);
  };
  const toggleNeeds = () => {
    if (!needs) setTab(0);
    setNeeds(!needs);
  };

  const portal = useDesktopHeaderPortal({ title: 'My tasks', right: <HeaderButton label="Post a task" onPress={() => go('aiPost')} /> });

  const guestNote = guest ? (
    <View style={{ paddingHorizontal: px }}>
      <GuestNote />
    </View>
  ) : null;

  // A failed load with nothing on screen is "unknown", not zero: dashes, like while loading.
  const countsUnknown = tasks === null || (failed && tasks.length === 0);
  const summaryTiles = [
    { value: (counts[0] ?? 0) + (counts[1] ?? 0), label: 'Active' },
    { value: reviewCount, label: 'To review' },
    { value: counts[2] ?? 0, label: 'Completed' },
  ];

  // Phone: one summary card rather than four tiles: what is running, what is waiting on me, what is done.
  // Spending lives in Wallet → Insights. What to review now sits in the Needs you now card under it.
  // Desktop: four tiles, the fourth the Needs providers switch.
  // B175: a guest has no tasks to count yet; the zeros read like a real empty account.
  const summary = guest ? null : desktop ? (
    <DeskTiles
      // W2-18: a dash while the tasks load, never a 0 that is not true yet.
      tiles={summaryTiles.map((m) => ({ label: m.label, value: countOrDash(m.value, countsUnknown) }))}
      needs={countsUnknown ? null : needCount}
      needsOn={needs}
      onNeeds={toggleNeeds}
    />
  ) : null;

  // Phone: the "at a glance" card and the tiles became this one live line under the tab's name (plan 1.19, row 3).
  const titleRow = desktop ? null : (
    <TabTitle
      title="My tasks"
      live={guest ? null : myTasksLine({ loaded: !countsUnknown, need: needItems.length, active: (counts[0] ?? 0) + (counts[1] ?? 0), done: counts[2] ?? 0 })}
      action={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {guest ? null : (
            <Pressable
              onPress={() => setSearchOpen((o) => !o)}
              accessibilityRole="button"
              accessibilityLabel="Search tasks"
              accessibilityState={{ expanded: searchOpen }}
              style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 13, borderWidth: 1, borderColor: t.colors.line, backgroundColor: searchOpen ? t.colors.accentSoft : t.colors.surface, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}
            >
              <Icon name="search" size={17} color={searchOpen ? t.colors.accentDeep : t.colors.ink} />
            </Pressable>
          )}
          <Pressable
            onPress={() => go('aiPost')}
            accessibilityRole="button"
            accessibilityLabel="Post a task"
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: t.colors.btn, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14, opacity: pressed ? 0.8 : 1 })}
          >
            <Icon name="plus" size={15} color={t.colors.onBtn} />
            <RNText style={tx('800', 13.5, t.colors.onBtn)}>Post</RNText>
          </Pressable>
        </View>
      }
    />
  );

  // The only card in the list below is not said again in the box over it.
  const onlyUnit = shown?.length === 1 ? shown[0] : undefined;
  const needsCard = <NeedsNow items={needsBesides(needItems, onlyUnit?.kind === 'solo' ? onlyUnit.task.id : undefined)} onPick={onNeed} desktop={desktop} side="hire" />;

  const alerts = <AlertsCard show={(tasks?.length ?? 0) > 0} side="hire" />;

  // Desktop: a 300-wide box on the right of the table's tab row. Elsewhere: the full-width box under the summary.
  const searchBox = (
    <View {...ring}
      style={
        desktop
          ? { flexDirection: 'row', alignItems: 'center', gap: 8, width: 300, flexShrink: 1, minWidth: 150, ...cardSurface(t, 12), shadowOpacity: 0, paddingHorizontal: 14 }
          : {
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              marginHorizontal: 20,
              marginTop: 16,
              ...cardSurface(t, 16),
              paddingHorizontal: 14,
            }
      }
    >
      <Icon name="search" size={17} color={t.colors.muted} />
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder="Search tasks, category…"
        placeholderTextColor={t.colors.muted}
        autoFocus={!desktop}
        style={tx('400', 14, t.colors.ink, { flex: 1, paddingVertical: desktop ? 9 : 11 })}
      />
    </View>
  );

  // Desktop shows the same switch as its fourth tile.
  const needsPill =
    needCount > 0 && !desktop ? <Pill label="Needs providers" icon="users" count={needCount} active={needs} onPress={toggleNeeds} /> : null;

  const draftRows = (
    <>
        {drafts.map((d) => (
          <View key={d.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, ...cardSurface(t, 16), paddingLeft: 14, paddingRight: 8 }}>
            <Pressable
              onPress={() => go('aiPost', { prompt: d.prompt, draftId: d.id })}
              accessibilityRole="button"
              accessibilityLabel={`Continue draft: ${d.prompt}`}
              style={{ flex: 1, paddingVertical: 12 }}
            >
              <RNText numberOfLines={2} style={tx('600', 14, t.colors.ink, { lineHeight: 20 })}>{d.prompt}</RNText>
              <RNText style={tx('500', 12, t.colors.accentDeep, { marginTop: 3 })}>Continue · saved {timeAgo(new Date(d.savedAt).toISOString())} · price and date asked again</RNText>
            </Pressable>
            <Pressable
              onPress={() => {
                setDraftsOpen(false);
                setConfirmDraft(d);
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Delete this draft"
              style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon name="close" size={16} color={t.colors.muted} />
            </Pressable>
          </View>
        ))}
    </>
  );
  // Desktop: the drafts stay a block above the table. Phone: one pill that opens the same rows in a sheet.
  const draftsBlock =
    desktop && drafts.length > 0 ? (
      <View style={{ paddingHorizontal: px, marginBottom: 20, gap: 8 }}>
        <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2 })}>DRAFTS · {drafts.length}</RNText>
        {draftRows}
      </View>
    ) : null;
  const draftsPill = !desktop && drafts.length > 0 ? <Pill label="Drafts" icon="edit" count={drafts.length} onPress={() => setDraftsOpen(true)} /> : null;

  const empty =
    shown === null || waiting ? null : shown.length === 0 && failed ? (
      <LoadFailed onRetry={() => void refresh()} />
    ) : shown.length === 0 ? (
      q.trim() ? (
        // A search that found nothing is not an empty account (round 7, P1-10).
        <EmptyState icon="search" title={`No tasks match "${q.trim()}"`} body="Check the spelling, or clear the search to see them all." actionLabel="Clear search" onAction={() => setQ('')} />
      ) : (
        <EmptyState
          icon="list"
          title={tab === 0 && !needs ? 'No open tasks' : 'Nothing here yet'}
          body={tab === 0 ? 'Create your first task to start getting work done.' : undefined}
          actionLabel={tab === 0 ? 'Create task' : undefined}
          onAction={() => go('aiPost')}
        />
      )
    ) : null;

  /**
   * A finished task's "Notify about a task". Until the hired-person look-up answers, the tap looks the person up
   * itself; a task whose person is gone falls back to Post again.
   */
  const notifyFor = (task: Task) => {
    const done = task.status === 'COMPLETED' || task.status === 'AUTO_COMPLETED';
    const rec = people.get(task.id);
    const known = rec ? rec.worker : undefined;
    if (!done || known === null) return undefined;
    return () => {
      const open = (who: Profile | null | undefined) =>
        who ? setNotify({ id: who.id, name: who.display_name, similar: task }) : flash('Could not find who did this task');
      if (known) return open(known);
      void getTaskDetail(task.id).then((d) => open(d?.worker ?? null)).catch(() => open(null));
    };
  };

  const cardProps = (task: Task) => ({
    task,
    offers: quotes.get(task.id) ?? 0,
    newOffers: freshOffers.get(task.id),
    worker: people.get(task.id)?.worker,
    hired: people.get(task.id)?.hired,
    myRating: people.has(task.id) ? (people.get(task.id)?.myReview?.rating ?? null) : undefined,
    onOpen: () => openPostedTask(task, go, { offers: (quotes.get(task.id) ?? 0) > 0 }),
    onMenu: () => setMenu(task),
    onTopUp: () => setTopUp(task),
    onNewDate: () => setDateFor(task),
    onAgain: () => go('aiPost', { similar: task }),
    onNotify: notifyFor(task),
    onReview: () => review(task),
  });

  // A crew's one card: tapping opens the crew page, where each helper's own job (and its actions) is listed.
  const crewProps = (unit: Extract<PostUnit<Task>, { kind: 'crew' }>) => ({
    title: unit.lead.title,
    slots: unit.tasks,
    summary: unit.summary,
    priceMinor: unit.lead.locked_minor ?? unit.lead.benchmark_minor,
    onOpen: () => go('crew', { crewId: unit.crewId, member: true }),
  });

  const card = (unit: PostUnit<Task>, i: number) => {
    if (unit.kind === 'crew') return <CrewPostCard key={unit.key} {...crewProps(unit)} index={i} />;
    const task = unit.task;
    return (
      <PosterCard
        key={task.id}
        {...cardProps(task)}
        index={i}
        payText={payTextOf(task)}
        heldText={heldTextOf(task)}
        closedText={closedTextOf(task)}
        onClose={() => setKeepIt(task)}
        onChat={() => go('chat', { taskId: task.id, title: task.title })}
      />
    );
  };

  // Phone: the list under the tabs, one row per card (per line of cards on a tablet). Every row carries the swipe.
  const swipe = useSwipeTabs(tab, POSTER_TABS.length, pickTab);
  const swiped = (node: React.ReactNode, minHeight?: number, paddingTop?: number) => (
    <Animated.View {...swipe.panHandlers} style={[{ paddingHorizontal: px, paddingTop, minHeight }, swipe.style]}>
      {node}
    </Animated.View>
  );
  const listRows = (): ListRow[] => {
    if (shown === null || waiting) {
      return [{ key: 'loading', node: () => swiped([0, 1].map((i) => <Shimmer key={i} height={110} style={{ marginTop: 12 }} />), 320, 4) }];
    }
    if (empty) return [{ key: 'empty', node: () => swiped(empty, 320, 4) }];
    const vis = shown.slice(0, phoneLimit);
    const lines = chunk(vis, columns);
    const rows: ListRow[] = lines.map((line, n) => ({
      key: line[0]!.kind === 'crew' ? line[0]!.key : line[0]!.task.id,
      node: () =>
        swiped(
          <Grid>{line.map((unit, j) => card(unit, n * columns + j))}</Grid>,
          // A very short list still fills enough of the screen that changing tab does not jump.
          lines.length === 1 ? 320 : undefined,
          n === 0 ? 4 : undefined,
        ),
    }));
    const total = historyTab && morePast && !q.trim() ? Math.max(shown.length, counts[tab] ?? 0) : shown.length;
    if (total > PHONE_FIRST) {
      rows.push({
        key: 'show-more',
        node: () => (
          <ShowMore
            style={{ marginHorizontal: px }}
            shown={Math.min(phoneLimit, shown.length)}
            total={total}
            step={PHONE_FIRST}
            onMore={() => {
              setPhoneLimit((n) => n + PHONE_FIRST);
              if (historyTab && phoneLimit + PHONE_FIRST > shown.length) nextPast();
            }}
            onLess={phoneLimit > PHONE_FIRST ? () => setPhoneLimit(PHONE_FIRST) : undefined}
          />
        ),
      });
    }
    return rows;
  };

  const table = (
    <DeskTableCard
      columns={POSTER_COLUMNS}
      table={!!shown && !empty && !waiting}
      toolbarLeft={
        <SegmentedTabs
          tabs={POSTER_TABS.map((x, i) => ({ key: x, label: x, count: countsUnknown ? undefined : counts[i] }))}
          value={POSTER_TABS[tab] ?? POSTER_TABS[0]}
          onChange={(k) => pickTab(POSTER_TABS.indexOf(k))}
        />
      }
      toolbarRight={searchBox}
      footer={
        shown && !empty && !waiting ? (
          <TableFooter
            shown={Math.min(limit, shown.length)}
            total={historyTab && morePast && !q.trim() ? Math.max(shown.length, counts[tab] ?? 0) : shown.length}
            noun={needs ? 'tasks that need providers' : TAB_NOUN[tab]!}
            onMore={() => {
              setLimit((n) => n + DESK_PAGE);
              if (historyTab && limit + DESK_PAGE > shown.length) nextPast();
            }}
          />
        ) : null
      }
    >
      {shown === null || waiting ? (
        <View style={{ padding: 20, gap: 12 }}>
          {[0, 1, 2].map((i) => <Shimmer key={i} height={52} />)}
        </View>
      ) : empty ? (
        <View style={{ padding: 20 }}>{empty}</View>
      ) : (
        shown.slice(0, limit).map((unit, i) =>
          unit.kind === 'crew' ? (
            <View key={unit.key} style={i === 0 ? undefined : { borderTopWidth: 1, borderTopColor: t.colors.line }}>
              <CrewPostCard {...crewProps(unit)} flat />
            </View>
          ) : (
            <PosterDeskRow key={unit.task.id} first={i === 0} {...cardProps(unit.task)} heldText={heldTextOf(unit.task)} />
          ),
        )
      )}
    </DeskTableCard>
  );

  // Phone rows, in order. The tab pills row is the sticky one: it stays in view while the list scrolls.
  const kids: ListRow[] = [];
  const add = (key: string, node: React.ReactNode) => {
    if (node) kids.push({ key, node: () => node });
  };
  add('guest', guestNote);
  add('needs', needsCard);
  add('alerts', alerts);
  add('search', searchOpen || q ? searchBox : null);
  add('chips', needsPill || draftsPill ? <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 20, marginTop: 10 }}>{needsPill}{draftsPill}</View> : null);
  const stickyAt = kids.length;
  add(
    'tabs',
    <View style={{ backgroundColor: t.colors.bg, paddingTop: 10, paddingBottom: 6 }}>
      <PillTabs
        tabs={POSTER_TABS.map((x, i) => (countsUnknown ? { label: x } : { label: x, count: counts[i] }))}
        active={tab}
        onPick={pickTab}
      />
    </View>,
  );
  if (!desktop) kids.push(...listRows());

  return (
    <Screen padded={false}>
      <AppHeader />
      {titleRow}
      {portal}
      {desktop ? (
        <ListPage scrollProps={{ refreshControl, contentContainerStyle: LIST_SCROLL }}>
          {guestNote}
          {summary}
          {alerts}
          {needsCard}
          {draftsBlock}
          {table}
        </ListPage>
      ) : (
        <FlatList
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: 32 }}
          refreshControl={refreshControl}
          data={kids}
          keyExtractor={rowKey}
          renderItem={drawRow}
          stickyHeaderIndices={[stickyAt]}
          initialNumToRender={stickyAt + 1 + FIRST_CARDS}
          windowSize={11}
          keyboardShouldPersistTaps="handled"
        />
      )}

      <BottomSheet visible={menu !== null} onClose={() => setMenu(null)} title={menu?.title}>
        {menu ? (
          <>
            <MenuRow icon="eye" label="View details" onPress={() => { const id = menu.id; setMenu(null); go('taskManage', { taskId: id }); }} />
            <MenuRow icon="copy" label="Create similar" sub="Start a new post from this one" onPress={() => { const m = menu; setMenu(null); go('aiPost', { similar: m }); }} />
            {canTopUp(menu) ? (
              <MenuRow icon="plus" label="Top up" sub="Offer workers a bit more to get offers sooner" onPress={() => { const m = menu; setMenu(null); setTopUp(m); }} />
            ) : null}
            {closeMoveOf(menu) === true ? (
              <MenuRow icon="check" label="Move to Closed" sub="All done? File it under Closed. You can move it back." onPress={() => { const m = menu; setMenu(null); void moveClosed(m, true); }} />
            ) : closeMoveOf(menu) === false ? (
              <MenuRow icon="refresh" label="Move back to Completed" onPress={() => { const m = menu; setMenu(null); void moveClosed(m, false); }} />
            ) : null}
            {['OPEN', 'LOCKED', 'TASK_STARTED', 'OVERDUE'].includes(menu.status) ? (
              <MenuRow
                icon="close"
                label="Delete task"
                sub={closeWordsFor(menu).sub}
                danger
                onPress={() => {
                  const m = menu;
                  setMenu(null);
                  setKeepIt(m);
                }}
              />
            ) : null}
          </>
        ) : null}
      </BottomSheet>

      <BottomSheet visible={draftsOpen} onClose={() => setDraftsOpen(false)} title={`Drafts · ${drafts.length}`}>
        <View style={{ gap: 8 }}>{draftRows}</View>
      </BottomSheet>

      <NotifyHelperSheet helper={notify} onClose={() => setNotify(null)} flash={flash} />
      <KeepTaskSheet
        task={keepIt}
        hasWorker={false}
        flash={flash}
        onKeep={() => setKeepIt(null)}
        onDelete={() => { const k = keepIt; setKeepIt(null); setConfirmClose(k); }}
        onTopUp={(k) => setTopUp(k as Task)}
        onSimilar={(k) => go('aiPost', { similar: k })}
      />
      <TopUpSheet
        task={topUp}
        onClose={() => setTopUp(null)}
        flash={flash}
        onRaised={(id, out) => {
          if (out) setTasks((prev) => (prev ? prev.map((x) => (x.id === id ? { ...x, topup_pct: out.topup_pct, benchmark_minor: out.benchmark_minor } : x)) : prev));
          void load().catch(() => {});
        }}
      />

      <DateTimeSheet
        visible={dateFor !== null}
        title="Close this task by"
        subtitle={OPEN_DATE_NOTE}
        confirmLabel="Set closing time"
        initial={dateFor ? dueFor('2days') : undefined}
        onCancel={() => setDateFor(null)}
        onConfirm={(d) => dateFor && void changeDate(dateFor, d)}
        onOpenEnded={() => dateFor && void changeDate(dateFor, null)}
        openEndedLabel="Keep no fixed date"
      />
      <ConfirmDialog
        visible={confirmClose !== null}
        title="Delete this task?"
        confirmLabel="Yes, delete"
        {...(confirmClose ? closeWordsFor(confirmClose).alert : null)}
        busy={closing}
        onCancel={() => setConfirmClose(null)}
        onConfirm={() => confirmClose && void close(confirmClose)}
      />
      <ConfirmDialog
        visible={confirmDraft !== null}
        danger
        icon="close"
        title="Delete this draft?"
        message={`“${confirmDraft?.prompt ?? ''}” will be deleted. This can’t be undone.`}
        confirmLabel="Yes, delete draft"
        cancelLabel="Keep it"
        onCancel={() => setConfirmDraft(null)}
        onConfirm={() => {
          const d = confirmDraft;
          setConfirmDraft(null);
          if (!d || !draftOwner) return;
          setDrafts((cur) => cur.filter((x) => x.id !== d.id));
          void removeDraft(draftOwner, d.id);
          flash('Draft deleted');
        }}
      />
    </Screen>
  );
}

// --------------------------------------------------------------- worker -----

// "Closed", not "Done": it holds finished jobs. Offers the customer did not pick are under "Offer results" (plan 1.40 B),
// never in both. The tabs are named in lib/workTabs and opened by name, not by place.
const WORKER_TABS: string[] = WORK_TABS.map((x) => x.label);
const WORKER_NOUN = ['active tasks', 'offers waiting', 'offer results', 'closed'] as const;
const TAB = { active: workTabIndex('active'), sent: workTabIndex('sent'), results: workTabIndex('results'), closed: workTabIndex('closed'), saved: workTabIndex('saved'), services: workTabIndex('services') };

function MyWork() {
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

  const guestBlock = guest ? (
    // B175: no earnings, counts or tabs that read like an empty real account; the jobs saved on
    // this phone stay listed under the account block.
    <View style={{ paddingHorizontal: px }}>
      <GuestAccountCard
        icon="briefcase"
        heading="Your tasks need an account"
        body="Offers you send, tasks you win and what you earn show up here once your account is made."
      />
      <RNText style={tx('800', 15, t.colors.ink, { marginTop: 8 })}>Saved on this phone</RNText>
    </View>
  ) : null;

  const statsBlock = guest ? null : (
    <>
      <AlertsCard show={(rows?.length ?? 0) > 0} side="earn" />
      {/* Phone: the four tiles became the live line under the tab's name; the desktop keeps them. */}
      {desktop ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: px, marginBottom: 20 }}>
          <StatTile icon="wallet" label="Earned" value={w ? formatINR(w.earnedMinor) : '–'} />
          <StatTile icon="check" label="Completed" value={String(w?.jobsDone ?? '–')} tone="blue" />
          <StatTile icon="play" label="Active" value={String(w?.jobsLive ?? '–')} tone="gold" />
          <StatTile icon="trending" label="Success" value={success} tone="purple" />
        </View>
      ) : null}
    </>
  );

  const titleRow = desktop ? null : (
    <TabTitle
      title="My work"
      live={guest ? null : myWorkLine({ earned: w ? formatINR(w.earnedMinor) : null, done: w ? w.jobsDone : null, active: w ? w.jobsLive : null, success })}
      action={
        <Pressable
          onPress={() => go('listing')}
          accessibilityRole="button"
          accessibilityLabel="Offer a service"
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: t.colors.btn, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14, opacity: pressed ? 0.8 : 1 })}
        >
          <Icon name="plus" size={15} color={t.colors.onBtn} />
          <RNText style={tx('800', 13.5, t.colors.onBtn)}>Offer a service</RNText>
        </Pressable>
      }
    />
  );

  // The only card in the list below is not said again in the box over it (Saved and My services are other lists).
  const needsCard = <NeedsNow items={needsBesides(needItems, tab <= TAB.closed && list.length === 1 ? list[0]!.taskId : undefined)} onPick={onNeed} desktop={desktop} side="earn" />;

  const savedCard = (task: TaskWithPoster, i: number) => (
    <WorkCard
      key={task.id}
      task={task}
      index={i}
      saved={savedIds.has(task.id)}
      quoted={offers.has(task.id)}
      commission={fees.commission}
      onOpen={() => go('taskDetail', { row: taskToFeedRow(task) })}
      onApply={() => go('taskDetail', { row: taskToFeedRow(task), focus: 'offer' })}
      onToggleSave={() => unsaveConfirm.ask(() => void unsave(task.id))}
    />
  );
  const workerCard = (row: ViewRow, i: number) => (
    <WorkerCard
      key={`${row.taskId}-${i}`}
      {...cardFor(row)}
      index={i}
      onChat={() => row.taskId && go('chat', { taskId: row.taskId, title: row.title })}
    />
  );

  // Saved and My services keep their cards on every size.
  const savedOrServices =
    tab === TAB.services ? (
      listings.length === 0 ? (
        <EmptyState
          icon="tag"
          title="No services listed yet"
          body="Offer what you do — “I will design your logo, from ₹800” — and customers can hire you straight from it."
          actionLabel="Offer a service"
          onAction={() => go('listing')}
        />
      ) : (
        <>
          <Grid>
            {listings.map((task) => (
              <View key={task.id} style={{ marginTop: 12 }}>
                <ListingCard task={task} owner onPress={() => go('listing', { taskId: task.id })} />
              </View>
            ))}
          </Grid>
          <Pressable
            onPress={() => go('listing')}
            accessibilityRole="button"
            style={{ marginTop: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 14, borderRadius: 14, borderWidth: 1, borderStyle: 'dashed', borderColor: t.colors.accentBorder }}
          >
            <Icon name="plus" size={15} color={t.colors.accentDeep} />
            <RNText style={tx('700', 13, t.colors.accentDeep)}>Offer another service</RNText>
          </Pressable>
        </>
      )
    ) : tab === TAB.saved ? (
      (saved ?? []).length === 0 ? (
        <EmptyState icon="bookmark" title="No saved tasks" body="Tap the bookmark on any task to keep it here." actionLabel="Browse tasks" onAction={() => go('explore')} />
      ) : (
        <Grid>{(saved ?? []).map(savedCard)}</Grid>
      )
    ) : null;

  const emptyList =
    list.length === 0 ? (
      <EmptyState
        icon="briefcase"
        title={
          tab === TAB.active
            ? 'No active tasks'
            : tab === TAB.sent
              ? 'No pending offers'
              : tab === TAB.results
                ? received
                  ? 'No offers received'
                  : 'No turned-down offers'
                : 'Nothing closed yet'
        }
        body={
          tab === TAB.active
            ? 'Pick tasks from Explore to start working and earning.'
            : tab === TAB.results
              ? received
                ? 'When a customer picks your offer or invites you, it shows up here.'
                : 'If a customer picks someone else, declines, or closes the task, you see it here with the reason.'
              : undefined
        }
        actionLabel={tab === TAB.results && !received ? undefined : 'Browse tasks'}
        onAction={tab === TAB.results && !received ? undefined : () => go('explore')}
      />
    ) : null;

  const cardFor = (row: ViewRow) => ({
    row,
    task: row.taskId ? (taskById.get(row.taskId) ?? null) : null,
    customer: row.taskId ? customers.get(row.taskId) : undefined,
    sentAt: row.taskId ? sentAt.get(row.taskId) : undefined,
    rates: fees,
    onOpen: () => openWorkRow(row),
    onMenu: row.cancellable && row.taskId ? () => setJobMenu(row) : undefined,
  });

  // Offer results: two chips, each with its own count (plan 1.40 B).
  const chipsRow =
    tab === TAB.results ? (
      <View style={{ paddingHorizontal: px, paddingTop: desktop ? 0 : 4, paddingBottom: desktop ? 0 : 4 }}>
        <PillTabs
          inset={0}
          tabs={RESULT_CHIPS.map((c) => (rows === null ? { label: c.label } : c.key === 'received' ? { label: c.label, count: lists.received.length } : moreClosed ? { label: c.label } : { label: c.label, count: lists.notAccepted.length }))}
          active={received ? 0 : 1}
          onPick={(i) => setChip(RESULT_CHIPS[i]!.key)}
        />
      </View>
    ) : null;

  const results = (
    <View style={{ paddingHorizontal: px, paddingTop: 4 }}>
      {rows === null || waiting ? (
        [0, 1].map((i) => <Shimmer key={i} height={90} style={{ marginTop: 12 }} />)
      ) : failed && rows.length === 0 ? (
        <LoadFailed onRetry={() => void refresh()} />
      ) : savedOrServices ? (
        savedOrServices
      ) : emptyList ? (
        emptyList
      ) : (
        <Grid>{list.map(workerCard)}</Grid>
      )}
    </View>
  );

  // Phone rows, in order; the tab pills are the fourth, and sticky. The long lists (work and saved tasks) are one
  // row per card, so only those near the screen are drawn; everything else is the one block `results`.
  const phoneRows = (): ListRow[] => {
    const head: ListRow[] = [
      { key: 'guest', node: () => guestBlock },
      { key: 'stats', node: () => statsBlock },
      { key: 'needs', node: () => needsCard },
      {
        // Sticky: the tab pills stay in view while the list scrolls (row 3).
        key: 'tabs',
        node: () =>
          guest ? null : (
            <View style={{ backgroundColor: t.colors.bg, paddingTop: 16, paddingBottom: 6 }}>
              <PillTabs tabs={WORKER_TABS.map((x, i) => (rows === null ? { label: x } : { label: x, count: counts[i] }))} active={tab} onPick={setTab} />
            </View>
          ),
      },
      { key: 'chips', node: () => (guest ? null : chipsRow) },
    ];
    const settled = rows !== null && !waiting && !(failed && rows.length === 0);
    const long = !settled ? null : tab === TAB.saved ? (saved?.length ? saved : null) : tab <= TAB.closed && list.length ? list : null;
    if (!long) return [...head, { key: 'results', node: () => results }];
    const cards = (from: number, n: number) =>
      tab === TAB.saved ? saved!.slice(from, from + n).map((task, j) => savedCard(task, from + j)) : list.slice(from, from + n).map((row, j) => workerCard(row, from + j));
    return [
      ...head,
      ...chunk<unknown>(long, columns).map((_, n) => {
        const from = n * columns;
        return {
          key: tab === TAB.saved ? saved![from]!.id : `${tab}${tab === TAB.results ? chip : ''}-${list[from]!.taskId}-${from}`,
          node: () => (
            <View style={{ paddingHorizontal: px, paddingTop: n === 0 ? 4 : undefined }}>
              <Grid>{cards(from, columns)}</Grid>
            </View>
          ),
        };
      }),
    ];
  };

  const isTable = tab <= TAB.closed && rows !== null && !(failed && rows.length === 0) && !emptyList;
  const closedTotal = tab === TAB.closed && moreClosed ? Math.max(list.length, counts[TAB.closed] ?? 0) : list.length;
  const table = (
    <DeskTableCard
      columns={WORKER_COLUMNS}
      table={isTable}
      toolbarLeft={
        guest ? (
          <RNText style={tx('800', 15, t.colors.ink)}>Saved on this phone</RNText>
        ) : (
          <View style={{ gap: 10 }}>
            <SegmentedTabs
              tabs={WORKER_TABS.map((x, i) => ({ key: x, label: x, count: rows === null ? undefined : counts[i] }))}
              value={WORKER_TABS[tab] ?? WORKER_TABS[0]!}
              onChange={(k) => setTab(WORKER_TABS.indexOf(k))}
            />
            {chipsRow}
          </View>
        )
      }
      footer={
        isTable ? (
          <TableFooter
            shown={Math.min(limit, list.length)}
            total={closedTotal}
            noun={received && tab === TAB.results ? 'offers received' : tab === TAB.results ? 'not accepted' : WORKER_NOUN[tab]!}
            onMore={() => {
              setLimit((n) => n + DESK_PAGE);
              if (pastTab && limit + DESK_PAGE > list.length) nextClosed();
            }}
          />
        ) : null
      }
    >
      {isTable ? (
        list.slice(0, limit).map((row, i) => <WorkerDeskRow key={`${row.taskId}-${i}`} first={i === 0} {...cardFor(row)} />)
      ) : (
        <View style={{ paddingHorizontal: 20, paddingBottom: 20, paddingTop: 8 }}>{results}</View>
      )}
    </DeskTableCard>
  );

  return (
    <Screen padded={false}>
      <AppHeader />
      {titleRow}
      {portal}
      {desktop ? (
        // Desktop: the Closed table has its "Show more" button; the Saved cards load on scroll.
        <ListPage scrollProps={{ refreshControl, contentContainerStyle: LIST_SCROLL, onScroll: tab === TAB.saved ? onScroll : undefined, scrollEventThrottle: 200 }}>
          {guest ? (
            <View style={{ marginBottom: 16 }}>
              <GuestAccountCard
                icon="briefcase"
                heading="Your tasks need an account"
                body="Offers you send, tasks you win and what you earn show up here once your account is made."
              />
            </View>
          ) : null}
          {statsBlock}
          {needsCard}
          {table}
        </ListPage>
      ) : (
        <FlatList
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: 32 }}
          refreshControl={refreshControl}
          data={phoneRows()}
          keyExtractor={rowKey}
          renderItem={drawRow}
          stickyHeaderIndices={guest ? undefined : [3]}
          initialNumToRender={4 + FIRST_CARDS}
          windowSize={11}
          onEndReached={loadNext ? () => loadNext() : undefined}
          onEndReachedThreshold={1}
        />
      )}
      <BottomSheet visible={jobMenu !== null} onClose={() => setJobMenu(null)} title={jobMenu?.title}>
        <MenuRow
          icon="close"
          label={LEAVE_LABEL}
          onPress={() => {
            const id = jobMenu?.taskId;
            setJobMenu(null);
            if (id) setLeaving(leavingJob(id, taskById.get(id)));
          }}
        />
      </BottomSheet>
      <LeaveJobDialog job={leaving} onClose={() => setLeaving(null)} onLeft={() => void refresh()} />
      {unsaveConfirm.dialog}
    </Screen>
  );
}
