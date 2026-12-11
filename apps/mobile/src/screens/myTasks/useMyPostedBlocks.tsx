import { countOrDash } from '../../lib/taskStatusText';
import { View, Text as RNText, Animated, Pressable, TextInput } from 'react-native';
import { cardSurface } from '../../components/ui';
import { TabTitle } from '../../components/TabTitle';
import { myTasksLine } from '../../lib/tabLines';
import { Icon } from '../../components/Icon';
import { EmptyState, LoadFailed, Pill, timeAgo, useSwipeTabs } from '../../components/kit';
import { tx } from '../../components/primitives';
import { ring } from '../../providers/ThemeProvider';
import { GuestNote } from '../../components/GuestBits';
import { getTaskDetail, type Profile, type Task } from '../../data/api';
import { openPostedTask } from '../../lib/taskRows';
import { needsBesides } from '../../lib/myTasksBoard';
import { AlertsCard } from '../../components/AlertsCard';
import { useDesktopHeaderPortal } from '../../components/pageHeader';
import { NeedsNow } from '../../components/myTasks/NeedsNow';
import { PosterCard } from '../../components/myTasks/PosterCard';
import { CrewPostCard } from '../../components/myTasks/CrewPostCard';
import { type PostUnit } from '../../lib/crewCards';
import { DeskTiles } from '../../components/myTasks/DeskTiles';
import { HeaderButton } from '../../components/myTasks/bits';
import { POSTER_TABS } from './shared';
import { useMyPostedState } from './useMyPostedState';

export function useMyPostedBlocks(s: ReturnType<typeof useMyPostedState>) {
  const { t, desktop, px, go, flash, guest, tasks, quotes, freshOffers, tab, q, setQ, needs, searchOpen, setSearchOpen, setDraftsOpen, setMenu, setKeepIt, setTopUp, setDateFor, setNotify, failed, drafts, setConfirmDraft, people, refresh, needCount, counts, shown, waiting, payTextOf, heldTextOf, closedTextOf, reviewCount, needItems, onNeed, review, pickTab, toggleNeeds } = s;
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
  // Spending is on its own page (Settings → Spending insights). What to review now sits in the Needs you now card under it.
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

  return { ...s, portal, guestNote, countsUnknown, summaryTiles, summary, titleRow, onlyUnit, needsCard, alerts, searchBox, needsPill, draftRows, draftsBlock, draftsPill, empty, notifyFor, cardProps, crewProps, card, swipe, swiped };
}
