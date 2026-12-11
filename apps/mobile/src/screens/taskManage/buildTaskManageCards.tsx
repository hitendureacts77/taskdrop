import { HoldLine } from '../../components/HoldLine';
import { TaskPromotionResults } from '../../components/PromotionResultsCard';
import { View, Text as RNText, Pressable } from 'react-native';
import { formatINR, cardSurface } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { PrimaryButton, rupees, timeAgo } from '../../components/kit';
import { categoryLabel } from '../../components/WorkCard';
import { FadeIn, tx } from '../../components/primitives';
import { parseDescription } from '../../components/TaskDescription';
import { StepsCard, TaskCard } from '../../components/TaskCard';
import { taskCardLocation, taskCardRows } from '../../lib/taskCardRows';
import { roundHeadline } from '../../lib/inviteText';
import { roughPlace } from '../../lib/place';
import { taskShareItem } from '../../lib/links';
import { SendToRegularsButton } from '../../components/SendToRegularsButton';
import { toldLine } from '../../lib/toldHelpers';
import { formatDeadline } from '../../components/DateTimeSheet';
import { openDatePassed } from '../../lib/myTasksBoard';
import { settledMoney } from '../../lib/taskMoney';
import { reportError } from '../../lib/errors';
import { TaskOptionsPanel } from '../../components/TaskOptionsPanel';
import { PromoteMyTaskCard } from '../../components/PromoteMyTaskCard';
import { TaskQuestions } from '../../components/TaskQuestions';
import { huntPhase } from '../../lib/hunt';
import { paymentLine } from '../../lib/taskStatusText';
import { ReportCard, WorkTracker } from '../../components/TaskProgressCards';
import { workDeadline } from '../../lib/taskProgress';
import { buildTaskManageFacts } from './buildTaskManageFacts';

export function buildTaskManageCards(s: ReturnType<typeof buildTaskManageFacts>) {
  const { t, twoPane, go, flash, justPosted, detail, bids, share, told, promoteRef, promoteFlash, setDateOpen, invites, load, report, lastProof, task, assignment, worker, milestones, base, escrow, left, hunting, reportShown, trackShown, events, beforeHire } = s;
  const card = { ...cardSurface(t, 18), padding: 15, marginTop: 12 } as const;

  // Wide desktop (W4): Overview and the offers side by side, each under its
  // own heading, in place of the tabs, once the column has room for two panes
  // (lib/layout.ts). Narrower screens keep the tabs.
  const sideBySide = twoPane;
  const offersLabel = task.status === 'OPEN' ? `Worker offers${bids.length ? ` (${bids.length})` : ''}` : 'Worker';
  // An open post whose date passed with nobody picked: it is open with no fixed date now (plan 1.19 J).
  const datePassed = openDatePassed(task, Date.now());
  const lapsedAt = task.due_lapsed_at ?? (datePassed ? task.due_at : null);
  // The task's public link with its title and rough area, never the exact address (task 128).
  const shareTask = () => share.start(taskShareItem(task));
  // After posting: who can see the task, and a way to share it (Hire jade green). Opened straight from
  // posting (AiPostScreen passes posted), it says so and makes sharing the main button (task 128).
  const toldCard =
    task.status === 'OPEN' && !hunting && bids.length === 0 && task.kind !== 'service' ? (
      // A notice, not the task (owner, 4 Dec 2026, V04a): compact, icon on the left, its own tinted card.
      <View accessibilityRole="summary" style={{ ...card, padding: 14, backgroundColor: t.colors.accentSoft, borderColor: t.colors.accentBorder }}>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: t.colors.surface, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={justPosted ? 'check' : 'bell'} size={16} color={t.colors.accentDeep} />
          </View>
          <View style={{ flex: 1 }}>
            <RNText style={tx('800', 14.5, t.colors.accentDeep)}>{justPosted ? 'Your task is posted' : 'Waiting for offers'}</RNText>
            <RNText style={tx('500', 13, t.colors.text, { marginTop: 3, lineHeight: 19 })}>
              {task.loc_lat == null
                ? 'This task is remote, so workers anywhere can already see it.'
                : told
                  ? toldLine(told, (roughPlace(task.loc_label) ?? '').split(',')[0] || null, task.category)
                  : 'Workers nearby can already see your task.'}{' '}
              You will get a notification as soon as an offer comes in.
            </RNText>
          </View>
        </View>
        <RNText style={tx('500', 12, t.colors.muted, { marginTop: 10, lineHeight: 17 })}>
          Want more offers? Share it in a WhatsApp group or on Instagram. Totally optional.
        </RNText>
        {/* One tap to every regular (row N, owner 1 Dec 2026), beside sharing; hidden with no regulars. */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 8 }}>
          <SendToRegularsButton taskId={task.id} flash={flash} />
          <Pressable
            onPress={shareTask}
            accessibilityRole="button"
            accessibilityLabel="Share this task, optional"
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              minHeight: 36,
              paddingHorizontal: 14,
              borderRadius: 999,
              borderWidth: 1.5,
              borderColor: t.colors.accentBorder,
              transform: [{ scale: pressed ? 0.97 : 1 }],
            })}
          >
            <Icon name="share" size={14} color={t.colors.accentDeep} />
            <RNText style={tx('700', 13, t.colors.accentDeep)}>Share this task</RNText>
          </Pressable>
        </View>
      </View>
    ) : null;
  // V07: the report card leads a task that is or was reported; the work tracker leads a hired one. Both sit at the
  // top of Overview, so "See the report" and "Track work" land with them in view.
  const workerFirst = worker?.display_name?.trim() || 'the worker';
  const reportCard =
    reportShown ? (
      <ReportCard
        role="poster"
        status={task.status}
        report={report}
        otherName={worker?.display_name?.trim() || 'the worker'}
        heldText={task.funded_at ? formatINR(task.funded_minor ?? escrow) : null}
        proof={lastProof ? { summary: lastProof.summary, files: Array.isArray(lastProof.files) ? lastProof.files.length : 0, at: lastProof.created_at } : null}
        onAddInfo={() => go('contact', { taskId: task.id, taskTitle: task.title, topic: 'task' })}
        style={{ marginTop: 12 }}
      />
    ) : null;
  const tracker =
    trackShown && assignment ? (
      <WorkTracker task={task} hiredAt={assignment.created_at} workerName={workerFirst} before={beforeHire} style={{ marginTop: 12 }} />
    ) : null;
  // The tracker's deadline line ("Submit by …") replaces the Closes by row below.
  const trackDeadline = tracker ? workDeadline(task, Date.now()) : null;
  // One details list (owner, 5 Dec): the description's own facts, then the task's facts, all under "Your task".
  const descFacts = parseDescription(task.description).facts;
  const detailRows = taskCardRows({
    viewer: 'poster',
    descFacts,
    // While open, the offers count is on the tab and the way of choosing is the chip under the title.
    offers: task.status === 'OPEN' || trackShown ? null : String(bids.length),
    budget: rupees(task.benchmark_minor / 100),
    acceptedOffer: task.locked_minor ? rupees(task.locked_minor / 100) : null,
    // An open report shows the money held in its own Money row.
    payment: task.status === 'DISPUTED' && task.funded_at ? null : paymentLine(task, !!assignment, formatINR(escrow), Boolean(tracker), formatINR),
    // No countdown once the work is sent, reported or the task has ended.
    closes:
      trackDeadline || reportShown || ['WORK_DONE', 'COMPLETED', 'AUTO_COMPLETED', 'CANCELLED'].includes(task.status)
        ? null
        : task.due_at ? formatDeadline(new Date(task.due_at)) + (left ? ` · ${left}` : '') : 'No fixed date · open task',
    category: categoryLabel(task),
    difficulty: task.difficulty,
    assignment: task.status !== 'OPEN' ? (task.assignment_mode === 'auto' ? 'Auto-hire' : 'See offers') : null,
    // A remote task has no place: say so, in the worker page's words, not "Not set" (1.32 live check).
    location: taskCardLocation('poster', { address: detail?.address, locLabel: task.loc_label, hasPin: task.loc_lat != null, rough: roughPlace }),
    skills: task.skills ?? [],
  });
  const hasNotices = Boolean(reportCard || tracker || (!twoPane && toldCard) || datePassed);
  const overview = (
    <>
      {/* Notices first (owner, 4 Dec 2026, V04a): the report or the progress, then the waiting/told card, the hold
          line, promotions and a passed date. They read as updates about the task, not as the task. */}
      {reportCard}
      {tracker}
      {twoPane ? null : toldCard}
      {/* With a progress or report card on the page, where the money is is said there; only a stuck hold is added. */}
      {/* On a finished or closed task the payment row below says where the money went. */}
      <HoldLine taskId={task.id} onlyStuck={Boolean(reportCard || tracker) || (settledMoney(task.money) !== null && task.status !== 'OPEN')} />
      <TaskPromotionResults taskId={task.id} />
      {datePassed ? (
        <View style={{ ...card, backgroundColor: t.colors.goldSoft, borderColor: t.colors.goldSoft }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="clock" size={16} color={t.colors.goldInk} />
            <RNText style={tx('800', 15, t.colors.goldInk, { flex: 1 })}>Your date passed: still open</RNText>
          </View>
          <RNText style={tx('500', 13, t.colors.goldInk, { marginTop: 6, lineHeight: 19 })}>
            {`Nobody was picked${lapsedAt ? ` by ${formatDeadline(new Date(lapsedAt))}` : ''}, so the task now has no fixed date. Workers can still offer and say when they can finish.`}
          </RNText>
          <View style={{ flexDirection: 'row', marginTop: 12 }}>
            <PrimaryButton label="Set a new date" tone="quiet" onPress={() => setDateOpen(true)} />
          </View>
        </View>
      ) : null}
      {/* A clear break between the notices above and the task itself (V04a). */}
      <TaskCard
        viewer="poster"
        title={task.title}
        description={task.description}
        rows={detailRows}
        media={task.media_path ? { path: task.media_path, kind: task.media_kind === 'video' ? 'video' : 'image', seconds: task.media_seconds } : null}
        topGap={hasNotices ? 26 : 16}
      />

      <TaskOptionsPanel task={task} onChanged={() => void load().catch((e) => reportError(e, 'task-manage'))} />

      <StepsCard steps={milestones} base={base} />

      <TaskQuestions taskId={task.id} role="answer" style={{ padding: 15, marginTop: 12 }} />

      {trackShown ? null : (
      <View style={card}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name="trending" size={16} color={t.colors.accentDeep} />
          <RNText style={tx('800', 15, t.colors.ink)}>Activity timeline</RNText>
        </View>
        {events.map((e, i) => (
          <FadeIn key={e.title + e.at} duration={300} delay={i * 40}>
            <View style={{ flexDirection: 'row', gap: 12, marginTop: 12 }}>
              <View style={{ alignItems: 'center' }}>
                <View style={{ width: 26, height: 26, borderRadius: 999, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={e.icon} size={13} color={t.colors.accentDeep} strokeWidth={2} />
                </View>
                {i < events.length - 1 ? <View style={{ width: 1, flex: 1, backgroundColor: t.colors.line, marginTop: 3 }} /> : null}
              </View>
              <View style={{ flex: 1, paddingBottom: 2 }}>
                <View style={{ flexDirection: 'row' }}>
                  <RNText style={tx('700', 13, t.colors.ink, { flex: 1 })}>{e.title}</RNText>
                  <RNText style={tx('400', 11, t.colors.muted)}>{timeAgo(e.at)}</RNText>
                </View>
                {e.body ? <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })}>{e.body}</RNText> : null}
              </View>
            </View>
          </FadeIn>
        ))}
      </View>
      )}

      {task.status === 'OPEN' && (!hunting || huntPhase(task) === 'live') ? <PromoteMyTaskCard ref={promoteRef} taskId={task.id} highlight={promoteFlash} /> : null}
    </>
  );
  // A small card linking to the invite round, when this task has one.
  const invitesCard =
    invites && invites.mine === 'poster' ? (
      <Pressable
        onPress={() => go('invites', { taskId: task.id, title: task.title })}
        accessibilityRole="button"
        style={({ pressed }) => ({
          ...card,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          backgroundColor: t.colors.accentSoft,
          borderColor: t.colors.accentBorder,
          transform: [{ scale: pressed ? 0.98 : 1 }],
        })}
      >
        <Icon name="users" size={18} color={t.colors.accentDeep} />
        <View style={{ flex: 1 }}>
          <RNText style={tx('800', 14, t.colors.accentDeep)}>Invites</RNText>
          <RNText style={tx('400', 12.5, t.colors.accentDeep, { marginTop: 2, lineHeight: 18 })}>
            {roundHeadline(invites.status, invites.invites.find((i) => i.status === 'accepted')?.name)}
          </RNText>
        </View>
        <Icon name="chevronRight" size={16} color={t.colors.accentDeep} />
      </Pressable>
    ) : null;

  return { ...s, card, sideBySide, offersLabel, datePassed, lapsedAt, shareTask, toldCard, workerFirst, reportCard, tracker, trackDeadline, descFacts, detailRows, hasNotices, overview, invitesCard };
}
