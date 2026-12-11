import { View } from 'react-native';
import { Grid, PillTabs, Shimmer } from '../../components/kit';
import { ShowMore } from '../../components/ShowMore';
import { chunk } from '../../lib/chunk';
import { SegmentedTabs } from '../../components/ListPage';
import { CrewPostCard } from '../../components/myTasks/CrewPostCard';
import { DeskTableCard, POSTER_COLUMNS, PosterDeskRow, TableFooter } from '../../components/myTasks/DeskTable';
import { DESK_PAGE, ListRow, PHONE_FIRST, POSTER_TABS, TAB_NOUN } from './shared';
import { useMyPostedBlocks } from './useMyPostedBlocks';

export function buildMyPostedRows(s: ReturnType<typeof useMyPostedBlocks>) {
  const { t, desktop, px, tab, q, needs, searchOpen, limit, setLimit, phoneLimit, setPhoneLimit, columns, morePast, nextPast, counts, historyTab, shown, waiting, heldTextOf, pickTab, guestNote, countsUnknown, needsCard, alerts, searchBox, needsPill, draftsPill, empty, cardProps, crewProps, card, swiped } = s;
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

  return { ...s, listRows, table, kids, add, stickyAt };
}
