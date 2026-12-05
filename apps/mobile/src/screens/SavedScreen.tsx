import { useEffect, useState } from 'react';
import { FlatList, Text as RNText } from 'react-native';
import { Screen } from '../components/ui';
import { EmptyState, Grid, LoadFailed, Shimmer, TopBar } from '../components/kit';
import { tx } from '../components/primitives';
import { ListPage } from '../components/ListPage';
import { CONTENT_INSET } from '../navigation/DesktopPage';
import { useLayout } from '../lib/layout';
import { useTheme } from '../providers/ThemeProvider';
import { WorkCard } from '../components/WorkCard';
import { useFees } from '../lib/useFees';
import { useUnsaveConfirm } from '../components/UnsaveConfirm';
import { BidSheet } from '../components/BidSheet';
import { useNav } from '../providers/NavProvider';
import { useActions } from '../providers/AppStateProvider';
import { useMode } from '../providers/ModeProvider';
import { attachPosters, getTask, myPastCounts, type Task, type TaskWithPoster } from '../data/api';
import { useAuth } from '../providers/AuthProvider';
import { loadGuestSavedTasks, setGuestSaved } from '../lib/guestSaves';
import { listSavedTasks, setSaved } from '../data/extras';
import { taskToFeedRow } from '../lib/openTask';
import { useMyOffers } from '../lib/useMyOffers';
import { nearEnd } from '../lib/pagedPast';
import { usePaged } from '../lib/usePaged';

// The desktop page's scroll content: ListPage's own padding, plus the inset the page header's content sits at.
const LIST_SCROLL = { paddingTop: 8, paddingBottom: 28, paddingHorizontal: CONTENT_INSET } as const;

/** Fewer cards than this with more saved on the server (after removing some): read the next page without a scroll. */
const FEW = 10;

/** Tasks saved for later, from the bookmark on any task card. */
export function SavedScreen() {
  const t = useTheme();
  // Desktop: a ListPage (the count in the toolbar, the cards in a grid). Everywhere else the screen is drawn as before.
  const { desktop } = useLayout();
  const { back, go } = useNav();
  const { flash } = useActions();
  const { commission } = useFees();
  const { setMode } = useMode();
  const { guest, userId } = useAuth();
  const [rows, setRows] = useState<TaskWithPoster[] | null>(null);
  const [bidTask, setBidTask] = useState<Task | null>(null);
  // The read failed (offline, server hiccup): say so with a retry, not "Nothing saved yet".
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const offers = useMyOffers(userId, (rows ?? []).map((r) => r.id), !guest);
  const unsaveConfirm = useUnsaveConfirm();
  // A page at a time, more as the end is reached (F17). A guest's saves are on this phone and come whole.
  const { wanted, more, done, next } = usePaged();
  const [total, setTotal] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    (guest ? loadGuestSavedTasks(getTask) : listSavedTasks({ limit: wanted }))
      .then(async (r) => ({ got: r.length, list: await attachPosters(r) }))
      .then(({ got, list }) => {
        if (!alive) return;
        setRows(list);
        done(wanted, guest ? 0 : got);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [guest, tick, wanted, done]);

  // How many are saved in all, for the desktop's count while only some are loaded.
  useEffect(() => {
    if (!more) return;
    let alive = true;
    void myPastCounts('worker')
      .then((c) => alive && setTotal(c.saved))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [more, tick]);

  useEffect(() => {
    if (more && rows && rows.length < FEW) next();
  }, [more, rows, next]);

  const count = more ? Math.max(rows?.length ?? 0, total ?? 0) : (rows?.length ?? 0);
  const onScroll = (e: Parameters<typeof nearEnd>[0]) => {
    if (nearEnd(e)) next();
  };

  const unsave = async (id: string) => {
    setRows((r) => (r ?? []).filter((x) => x.id !== id));
    setTotal((n) => (n == null ? n : Math.max(0, n - 1)));
    try {
      if (guest) await setGuestSaved(id, false);
      else await setSaved(id, false);
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not update saved');
    }
  };

  const card = (task: TaskWithPoster, i: number) => (
    <WorkCard
      key={task.id}
      task={task}
      index={i}
      saved
      quoted={offers.has(task.id)}
      commission={commission}
      onOpen={() => go('taskDetail', { row: taskToFeedRow(task) })}
      onApply={() => setBidTask(task)}
      onToggleSave={() => unsaveConfirm.ask(() => void unsave(task.id))}
    />
  );

  // What stands in place of the cards: loading, the retry card or "nothing yet".
  const instead =
    failed && rows === null ? (
      <LoadFailed onRetry={() => setTick((n) => n + 1)} />
    ) : rows === null || (rows.length === 0 && more && !failed) ? (
      <Shimmer height={120} />
    ) : rows.length === 0 ? (
      <EmptyState
        icon="bookmark"
        title="Nothing saved yet"
        body="Tap the bookmark on any task to keep it here."
        actionLabel="Find work"
        onAction={() => {
          setMode('worker');
          go('explore');
        }}
      />
    ) : null;

  return (
    <Screen padded={false}>
      <TopBar title="Saved tasks" subtitle="Tasks you saved for later" onBack={back} />
      {desktop ? (
        <ListPage
          scrollProps={{ contentContainerStyle: LIST_SCROLL, onScroll, scrollEventThrottle: 200 }}
          toolbar={{
            right:
              count > 0 ? (
                <RNText style={tx('600', 13, t.colors.muted, { fontVariant: ['tabular-nums'] })}>
                  {count === 1 ? '1 saved task' : `${count} saved tasks`}
                </RNText>
              ) : undefined,
          }}
        >
          {instead ?? <Grid>{(rows ?? []).map(card)}</Grid>}
        </ListPage>
      ) : (
        // Only the cards near the screen are drawn (review C9).
        <FlatList
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28 }}
          data={instead ? [] : (rows ?? [])}
          keyExtractor={(task) => task.id}
          renderItem={({ item, index }) => card(item, index)}
          ListEmptyComponent={instead ?? undefined}
          initialNumToRender={8}
          windowSize={11}
          onEndReached={() => next()}
          onEndReachedThreshold={1}
        />
      )}
      <BidSheet task={bidTask} visible={bidTask !== null} onClose={() => setBidTask(null)} />
      {unsaveConfirm.dialog}
    </Screen>
  );
}
