import { useNav } from '../providers/NavProvider';
import { View, Text as RNText, ScrollView, Platform, RefreshControl } from 'react-native';
import { Screen, formatINR } from '../components/ui';
import { Badge, BottomSheet, ConfirmDialog, EmptyState, IconButton, LoadFailed, SwipeTabs, MenuRow, PrimaryButton, Shimmer, TopBar, UnderlineTabs } from '../components/kit';
import { tx } from '../components/primitives';
import { ReportSheet } from '../components/ReportSheet';
import { ShareSheet } from '../components/ShareSheet';
import { DateTimeSheet } from '../components/DateTimeSheet';
import { ReportProblemSheet } from '../components/ReportProblemSheet';
import { canGiveMoreTime, canReportTask, moreTimeStart } from '../lib/taskRights';
import { dueFor } from '../lib/taskBrief';
import { saveTemplate } from '../lib/postTemplatesStore';
import { reportError } from '../lib/errors';
import { hireFineNote } from '../lib/closeTaskText';
import { KeepTaskSheet } from '../components/KeepTaskSheet';
import { TopUpSheet } from '../components/TopUpSheet';
import { HuntPosterPanel } from '../components/Hunt';
import { isHunt } from '../lib/hunt';
import { showAssignmentChip } from '../lib/taskStatusText';
import { HireConfirm } from '../components/HireMoneyFlow';
import { declineOfferWords, moreTimeNote, OPEN_DATE_NOTE } from '../lib/consequences';
import { useTaskManageState } from './taskManage/useTaskManageState';
import { buildTaskManageFacts } from './taskManage/buildTaskManageFacts';
import { buildTaskManageCards } from './taskManage/buildTaskManageCards';
import { buildTaskManageOffers } from './taskManage/buildTaskManageOffers';

/**
 * One of my tasks, as its poster manages it: the overview (description,
 * milestones, what has happened, the details) and the work (quotes while it is
 * open, the worker once someone is on it). Every action routes into the
 * existing flows -- compare, escrow, active, confirm, review -- so the money
 * rules stay in the one place they already live.
 */
// Keyed by the task, so opening another task in the same place on the web never keeps the last one's typed
// proof, picks or filters on screen (the same as TaskDetailScreen).
export function TaskManageScreen() {
  const { params } = useNav();
  return <TaskManageBody key={typeof params.taskId === 'string' ? params.taskId : ''} />;
}

function TaskManageBody() {
  const s1 = useTaskManageState();
  const { fees, t, desktop, params, back, go, flash, userId, detail, bids, declineQ, declineAsk, setDeclineAsk, tab, setTab, share, menu, setMenu, closing, keepIt, setKeepIt, topUp, setTopUp, confirmClose, setConfirmClose, scrollRef, dateOpen, setDateOpen, reporting, setReporting, refreshing, loadFailed, setLoadFailed, selecting, setSelecting, reportingOffer, setReportingOffer, locking, load, refresh } = s1;
  if (detail === undefined && loadFailed) {
    return (
      <Screen padded={false}>
        <TopBar title="Task" onBack={back} />
        <LoadFailed
          title="Couldn’t load this task"
          onRetry={() => {
            setLoadFailed(false);
            void load().catch((e) => {
              reportError(e, 'task-manage');
              setLoadFailed(true);
            });
          }}
        />
      </Screen>
    );
  }
  if (detail === undefined) {
    return (
      <Screen padded={false}>
        {/* Desktop: the title is the page header's, so the page does not repeat it. */}
        <TopBar title={desktop && typeof params.title === 'string' && params.title ? params.title : 'Task'} onBack={back} />
        <View style={{ paddingHorizontal: 20, gap: 12 }}>
          {/* The row you tapped already told us the title: show it now rather than a grey box. */}
          {typeof params.title === 'string' && params.title ? (
            desktop ? null : <RNText style={tx('800', 22, t.colors.ink, { letterSpacing: -0.6 })}>{params.title}</RNText>
          ) : (
            <Shimmer height={60} />
          )}
          <Shimmer height={200} />
        </View>
      </Screen>
    );
  }
  if (detail === null) {
    return (
      <Screen padded={false}>
        <TopBar title="Task" onBack={back} />
        <EmptyState icon="list" title="This task could not be found" body="It may have been removed." />
      </Screen>
    );
  }
  const s2 = buildTaskManageFacts(s1, detail);
  const { task, assignment, badge, row, hunting, cancelPct, fineOf, closeWords, primary, lockSelected, close, changeDate } = s2;
  const s3 = buildTaskManageCards(s2);
  const { sideBySide, offersLabel, datePassed, shareTask, overview } = s3;
  const s4 = buildTaskManageOffers(s3);
  const { offers, colHead } = s4;
  return (
    <Screen padded={false}>
      <TopBar
        title={task.title}
        onBack={back}
        right={<IconButton icon="dots" label="Task options" onPress={() => setMenu(true)} />}
      />
      {/* On the web the chips tuck up under the in-page title; on a phone the title is the native header,
          and pulled up under it the chips' tops were cut off (P1-18). */}
      <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 20, marginTop: Platform.OS === 'web' ? -4 : 8 }}>
        <Badge label={badge.label} tone={badge.tone} />
        {isHunt(task) || showAssignmentChip(task.status) ? (
          <Badge
            label={isHunt(task) ? 'Hunt' : task.assignment_mode === 'auto' ? 'Auto-hire' : 'Choose from offers'}
            tone={isHunt(task) ? 'gold' : 'neutral'}
          />
        ) : null}
      </View>
      {sideBySide || hunting ? null : (
        <View style={{ marginTop: 10 }}>
          {/* While the task is open the second tab is where quotes land; once
              someone is hired it is where that worker is. */}
          <UnderlineTabs
            tabs={['Overview', task.status === 'OPEN' ? `Worker offers${bids.length ? ` (${bids.length})` : ''}` : 'Worker']}
            active={tab}
            onPick={setTab}
          />
        </View>
      )}

      {hunting ? (
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 24 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}
        >
          <HuntPosterPanel task={task} onChanged={() => void load().catch((e) => reportError(e, 'task-manage'))} />
          {overview}
        </ScrollView>
      ) : sideBySide ? (
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}
        >
          <View style={{ flexDirection: 'row', gap: 20, alignItems: 'flex-start' }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              {colHead('list', 'Overview')}
              {overview}
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              {colHead('users', offersLabel)}
              {offers}
            </View>
          </View>
        </ScrollView>
      ) : (
        <SwipeTabs index={tab} count={2} onChange={setTab}>
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}
        >
          {tab === 0 ? overview : offers}
        </ScrollView>
        </SwipeTabs>
      )}

      {primary && !hunting ? (
        <View
          style={{
            paddingHorizontal: 20,
            paddingBottom: 16,
            paddingTop: 6,
            // Desktop: a button of its own width at the right, not one the width of the page.
            ...(desktop ? { alignItems: 'flex-end', borderTopWidth: 1, borderTopColor: t.colors.line, marginHorizontal: 20, paddingHorizontal: 0, paddingTop: 14 } : null),
          }}
        >
          <PrimaryButton
            label={primary.label}
            onPress={primary.onPress}
            style={desktop ? { minWidth: 260, paddingHorizontal: 32 } : undefined}
          />
        </View>
      ) : null}

      <DateTimeSheet
        visible={dateOpen}
        title={task.status === 'OPEN' ? 'Close this task by' : 'Give more time until'}
        subtitle={task.status === 'OPEN' ? OPEN_DATE_NOTE : moreTimeNote(task.status, cancelPct)}
        confirmLabel={task.status === 'OPEN' ? 'Set closing time' : 'Give more time'}
        initial={task.status !== 'OPEN' ? moreTimeStart(task, Date.now()) : task.due_at && new Date(task.due_at).getTime() > Date.now() ? new Date(task.due_at) : dueFor('2days')}
        onCancel={() => setDateOpen(false)}
        onConfirm={(d) => void changeDate(d)}
        onOpenEnded={task.status === 'OPEN' ? () => void changeDate(null) : undefined}
        openEndedLabel={datePassed ? 'Keep no fixed date' : undefined}
      />
      <ReportProblemSheet taskId={task.id} visible={reporting} onClose={() => setReporting(false)} onReported={() => void load().catch((e) => reportError(e, 'task-manage'))} />
      <BottomSheet visible={menu} onClose={() => setMenu(false)} title="Task options">
        {task.status === 'OPEN' ? (
          <MenuRow icon="share" label="Share this task" sub="Optional: send its link to a group or friend" onPress={() => { setMenu(false); shareTask(); }} />
        ) : null}
        <MenuRow icon="help" label="Get help with this task" sub="Write to the TaskDrop team" onPress={() => { setMenu(false); go('contact', { taskId: task.id, taskTitle: task.title, topic: 'task' }); }} />
        <MenuRow icon="copy" label="Create similar" sub="Start a new post from this one" onPress={() => { setMenu(false); go('aiPost', { similar: task }); }} />
        {task.status === 'OPEN' ? (
          <MenuRow icon="trending" label="Promote this task" sub="Pay to show it to more people" onPress={() => { setMenu(false); go('promote', { taskId: task.id }); }} />
        ) : null}
        {userId ? (
          <MenuRow
            icon="bookmark"
            label="Save as template"
            sub="Start your next post from this one in one tap"
            onPress={() => {
              setMenu(false);
              void saveTemplate(userId, { title: task.title, description: task.description, category: task.category, budget: Math.round(task.benchmark_minor / 100) }).then((ok) =>
                flash(ok ? 'Saved. It shows under Your templates when you post.' : 'Couldn’t save the template. Try again.'),
              );
            }}
          />
        ) : null}
        {task.status === 'OPEN' ? (
          <MenuRow icon="calendar" label="Change the date" sub="A new date, or no fixed date" onPress={() => { setMenu(false); setDateOpen(true); }} />
        ) : canGiveMoreTime(task) ? (
          <MenuRow icon="calendar" label="Give more time" sub="Move the agreed date later" onPress={() => { setMenu(false); setDateOpen(true); }} />
        ) : null}
        {canReportTask('poster', task, Date.now()) ? (
          <MenuRow icon="flag" label="Report a problem" sub="The payment stays held until our team decides" onPress={() => { setMenu(false); setReporting(true); }} />
        ) : null}
        {assignment ? (
          <MenuRow icon="chat" label="Message the worker" onPress={() => { setMenu(false); go('chat', { taskId: task.id, title: task.title }); }} />
        ) : null}
        {row.cancellable ? (
          <MenuRow
            icon="close"
            label="Delete task"
            sub={closeWords.sub}
            danger
            onPress={() => {
              setMenu(false);
              setKeepIt(true);
            }}
          />
        ) : null}
      </BottomSheet>

      <KeepTaskSheet
        task={keepIt ? task : null}
        hasWorker={Boolean(assignment)}
        flash={flash}
        onKeep={() => setKeepIt(false)}
        onDelete={() => { setKeepIt(false); setConfirmClose(true); }}
        onTopUp={() => setTopUp(true)}
        onSimilar={(k) => go('aiPost', { similar: k })}
        onMessage={(k) => go('chat', { taskId: k.id, title: k.title })}
      />
      <TopUpSheet
        task={topUp ? task : null}
        onClose={() => setTopUp(false)}
        flash={flash}
        onRaised={() => void load().catch((e) => reportError(e, 'task-manage'))}
      />

      <ConfirmDialog
        visible={confirmClose}
        {...closeWords.alert}
        busy={closing}
        onCancel={() => setConfirmClose(false)}
        onConfirm={() => void close()}
      />

      <ConfirmDialog
        visible={declineAsk !== null}
        {...declineOfferWords(declineAsk?.name ?? 'The worker')}
        onCancel={() => setDeclineAsk(null)}
        onConfirm={() => {
          const d = declineAsk;
          setDeclineAsk(null);
          if (d) declineQ.current?.start(d.id);
        }}
      />

      <ShareSheet visible={share.open} item={share.item} onClose={share.close} flash={flash} />
      {/* Hire and pay (owner, 4 Dec 2026, V05): the price, how the money works in four steps, one Pay button. */}
      <HireConfirm
        visible={selecting !== null}
        name={selecting?.name ?? ''}
        priceMinor={selecting?.priceMinor ?? 0}
        feeRate={fees.posterFee}
        fineNote={hireFineNote({ fineMinor: fineOf(selecting?.priceMinor ?? 0), finePct: Math.round(cancelPct * 100), money: formatINR })}
        newDate={selecting?.newDate}
        busy={locking}
        onCancel={() => setSelecting(null)}
        onConfirm={() => void lockSelected()}
        onHelp={() => {
          setSelecting(null);
          go('contact', { topic: 'task', taskId: task.id, taskTitle: task.title });
        }}
        onReport={
          selecting?.workerId
            ? () => {
                setReportingOffer({ workerId: selecting.workerId as string, name: selecting.name });
                setSelecting(null);
              }
            : undefined
        }
      />
      <ReportSheet
        visible={reportingOffer !== null}
        onClose={() => setReportingOffer(null)}
        targetType="user"
        targetId={reportingOffer?.workerId ?? null}
        personId={reportingOffer?.workerId ?? null}
        personName={reportingOffer?.name}
      />
    </Screen>
  );
}
