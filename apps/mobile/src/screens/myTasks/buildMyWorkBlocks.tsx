import { View, Text as RNText, Pressable } from 'react-native';
import { formatINR } from '../../components/ui';
import { TabTitle } from '../../components/TabTitle';
import { myWorkLine } from '../../lib/tabLines';
import { Icon } from '../../components/Icon';
import { EmptyState, Grid, LoadFailed, PillTabs, Shimmer, StatTile } from '../../components/kit';
import { WorkCard } from '../../components/WorkCard';
import { tx } from '../../components/primitives';
import { GuestAccountCard } from '../../components/GuestBits';
import { type TaskWithPoster } from '../../data/api';
import { RESULT_CHIPS } from '../../lib/workTabs';
import { chunk } from '../../lib/chunk';
import { type ViewRow } from '../../lib/taskRows';
import { needsBesides } from '../../lib/myTasksBoard';
import { ListingCard } from '../../components/ListingCard';
import { AlertsCard } from '../../components/AlertsCard';
import { taskToFeedRow } from '../../lib/openTask';
import { SegmentedTabs } from '../../components/ListPage';
import { NeedsNow } from '../../components/myTasks/NeedsNow';
import { WorkerCard } from '../../components/myTasks/WorkerCard';
import { DeskTableCard, TableFooter, WORKER_COLUMNS, WorkerDeskRow } from '../../components/myTasks/DeskTable';
import { DESK_PAGE, ListRow, WORKER_TABS, WORKER_NOUN, TAB } from './shared';
import { useMyWorkState } from './useMyWorkState';

export function buildMyWorkBlocks(s: ReturnType<typeof useMyWorkState>) {
  const { t, desktop, px, go, guest, fees, setTab, chip, setChip, tab, rows, taskById, sentAt, customers, saved, listings, savedIds, unsaveConfirm, setJobMenu, failed, limit, setLimit, columns, moreClosed, nextClosed, offers, refresh, lists, received, list, counts, pastTab, waiting, w, success, openWorkRow, needItems, onNeed, unsave } = s;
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

  return { ...s, guestBlock, statsBlock, titleRow, needsCard, savedCard, workerCard, savedOrServices, emptyList, cardFor, chipsRow, results, phoneRows, isTable, closedTotal, table };
}
