import { View, FlatList } from 'react-native';
import { Screen } from '../../components/ui';
import { AppHeader } from '../../components/AppHeader';
import { BottomSheet, ConfirmDialog, MenuRow } from '../../components/kit';
import { DateTimeSheet } from '../../components/DateTimeSheet';
import { dueFor } from '../../lib/taskBrief';
import { removeDraft } from '../../lib/drafts';
import { KeepTaskSheet } from '../../components/KeepTaskSheet';
import { TopUpSheet } from '../../components/TopUpSheet';
import { canTopUp } from '../../lib/topUp';
import { type Task } from '../../data/api';
import { closeMoveOf } from '../../lib/myTasksBoard';
import { OPEN_DATE_NOTE } from '../../lib/consequences';
import { ListPage } from '../../components/ListPage';
import { NotifyHelperSheet } from '../../components/NotifyHelperSheet';
import { LIST_SCROLL, rowKey, drawRow, FIRST_CARDS } from './shared';
import { useMyPostedState } from './useMyPostedState';
import { useMyPostedBlocks } from './useMyPostedBlocks';
import { buildMyPostedRows } from './buildMyPostedRows';

export function MyPosted() {
  const s1 = useMyPostedState();
  const { desktop, go, flash, draftOwner, setTasks, draftsOpen, setDraftsOpen, menu, setMenu, closing, keepIt, setKeepIt, confirmClose, setConfirmClose, topUp, setTopUp, dateFor, setDateFor, notify, setNotify, drafts, setDrafts, confirmDraft, setConfirmDraft, load, closeWordsFor, close, changeDate, moveClosed, refreshControl } = s1;
  const s2 = useMyPostedBlocks(s1);
  const { portal, guestNote, summary, titleRow, needsCard, alerts, draftRows, draftsBlock } = s2;
  const s3 = buildMyPostedRows(s2);
  const { table, kids, stickyAt } = s3;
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
