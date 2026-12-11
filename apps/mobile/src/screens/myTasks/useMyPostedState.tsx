import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl } from 'react-native';
import { formatINR } from '../../components/ui';
import { formatDeadline } from '../../components/DateTimeSheet';
import { listDrafts, type PostDraft } from '../../lib/drafts';
import { useTheme } from '../../providers/ThemeProvider';
import { useNav, useFocusTick } from '../../providers/NavProvider';
import { cancelFineNow, closeTaskText } from '../../lib/closeTaskText';
import { useRunningPromotions } from '../../lib/useRunningPromotions';
import { useFees } from '../../lib/useFees';
import { FEES, posterEscrowCharge } from '@taskdrop/rules';
import { useActions } from '../../providers/AppStateProvider';
import { useAuth } from '../../providers/AuthProvider';
import { newOffers } from '../../lib/seenOffers';
import { loadSeenOffers, saveSeenOffers } from '../../lib/seenOffersStore';
import { GUEST_DRAFTS_OWNER } from '../../lib/guest';
import { cancelTask, countBidsByTask, listMyTasks, myPastCounts, myTaskPeople, setTaskClosed, setTaskDue, type MyTaskPerson, type Task } from '../../data/api';
import { mergeById } from '../../lib/pagedPast';
import { countsAlongside, noteOpen, openGuess } from '../../lib/offerCountsAlongside';
import { usePaged } from '../../lib/usePaged';
import { openPostedTask } from '../../lib/taskRows';
import { closeMoveOf, closedLine, isHired, posterNeeds, posterTabOf, type Need } from '../../lib/myTasksBoard';
import { settledMoney } from '../../lib/taskMoney';
import { messageOf } from '../../lib/errors';
import { useLayout } from '../../lib/layout';
import { groupPosts, mergeCrewNeeds, unitTab, unitTasks, type PostUnit } from '../../lib/crewCards';
import { type NotifyHelper } from '../../components/NotifyHelperSheet';
import { DESK_PAGE, PEOPLE_CHUNK, PHONE_FIRST, POSTER_TABS } from './shared';

export function useMyPostedState() {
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
      flash(task.funded_at ? 'Your refund has started. It goes back to the card or UPI you paid with.' : 'Task closed');
      // Show it closed now (round 7, P1-15); cancel_task itself starts the refund at the payment company.
      setTasks((prev) => (prev ? prev.map((x) => (x.id === task.id ? { ...x, status: 'CANCELLED' } : x)) : prev));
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

  return { t, desktop, px, go, flash, setOpenTask, userId, guest, fees, draftOwner, focusTick, tasks, setTasks, quotes, setQuotes, freshOffers, setFreshOffers, tab, setTab, q, setQ, needs, setNeeds, searchOpen, setSearchOpen, draftsOpen, setDraftsOpen, menu, setMenu, closing, setClosing, keepIt, setKeepIt, confirmClose, setConfirmClose, topUp, setTopUp, dateFor, setDateFor, notify, setNotify, refreshing, setRefreshing, failed, setFailed, drafts, setDrafts, confirmDraft, setConfirmDraft, people, setPeople, limit, setLimit, phoneLimit, setPhoneLimit, columns, pastWanted, morePast, pastRead, nextPast, allPast, pastCounts, setPastCounts, loadSeq, load, loadOrFail, refresh, units, needsProvider, needCount, loadedCounts, counts, historyTab, shown, shownCount, waiting, cancelPct, promoted, closeWordsFor, priceOf, payTextOf, heldTextOf, closedTextOf, close, changeDate, moveClosed, reviewCount, needItems, onNeed, review, refreshControl, pickTab, toggleNeeds };
}
