import { View, FlatList } from 'react-native';
import { Screen } from '../../components/ui';
import { AppHeader } from '../../components/AppHeader';
import { BottomSheet, MenuRow } from '../../components/kit';
import { GuestAccountCard } from '../../components/GuestBits';
import { LEAVE_LABEL, LeaveJobDialog, leavingJob } from '../../components/LeaveJobDialog';
import { ListPage } from '../../components/ListPage';
import { LIST_SCROLL, rowKey, drawRow, FIRST_CARDS, TAB } from './shared';
import { useMyWorkState } from './useMyWorkState';
import { buildMyWorkBlocks } from './buildMyWorkBlocks';

export function MyWork() {
  const s1 = useMyWorkState();
  const { desktop, guest, tab, taskById, unsaveConfirm, jobMenu, setJobMenu, leaving, setLeaving, refresh, loadNext, onScroll, refreshControl, portal } = s1;
  const s2 = buildMyWorkBlocks(s1);
  const { statsBlock, titleRow, needsCard, phoneRows, table } = s2;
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
