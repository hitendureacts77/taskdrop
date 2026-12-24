import { HoldLine } from '../../components/HoldLine';
import { View, Text as RNText, Pressable, ActivityIndicator } from 'react-native';
import { FEES, TIMING } from '@taskdrop/rules';
import { formatINR } from '../../components/ui';
import { FeeBreakdown } from '../../components/FeeBreakdown';
import { Icon } from '../../components/Icon';
import { ConfirmDialog, Field } from '../../components/kit';
import { ReportProblemSheet } from '../../components/ReportProblemSheet';
import { DateTimeSheet } from '../../components/DateTimeSheet';
import { moreTimeStart } from '../../lib/taskRights';
import { payWait } from '../../lib/taskMoney';
import { LeaveJobDialog, leavingJob } from '../../components/LeaveJobDialog';
import { HelpWithTask } from '../../components/HelpWithTask';
import { Caption, MoneyNote, MoneyRow, ProgressList, SectionCard } from '../../components/JobPageParts';
import { tx } from '../../components/primitives';
import { pctWords } from '../../lib/heldWords';
import { askChangesWords, moreTimeNote, releaseWords, sendWorkWords } from '../../lib/consequences';
import { afterWorkNote } from '../../lib/moneyText';
import { Ticking } from '../../components/Ticking';
import { showWorkerFee } from '../../lib/workerMoney';
import { TaskCard, milestonesOf } from '../../components/TaskCard';
import { parseDescription } from '../../components/TaskDescription';
import { categoryLabel } from '../../components/WorkCard';
import { taskCardLocation, taskCardRows, type CardRow } from '../../lib/taskCardRows';
import { exactPlace } from '../../lib/exactPlace';
import { PlaceButtons } from '../../components/ExactPlaceBox';
import { roughPlace } from '../../lib/place';
import { span, when } from './helpers';
import { PrimaryAction } from './PrimaryAction';
import { buildActiveCards } from './buildActiveCards';

export function buildActiveProof(s: ReturnType<typeof buildActiveCards>) {
  const { t, go, split, fees, taskId, detail, hold, now, busy, confirmingRelease, setConfirmingRelease, leaving, setLeaving, reporting, setReporting, moreTime, setMoreTime, asking, setAsking, summary, setSummary, files, setFiles, uploading, load, task, worker, status, doneAt, startedAt, running, escrowMinor, finished, splitPaid, earnsMinor, offerMinor, cancelled, disputed, funded, clockDeadline, late, dueText, hunt, steps, addPhoto, addDocument, stillNeeded, finishWork, approve, giveMoreTime, askChanges, fileTile, card, canReport, moreTimeLink, approveAsIs, leaveLink, reportLink, reviewing } = s;
  // The worker's proof, being written, and the one button that sends it.
  const proofForm =
    worker && running && startedAt ? (
      <>
        <View style={card}>
          <RNText style={tx('800', 15, t.colors.ink)}>Finish and send proof</RNText>
          <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4, lineHeight: 18 })}>
            {task.live_answer
              ? 'Take a live photo where you are and say what you see. The customer approves it before you are paid.'
              : task.want_photos
                ? 'The customer asked for a before and an after photo. Take the before one first, then say what you did.'
                : 'Say what you did and add photos or documents. The customer sees this before approving.'}
          </RNText>
          <Field
            value={summary}
            onChangeText={setSummary}
            multiline
            maxLength={2000}
            minHeight={90}
            placeholder="E.g. Wrote all 30 captions with hashtags, shared as a Google Doc; changed 3 after your notes."
            style={{ marginTop: 12 }}
          />
          {task.want_photos ? (
            <>
              <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2, marginTop: 16 })}>BEFORE AND AFTER</RNText>
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                {(['before', 'after'] as const).map((l) => {
                  const have = files.find((f) => f.label === l);
                  return have ? (
                    fileTile(have, () => setFiles((x) => x.filter((y) => y.path !== have.path)))
                  ) : (
                    <Pressable
                      key={l}
                      onPress={() => void addPhoto(l)}
                      disabled={uploading}
                      accessibilityRole="button"
                      accessibilityLabel={l === 'before' ? 'Add the before photo' : 'Add the after photo'}
                      style={{ width: 84, height: 84, borderRadius: 12, borderWidth: 1.5, borderStyle: 'dashed', borderColor: t.colors.accent, alignItems: 'center', justifyContent: 'center', gap: 4 }}
                    >
                      <Icon name="camera" size={18} color={t.colors.accentDeep} />
                      <RNText style={tx('700', 10, t.colors.accentDeep)}>{l === 'before' ? 'Before' : 'After'}</RNText>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
            {files.filter((f) => !f.label).map((f) => fileTile(f, () => setFiles((x) => x.filter((y) => y.path !== f.path))))}
            {files.length < 10 ? (
              <>
                <Pressable onPress={() => void addPhoto()} disabled={uploading} accessibilityRole="button" style={{ width: 84, height: 84, borderRadius: 12, borderWidth: 1, borderStyle: 'dashed', borderColor: t.colors.accentBorder, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                  <Icon name={task.live_answer ? 'camera' : 'plus'} size={18} color={t.colors.accentDeep} />
                  <RNText style={tx('600', 10, t.colors.accentDeep)}>{task.live_answer ? 'Live photo' : 'Photo'}</RNText>
                </Pressable>
                <Pressable onPress={() => void addDocument()} disabled={uploading} accessibilityRole="button" style={{ width: 84, height: 84, borderRadius: 12, borderWidth: 1, borderStyle: 'dashed', borderColor: t.colors.accentBorder, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                  <Icon name="list" size={18} color={t.colors.accentDeep} />
                  <RNText style={tx('600', 10, t.colors.accentDeep)}>Document</RNText>
                </Pressable>
              </>
            ) : null}
            {uploading ? <ActivityIndicator color={t.colors.accent} style={{ alignSelf: 'center', marginLeft: 6 }} /> : null}
          </View>
          <RNText style={tx('400', 11, t.colors.muted, { marginTop: 8 })}>PDF, Word, Excel, PowerPoint or text · up to 50 MB each</RNText>
        </View>
        <PrimaryAction label="Mark work done" busy={busy} disabled={Boolean(stillNeeded)} onPress={() => setAsking('send')} />
        {stillNeeded ? (
          <RNText style={tx('600', 12, t.colors.muted, { marginTop: 8, textAlign: 'center', lineHeight: 18 })} accessibilityLiveRegion="polite">
            {stillNeeded}
          </RNText>
        ) : null}
      </>
    ) : null;

  // The money, the Upwork escrow way: the price, the fee, what is held and what has been released.
  // Only an open report adds a line. Cancelled or finished is the banner's, not paid yet is the banner's, paid and
  // held is the Progress step's.
  const moneyNote = disputed ? <MoneyNote tone="signal" icon="flag">On hold until TaskDrop decides.</MoneyNote> : null;
  // The TaskDrop fee line only once the job is completed (V09, owner: "it is already in the terms"); until then
  // only what the worker earns. The fee was shown before the offer was sent ("You get ₹X after the N% fee").
  // A split decision has no offer-less-fee sum: only the worker's part.
  const feeShown = showWorkerFee(status) && !splitPaid;
  // A cancelled task earns the worker nothing from the price, so no "You earn" card; only what the hold says.
  const moneyCard = worker && cancelled ? (
    taskId ? <HoldLine taskId={taskId} /> : null
  ) : worker ? (
    <View style={card}>
      {/* A caption only over the breakdown; over the one "You earn" row it said the same thing twice. */}
      {feeShown ? <Caption>Your earnings</Caption> : null}
      <View style={{ marginTop: feeShown ? 6 : 0 }}>
        {feeShown ? (
          <>
            <MoneyRow label={hunt ? 'Reward' : 'Offer'} value={formatINR(offerMinor)} />
            <MoneyRow label={`TaskDrop fee (${pctWords(fees.commission)})`} value={`−${formatINR(Math.max(0, offerMinor - earnsMinor))}`} />
            <View style={{ height: 1, backgroundColor: t.colors.line, marginVertical: 6 }} />
          </>
        ) : null}
        <MoneyRow label={feeShown || splitPaid ? 'You earned' : 'You earn'} value={formatINR(earnsMinor)} strong big color={t.colors.accentDeep} />
      </View>
      {moneyNote}
      {/* Not paid yet: the banner says it. On hold: the note above says it. Paid and held: the Progress step says it. */}
      {taskId ? <HoldLine taskId={taskId} onlyStuck={disputed || !funded || hold?.status === 'held'} /> : null}
    </View>
  ) : (
    <View style={card}>
      <Caption>Payment</Caption>
      <View style={{ marginTop: 6 }}>
        {/* Paid and held is the Progress step's: the last row is then just the total. */}
        <FeeBreakdown
          offerLabel={hunt ? 'Reward' : 'Accepted offer'}
          totalLabel={funded && !finished && !cancelled ? 'Total' : undefined}
          offerMinor={offerMinor}
          feeRate={fees.posterFee}
          feeMinor={Math.max(0, escrowMinor - offerMinor)}
          heldMinor={escrowMinor}
          heldValue={cancelled ? formatINR(0) : !funded ? (payWait(task) === 'confirming' ? 'Being confirmed' : 'Not paid yet') : finished ? formatINR(0) : formatINR(escrowMinor)}
          note={false}
        />
        {cancelled ? null : <MoneyRow label="Released" value={formatINR(splitPaid ? splitPaid.paidMinor : finished ? escrowMinor : 0)} />}
        {splitPaid ? <MoneyRow label={splitPaid.done ? 'Refunded to you' : 'Coming back to you'} value={formatINR(splitPaid.backMinor)} /> : null}
      </View>
      {moneyNote}
      {/* The Progress step says it is held, and a split is in the rows above; the hold line adds only another state. */}
      {taskId ? <HoldLine taskId={taskId} onlyStuck={hold?.status === 'held' || Boolean(splitPaid)} /> : null}
    </View>
  );

  const progressCard = (
    <View style={card}>
      <Caption>Progress</Caption>
      <ProgressList steps={steps} when={when} />
    </View>
  );

  const crewCard = task.crew_id ? (
    <Pressable
      onPress={() => go('crew', { crewId: task.crew_id, member: true })}
      accessibilityRole="button"
      accessibilityLabel="Crew task: see who else is on it"
      style={[card, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
    >
      <Icon name="users" size={18} color={t.colors.accentDeep} />
      <View style={{ flex: 1 }}>
        <RNText style={tx('800', 14, t.colors.ink)}>
          Crew task · worker {task.crew_slot} of {task.crew_size}
        </RNText>
        <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })}>See who else is on it, and the crew chat</RNText>
      </View>
      <Icon name="chevronRight" size={16} color={t.colors.muted} />
    </Pressable>
  ) : null;

  // Time on the job, as a small stat: frozen once the work is done.
  const timeOnJob = startedAt ? (doneAt ? `Done in ${span(doneAt - startedAt)}` : running ? <Ticking text={(at) => `${span(at - startedAt)} so far`} /> : null) : null;

  // The task itself, on the same card both sides read on the Apply and task pages (owner, 6 Dec 2026: "for active
  // tasks I can't see the poster task description here"). The deadline joins its rows unless the banner's clock
  // already says it; the exact address shows only to the customer and the person hired (the database decides).
  const viewer = worker ? 'worker' : 'poster';
  // Where the hired worker has to go: the server sends it only while they are on the job (null for an online task).
  const place = exactPlace({ worker, address: detail.address, pin: detail.pin, area: roughPlace(task.loc_label) });
  const cardRows: CardRow[] = taskCardRows({
    viewer,
    descFacts: parseDescription(task.description).facts,
    budget: formatINR(task.benchmark_minor),
    closes: null,
    category: categoryLabel(task),
    difficulty: task.difficulty,
    location: place?.text ?? taskCardLocation(viewer, { address: detail.address, locLabel: task.loc_label, hasPin: task.loc_lat != null, rough: roughPlace }),
    skills: task.skills ?? [],
  });
  if (!(running && startedAt && clockDeadline !== null)) {
    cardRows.splice(cardRows.findIndex((r) => r.label === 'Budget') + 1, 0, { label: 'Deadline', value: dueText });
  }
  const detailsCards = (
    <>
      <TaskCard
        viewer={viewer}
        title={task.title}
        description={task.description}
        rows={cardRows}
        media={task.media_path ? { path: task.media_path, kind: task.media_kind === 'video' ? 'video' : 'image', seconds: task.media_seconds } : null}
        steps={milestonesOf(task.milestones)}
        base={task.benchmark_minor}
        topGap={split ? 4 : 22}
        placeButtons={place ? <PlaceButtons place={place} /> : undefined}
        testID="active-task-card"
      />
      {detail.address ? (
        <RNText style={tx('400', 12, t.colors.muted, { lineHeight: 18, marginTop: 8 })}>The address is shared only with the person on this task.</RNText>
      ) : null}
      {timeOnJob && !hunt && (doneAt || !worker) ? (
        <SectionCard caption="Time on task">
          <RNText style={tx('700', 14, t.colors.ink, { marginTop: 4 })}>{timeOnJob}</RNText>
        </SectionCard>
      ) : null}
    </>
  );

  // What happens after the worker sends the work, in the live rule numbers.
  const whatNext =
    // Not once the work is sent: the banner then says when it is released automatically.
    // Nor before it is paid: the banner then says what it waits for.
    worker && funded && !hunt && !finished && !cancelled && !disputed && status !== 'WORK_DONE' ? (
      <SectionCard caption="What happens next">
        <RNText style={tx('400', 13, t.colors.text, { marginTop: 6, lineHeight: 20 })}>
          {afterWorkNote(TIMING.REVIEW_WINDOW_DAYS)}
        </RNText>
      </SectionCard>
    ) : null;

  const bottomReport = (
    <>
      {approveAsIs}
      {moreTimeLink}
      {leaveLink}
      {canReport && !reviewing ? reportLink : null}
      <HelpWithTask taskId={task.id} title={task.title} />
    </>
  );

  const sheets = (
    <>
      <ConfirmDialog
        visible={confirmingRelease}
        {...releaseWords({ held: formatINR(escrowMinor), hunt, canAskChanges: !hunt && status === 'WORK_DONE', repeats: Boolean(task.repeat_every) })}
        busy={busy}
        onCancel={() => setConfirmingRelease(false)}
        onConfirm={() => {
          setConfirmingRelease(false);
          void approve();
        }}
      />
      <ConfirmDialog
        visible={asking !== null}
        {...(asking === 'changes' ? askChangesWords() : sendWorkWords({ pastDue: Boolean(task.due_at) && Date.parse(task.due_at!) < now }))}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          const what = asking;
          setAsking(null);
          void (what === 'changes' ? askChanges() : finishWork());
        }}
      />
      <DateTimeSheet
        visible={moreTime}
        title="Give more time until"
        subtitle={moreTimeNote(task.status, fees.cancelFine ?? FEES.POST_START_CANCEL_PENALTY_PCT)}
        confirmLabel="Give more time"
        initial={moreTimeStart(task, now)}
        onCancel={() => setMoreTime(false)}
        onConfirm={(d) => void giveMoreTime(d)}
      />
      <LeaveJobDialog job={leaving ? { ...leavingJob(task.id, task), paid: funded, late } : null} onClose={() => setLeaving(false)} onLeft={() => go('myTasks')} />
      <ReportProblemSheet taskId={task.id} visible={reporting} onClose={() => setReporting(false)} onReported={() => void load()} />
    </>
  );

  return { ...s, proofForm, moneyNote, feeShown, moneyCard, progressCard, crewCard, timeOnJob, viewer, cardRows, detailsCards, whatNext, bottomReport, sheets };
}
