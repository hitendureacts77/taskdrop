import { useCallback, useEffect, useRef, useState } from 'react';
import { HoldLine } from '../components/HoldLine';
import { View, Text as RNText, Pressable, Linking, ActivityIndicator } from 'react-native';
import { Image } from 'expo-image';
import { FEES, TIMING } from '@taskdrop/rules';
import { Screen, formatINR, cardSurface } from '../components/ui';
import { FeeBreakdown } from '../components/FeeBreakdown';
import { Icon } from '../components/Icon';
import { BackButton, ConfirmDialog, EmptyState, Field, LoadFailed, Shimmer, systemHeader } from '../components/kit';
import { reportError } from '../lib/errors';
import { ReportProblemSheet } from '../components/ReportProblemSheet';
import { DateTimeSheet, formatDeadline } from '../components/DateTimeSheet';
import { canGiveMoreTime, canReportTask, moreTimeStart } from '../lib/taskRights';
import { payWait, settledMoney } from '../lib/taskMoney';
import { posterHint, statusBadge } from '../lib/myTasksBoard';
import { LEAVE_LABEL, LeaveJobDialog, leavingJob } from '../components/LeaveJobDialog';
import { HelpWithTask } from '../components/HelpWithTask';
import { AvatarPresence, PresenceLabel } from '../components/PresenceDot';
import { TwoPane } from '../components/TwoPane';
import { useDesktopHeaderPortal } from '../components/pageHeader';
import {
  Caption,
  MoneyNote,
  MoneyRow,
  PersonFace,
  ProgressList,
  SectionCard,
  StatusBanner,
  type BannerTone,
} from '../components/JobPageParts';
import type { IconName } from '../components/Icon';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useAuth } from '../providers/AuthProvider';
import { useActions } from '../providers/AppStateProvider';
import {
  confirmRelease,
  getTaskDetail,
  getTaskHold,
  huntAcceptFind,
  huntFinds,
  listProofs,
  markWorkDone,
  requestRevision,
  setTaskDue,
  submitProof,
  type Proof,
  type TaskDetail,
  type TaskHold,
} from '../data/api';
import {
  pickDocument,
  pickMedia,
  imageSource,
  signedMediaUrl,
  signedMediaUrls,
  uploadProofFile,
  type ProofFile,
} from '../lib/media';
import { isHunt, pinInProof, pinLink } from '../lib/hunt';
import { maskContacts } from '../lib/mask';
import { Pressy, tx } from '../components/primitives';
import { agreedMinor, pctWords, workerEarnsMinor } from '../lib/heldWords';
import { useFees } from '../lib/useFees';
import { askChangesWords, moreTimeNote, releaseWords, sendWorkWords } from '../lib/consequences';
import { useLayout } from '../lib/layout';
import { useMoneyMode } from '../lib/useMoneyMode';
import { afterWorkNote, earningsNote, jobOnWallet } from '../lib/moneyText';
import { newProofNeeded, proofStillNeeded, proofsBefore } from '../lib/proofNeeds';
import { isWorkerSide, proofKey } from '../lib/jobSide';
import { Ticking } from '../components/Ticking';
import { clockBig, clockSentence, jobClock, jobDeadline, whenText, type JobClock } from '../lib/jobClock';
import { jobPaid, showWorkerFee } from '../lib/workerMoney';
import { ReportCard, type ReportInfo } from '../components/TaskProgressCards';
import { listDisputeReasons } from '../data/extras';
import { TaskCard, milestonesOf } from '../components/TaskCard';
import { parseDescription } from '../components/TaskDescription';
import { categoryLabel } from '../components/WorkCard';
import { taskCardLocation, taskCardRows, type CardRow } from '../lib/taskCardRows';
import { roughPlace } from '../lib/place';

/** Statuses that may carry a report: open now, or decided (the task then ends approved or closed). */
const WORKER_REPORT_STATUSES = ['DISPUTED', 'COMPLETED', 'AUTO_COMPLETED', 'CANCELLED'];

/** "2h 14m", "3d 4h", "45m", "40s". */
function span(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s % 60}s`;
}

/** "Tue, 25 Nov, 5:25 pm". */
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/**
 * A job in progress, for both sides, from the task itself.
 *
 * Laid out like an Upwork contract page (D31 v11, boards Active and WorkActive): the other person on top, a
 * banner saying where the job stands, the submitted work (or, for the worker, the proof being written), the
 * money, the progress steps and the job's details. On a wide desktop the money and details sit in a side column.
 *
 * The clock counts down to the poster's deadline and stops the moment the
 * worker marks the work done. The worker finishes by sending proof -- what
 * they did, with photos or documents; the poster reviews it and releases the
 * money, asks for changes, or, if they don't answer within the review
 * window, the money is released to the worker automatically.
 */
export function ActiveScreen() {
  const t = useTheme();
  const { params, back, go } = useNav();
  const { mode } = useMode();
  const { userId } = useAuth();
  const { flash, celebrate } = useActions();
  const { twoPane: split, contentWidth } = useLayout();
  const fees = useFees();
  const { mode: money, planB } = useMoneyMode();
  const taskId = typeof params.taskId === 'string' ? params.taskId : null;

  const [detail, setDetail] = useState<TaskDetail | null | undefined>(undefined);
  // The task's Plan B hold: null when it has none, undefined while not known. Only picks the money words.
  const [hold, setHold] = useState<TaskHold | null | undefined>(undefined);
  // True when the load itself failed (offline, server hiccup), as opposed to a job that is really gone.
  const [failed, setFailed] = useState(false);
  const [proof, setProof] = useState<Proof | null>(null);
  // Every proof sent on the job, newest first: after "Ask for changes" the earlier ones stay in view (310).
  const [proofs, setProofs] = useState<Proof[]>([]);
  const [proofUrls, setProofUrls] = useState<Record<string, string>>({});
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const sendingRef = useRef(false);
  const sentProofRef = useRef<string | null>(null);
  // Releasing the money cannot be undone, so the button asks first (owner decision 2026-10-25).
  const [confirmingRelease, setConfirmingRelease] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [moreTime, setMoreTime] = useState(false);
  // What the tap means is said first (plan 1.40 A): sending the work, and sending it back.
  const [asking, setAsking] = useState<'send' | 'changes' | null>(null);
  // Ask for changes: the poster says what to fix; it reaches the worker in the chat.
  const [changing, setChanging] = useState(false);
  const [changeNote, setChangeNote] = useState('');

  // The worker's proof, before it is sent.
  const [summary, setSummary] = useState('');
  const [files, setFiles] = useState<ProofFile[]>([]);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    if (!taskId) return setDetail(null);
    const [d, list, h] = await Promise.all([getTaskDetail(taskId), listProofs(taskId), getTaskHold(taskId).catch(() => undefined)]);
    setDetail(d);
    setHold(h);
    setProof(list[0] ?? null);
    setProofs(list);
    setFailed(false);
    const paths = [...new Set(list.flatMap((p) => p.files).filter((f) => f.kind !== 'file').map((f) => f.path))];
    if (paths.length) setProofUrls(await signedMediaUrls(paths));
  }, [taskId]);

  // On failure keep whatever is already on screen; with nothing yet, show the retry card.
  const loadOrFail = useCallback(
    () =>
      load().catch((e) => {
        reportError(e, 'active.load');
        setFailed(true);
        setDetail((prev) => prev ?? null);
      }),
    [load],
  );

  useEffect(() => {
    void loadOrFail();
  }, [loadOrFail]);

  const task = detail?.task ?? null;
  // Which side of the job the caller is on comes from the job, not the Hire/Earn switch: a helper who opens
  // their job from a chat while in Hire mode got the poster's screen (no proof form, an Approve button the
  // server refuses). The switch only decides while the job has not loaded.
  const worker = isWorkerSide(task, userId, mode);
  const status = task?.status;
  const doneAt = task?.work_done_at ? new Date(task.work_done_at).getTime() : null;
  const startedAt = task?.started_at ? new Date(task.started_at).getTime() : null;
  const running = status === 'TASK_STARTED' || status === 'OVERDUE' || status === 'REVISION_REQUESTED';

  // The screen redraws once, when the deadline passes (it turns "late"). The counting words keep their own
  // one-second clock (components/Ticking).
  const dueMs = jobDeadline(task);
  useEffect(() => {
    if (!running || dueMs === null) return;
    // setTimeout holds at most about 24 days.
    const wait = Math.min(Math.max(0, dueMs + 500 - Date.now()), 2_000_000_000);
    const id = setTimeout(() => setNow(Date.now()), wait);
    return () => clearTimeout(id);
  }, [running, dueMs]);

  // The report card on the worker's side too (V07): read what was reported for a task that is, or may have been,
  // reported. undefined while loading, null when there is no report row.
  const reportFor = task && status && WORKER_REPORT_STATUSES.includes(status) && worker ? task.id : null;
  const [report, setReport] = useState<ReportInfo | null | undefined>(undefined);
  useEffect(() => {
    setReport(undefined);
    if (!reportFor) return;
    let live = true;
    listDisputeReasons([reportFor])
      .then((m) => {
        if (live) setReport(m.get(reportFor) ?? null);
      })
      .catch((e) => {
        reportError(e, 'active.report');
        if (live) setReport(null);
      });
    return () => {
      live = false;
    };
  }, [reportFor, status]);

  // Lists open in-progress tasks straight here; the overview (quotes, timeline,
  // details) stays one tap away for the poster. In the system header on phones,
  // in the page header on a desktop.
  const detailsButton =
    task && !worker ? (
      <Pressable
        onPress={() => go('taskManage', { taskId: task.id })}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel="Task details"
        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 6, paddingHorizontal: 11, borderRadius: 999, borderWidth: 1, borderColor: t.colors.line }}
      >
        <Icon name="list" size={13} color={t.colors.ink} />
        <RNText style={tx('700', 12, t.colors.ink)}>Details</RNText>
      </Pressable>
    ) : null;
  // Desktop web: the back link, the job's title and Details go into the page header (undefined elsewhere).
  // The list that opened the job already said its title: shown at once, not after the job is read.
  const knownTitle = typeof params.title === 'string' ? params.title : '';
  const desktopHeader = useDesktopHeaderPortal({ title: task?.title || knownTitle || undefined, onBack: back, right: detailsButton ?? undefined });

  if (detail === undefined) {
    // The page's outline (the other person, where the job stands, the money) under the known title, never a lone
    // spinner. A failed read ends in the Retry card below.
    return (
      <Screen padded={false}>
        {desktopHeader !== undefined ? (
          desktopHeader
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingTop: 10 }}>
            <BackButton onBack={back} title={knownTitle} />
            {systemHeader ? null : <RNText style={tx('700', 17, t.colors.ink, { flex: 1 })} numberOfLines={1}>{knownTitle}</RNText>}
          </View>
        )}
        <View style={{ paddingHorizontal: 20, paddingTop: 12, gap: 12 }} accessibilityLabel="Loading the task">
          <Shimmer height={72} />
          <Shimmer height={96} />
          <Shimmer height={150} />
        </View>
      </Screen>
    );
  }
  if (!detail || !task) {
    return (
      <Screen padded={false}>
        {desktopHeader !== undefined ? (
          desktopHeader
        ) : (
          <View style={{ paddingHorizontal: 20, paddingTop: 10 }}>
            <BackButton onBack={back} />
          </View>
        )}
        {failed ? (
          <LoadFailed
            onRetry={() => {
              setDetail(undefined);
              void loadOrFail();
            }}
          />
        ) : (
          <EmptyState icon="briefcase" title="This task isn’t available" body="Open it again from My Work or My Tasks." />
        )}
      </Screen>
    );
  }

  const other = worker ? detail.poster : detail.worker;
  const otherName = startedAt ? (other?.display_name ?? (worker ? 'The customer' : 'The worker')) : 'Shown when the task starts';
  const escrowMinor = detail.assignment?.escrow_minor ?? task.locked_minor ?? 0;
  // The worker sees their own earnings (price less the commission), not the poster's held total (round 7, W3-2).
  const finished = status === 'COMPLETED' || status === 'AUTO_COMPLETED';
  // A finished job's money is what was recorded (a report can be decided as part paid, part refunded).
  const settled = finished ? (settledMoney(hold) ?? settledMoney(task.money)) : null;
  const splitPaid = settled && settled.backMinor > 0 ? settled : null;
  const earnsMinor = settled?.workerMinor ?? workerEarnsMinor(escrowMinor, fees, task.locked_minor);
  // The agreed price inside the held figure: the poster's held total less the service fee.
  const offerMinor = agreedMinor(escrowMinor, fees.posterFee, task.locked_minor);
  const cancelled = status === 'CANCELLED';
  const disputed = status === 'DISPUTED';
  // Paid: the task says so, or its Plan B hold does (the hold knows first). One answer for every line on the page,
  // so it never says "not paid yet" beside "Paid and held by TaskDrop" (V09).
  const funded = jobPaid(Boolean(task.funded_at), hold);
  // Hired here now, not a hire that ended: only then is the job theirs to start or to leave.
  const onJob = worker && Boolean(userId) && detail.assignment?.worker_id === userId && ['assigned', 'started'].includes(detail.assignment?.status ?? '');
  // Wallet words only for a job whose money goes through the old wallet; the server decides where it goes.
  const onWallet = jobOnWallet(money?.flow ?? null, hold, Boolean(task.funded_at));
  // Time left, or time past the deadline, in days / hours / minutes; still once the work is done (V10). The same
  // formatter and deadline as the My Work card (lib/jobClock.ts), so the two never disagree.
  const clockDeadline = dueMs;
  const overdue = !doneAt && clockDeadline !== null && clockDeadline < now;
  const late = running && (status === 'OVERDUE' || overdue);
  const dueText = clockDeadline === null ? 'No fixed date' : when(new Date(clockDeadline).toISOString());
  const clockAt = (at: number): JobClock => jobClock({ deadline: clockDeadline, startedAt, now: at, doneAt });

  // A Hunt (337): the find is the work and the payment opens it, so nobody starts and nothing is sent back.
  const hunt = isHunt(task);
  const huntSteps = [
    { label: 'Find accepted', at: detail?.assignment?.created_at ?? null, reached: Boolean(task.locked_bid_id) },
    { label: 'Payment held by TaskDrop', at: task.funded_at, reached: Boolean(task.funded_at) },
    { label: 'Find opened · contacts shared', at: task.work_done_at, reached: Boolean(task.work_done_at) },
  ];
  const workSteps = [
    { label: 'Offer accepted', at: detail?.assignment?.created_at ?? task.funded_at ?? null, reached: Boolean(task.locked_bid_id) },
    { label: 'Payment held safely', at: task.funded_at, reached: Boolean(task.funded_at) },
    { label: 'Work started · contacts shared', at: task.started_at, reached: Boolean(task.started_at) },
    { label: 'Work done · proof sent', at: task.work_done_at, reached: Boolean(task.work_done_at) },
  ];
  const steps = [
    ...(hunt ? huntSteps : workSteps),
    {
      label: splitPaid ? 'Decided by TaskDrop' : status === 'AUTO_COMPLETED' ? 'Released automatically' : 'Approved',
      at: task.completed_at,
      reached: finished,
    },
  ];

  // ------------------------------------------------------------ actions ----

  /**
   * A photo for the proof. A Live answer takes it with the camera, there and
   * then; a job that asked for before and after photos marks which one it is.
   */
  const addPhoto = async (label?: 'before' | 'after') => {
    try {
      const picked = await pickMedia('image', task.live_answer ? 'camera' : 'library');
      if (!picked) return;
      setUploading(true);
      const name = label === 'before' ? 'Before' : label === 'after' ? 'After' : task.live_answer ? 'Live photo · ' + new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : 'Photo';
      const uploaded = await uploadProofFile({ uri: picked.uri, mimeType: picked.mimeType, name }, 'image');
      const f: ProofFile = label ? { ...uploaded, label } : uploaded;
      // One before and one after: a new one replaces the old.
      setFiles((x) => [...x.filter((y) => !label || y.label !== label), f]);
      const url = await signedMediaUrl(f.path);
      if (url) setProofUrls((m) => ({ ...m, [f.path]: url }));
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not add that photo');
    } finally {
      setUploading(false);
    }
  };

  const addDocument = async () => {
    try {
      const picked = await pickDocument();
      if (!picked) return;
      setUploading(true);
      const f = await uploadProofFile(picked, 'file');
      setFiles((x) => [...x, f]);
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not add that file');
    } finally {
      setUploading(false);
    }
  };

  const openFile = async (f: ProofFile) => {
    // The tile shows a small copy; opening a photo asks for the full-size one.
    const url = await signedMediaUrl(f.path, 'full');
    if (url) void Linking.openURL(url);
  };

  // What is still missing before the job can be marked done; said under the button. After "Ask for changes",
  // something new as well: a photo or words the earlier proof did not have (the server checks the same, 310).
  const stillNeeded =
    proofStillNeeded({
      wantPhotos: Boolean(task.want_photos),
      liveAnswer: Boolean(task.live_answer),
      files,
      summary,
      uploading,
    }) ??
    newProofNeeded({
      status,
      revisionRequestedAt: task.revision_requested_at,
      proofs,
      summary: maskContacts(summary).text,
      files,
    });

  const finishWork = async () => {
    if (!userId || sendingRef.current) return;
    if (stillNeeded) return flash(stillNeeded);
    // A ref, not only `busy`: two taps in the same moment both passed the state check and sent the proof twice.
    sendingRef.current = true;
    setBusy(true);
    try {
      // When the proof went in but "done" failed, a retry sends only "done", not a second copy of the proof --
      // unless the helper changed the words or the files since, or the customer would get the old proof.
      const text = maskContacts(summary).text;
      const key = proofKey(task.id, text, files);
      if (sentProofRef.current !== key) {
        await submitProof({ taskId: task.id, workerId: userId, summary: text, files });
        sentProofRef.current = key;
      }
      await markWorkDone(task.id);
      sentProofRef.current = null;
      celebrate('Work sent to the customer');
      await load();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not mark it done');
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  };

  const approve = async () => {
    setBusy(true);
    try {
      await confirmRelease(task.id);
      celebrate('Payment released');
      await load();
      // Same as the Confirm screen: once the money is released, ask how it went.
      go('review', { title: task.title ?? '', taskId: task.id, price: formatINR(escrowMinor), side: 'hire' });
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not release payment');
    } finally {
      setBusy(false);
    }
  };

  const openFind = async () => {
    setBusy(true);
    try {
      const find = (await huntFinds(task.id)).find((f) => f.status === 'waiting');
      if (find) await huntAcceptFind(find.id);
      await load();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not open the find. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const giveMoreTime = async (at: Date) => {
    setMoreTime(false);
    setBusy(true);
    try {
      await setTaskDue(task.id, at.toISOString());
      flash(`More time given: ${formatDeadline(at)}.`);
      await load();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not change the date');
    } finally {
      setBusy(false);
    }
  };

  const askChanges = async () => {
    setBusy(true);
    try {
      await requestRevision(task.id, changeNote);
      setChanging(false);
      setChangeNote('');
      flash('Sent back for changes — the timer runs again');
      await load();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not send it back');
    } finally {
      setBusy(false);
    }
  };

  const fileTile = (f: ProofFile, onRemove?: () => void) => (
    <Pressable
      key={f.path}
      onPress={() => void openFile(f)}
      accessibilityRole="button"
      accessibilityLabel={`Open ${f.name}`}
      style={{ width: 84, height: 84, borderRadius: 12, overflow: 'hidden', backgroundColor: t.colors.surface2, borderWidth: 1, borderColor: t.colors.line, alignItems: 'center', justifyContent: 'center', padding: 6 }}
    >
      {f.kind === 'image' && proofUrls[f.path] ? (
        <Image source={imageSource(proofUrls[f.path])} style={{ position: 'absolute', inset: 0 }} contentFit="cover" />
      ) : (
        <>
          <Icon name={f.kind === 'video' ? 'play' : 'list'} size={20} color={t.colors.accentDeep} />
          <RNText style={tx('600', 10, t.colors.text, { marginTop: 4, textAlign: 'center' })} numberOfLines={2}>
            {f.name}
          </RNText>
        </>
      )}
      {f.label ? (
        <View style={{ position: 'absolute', left: 4, bottom: 4, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2, backgroundColor: 'rgba(0,0,0,0.6)' }}>
          <RNText style={tx('700', 9, '#FFFFFF')}>{f.label === 'before' ? 'BEFORE' : 'AFTER'}</RNText>
        </View>
      ) : null}
      {onRemove ? (
        <Pressable accessibilityRole="button" onPress={onRemove} hitSlop={6} accessibilityLabel="Remove" style={{ position: 'absolute', top: 4, right: 4, width: 20, height: 20, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="close" size={11} color="#FFFFFF" />
        </Pressable>
      ) : null}
    </Pressable>
  );

  const card = { marginTop: 12, ...cardSurface(t, 18), padding: 15 } as const;

  // -------------------------------------------------------------- view -----

  // Where the job stands, one banner per state (the words the lists use, lib/taskRows.ts).
  const banner = ((): { tone: BannerTone; icon?: IconName; title: string; body?: React.ReactNode; timer?: React.ReactNode; timerLabel?: string } => {
    if (disputed)
      return { tone: 'signal', icon: 'flag', title: 'A problem was reported', body: 'TaskDrop is reviewing it and the payment stays on hold until it is decided.' };
    if (cancelled) return { tone: 'neutral', icon: 'close', title: 'This task was cancelled' };
    if (splitPaid) return { tone: 'accent', icon: 'check', title: 'Part paid, part refunded' };
    if (finished)
      return {
        tone: 'accent',
        icon: 'check',
        title: status === 'AUTO_COMPLETED' ? 'Released automatically' : 'Approved and paid',
        // Said once a screen: the title already says released automatically, and on Plan B the hold line in the
        // money card says where the earnings went.
        body:
          [status === 'AUTO_COMPLETED' ? 'After the review window.' : '', worker ? (planB ? '' : earningsNote(onWallet)) : 'Thanks for using TaskDrop.']
            .filter(Boolean)
            .join(' ') || undefined,
      };
    if (status === 'WORK_DONE') {
      if (worker)
        return {
          tone: 'gold',
          icon: 'clock',
          title: 'Waiting for the customer to approve',
          body: task.auto_complete_at
            ? `If they don’t respond by ${when(task.auto_complete_at)}, the payment is released to you automatically.`
            : undefined,
        };
      if (hunt)
        return {
          tone: 'gold',
          icon: 'eye',
          title: 'Your find is open',
          body: task.auto_complete_at
            ? `Approve it, or report a problem, by ${when(task.auto_complete_at)}. If you don’t respond, ${other?.display_name ?? 'the finder'} is paid automatically.`
            : 'Approve it, or report a problem.',
        };
      return {
        tone: 'gold',
        icon: 'eye',
        title: 'Work sent for your review',
        body: task.auto_complete_at
          ? `Approve it, or ask for changes, by ${when(task.auto_complete_at)}. If you don’t respond, the payment is released to ${other?.display_name ?? 'the worker'} automatically.`
          : 'Approve it, or ask for changes.',
      };
    }
    if (running && startedAt) {
      // "1d 23h 4m left · submit by Sun, 6 Dec, 9:03 am" or "Was due … · 15d 23h 47m ago" (V10).
      const clock = <Ticking text={(at) => clockSentence(clockAt(at))} />;
      if (worker) {
        const c = clockAt(now);
        const changes = status === 'REVISION_REQUESTED' ? 'Changes asked for · ' : '';
        return {
          tone: late ? 'signal' : 'accent',
          timerLabel: c.kind === 'overdue' ? 'OVERDUE BY' : c.kind === 'working' ? 'WORKING FOR' : 'TIME LEFT',
          timer: <Ticking text={(at) => clockBig(clockAt(at))} />,
          title:
            c.kind === 'overdue' || c.kind === 'left'
              ? `${changes}${c.kind === 'overdue' ? 'Was due' : 'Submit by'} ${whenText(c.due)}`
              : `${changes}No fixed deadline`,
        };
      }
      if (status === 'REVISION_REQUESTED')
        return { tone: late ? 'signal' : 'accent', icon: 'repeat', title: 'Sent back for changes', body: <>The clock runs again: {clock}. You’ll be notified when they send the work.</> };
      return {
        tone: late ? 'signal' : 'accent',
        icon: 'clock',
        title: late ? 'Past the deadline' : 'Work is underway',
        body: <>{clock}. The worker is on it. You’ll be notified when they send the work.</>,
      };
    }
    if (!funded) {
      const wait = payWait(task);
      if (worker)
        return {
          tone: 'gold',
          icon: 'clock',
          title: wait === 'upi' ? 'Waiting for your UPI or bank' : wait === 'checking' ? 'Your UPI or bank is being checked' : wait === 'confirming' ? 'Payment being confirmed' : 'Waiting on payment',
        };
      // Not the customer's turn: the worker's UPI is missing, or an accepted invite is being collected.
      if (wait && wait !== 'pay') return { tone: 'gold', icon: 'clock', title: statusBadge(task).label, body: posterHint(task, { offers: 0, name: null, now })?.text };
      return { tone: 'signal', icon: 'card', title: 'Waiting for your payment', body: hunt ? 'Pay to open the find.' : 'Pay so the worker can start.' };
    }
    if (hunt) return { tone: 'accent', icon: 'lock', title: worker ? 'Your find is paid for' : 'Your find is ready to open' };
    // Paid, not started. Not "Payment held safely" (the Progress step says it), not the due date (the Deadline card
    // has it) and not that the name shows when the task starts (the person card says it).
    return { tone: 'accent', icon: 'lock', title: worker ? 'Ready to start' : 'Waiting for the worker to start' };
  })();

  // The page header row on phones and tablets (the system header carries it on the apps, the page header on a desktop).
  const headerRow =
    desktopHeader !== undefined ? (
      desktopHeader
    ) : (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <BackButton onBack={back} title={task.title} right={detailsButton} />
        {systemHeader ? null : (
          <>
            <RNText style={tx('700', 17, t.colors.ink, { flex: 1 })} numberOfLines={1}>{task.title}</RNText>
            {detailsButton}
          </>
        )}
      </View>
    );

  // The other person: named once work starts (the privacy rule), chat open from the hire on.
  const rating = other && startedAt ? (worker ? { avg: other.poster_rating_avg, n: other.poster_rating_count } : { avg: other.worker_rating_avg, n: other.worker_rating_count }) : null;
  const personCard = (
    <View style={{ ...card, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      {/* The other person in their own side's colour (V08a): the customer jade on the worker's page, the worker blue on the customer's. */}
      <View>
        <PersonFace role={worker ? 'poster' : 'worker'} name={startedAt ? (other?.display_name ?? '?') : '?'} />
        {other ? <AvatarPresence lastSeen={other.last_seen_at} ring={t.colors.surface} /> : null}
      </View>
      <View style={{ flex: 1 }}>
        <RNText style={tx('700', 15, t.colors.ink)} numberOfLines={1}>{otherName}</RNText>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 1 }}>
          {other ? <PresenceLabel lastSeen={other.last_seen_at} /> : null}
          {rating && rating.n > 0 ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }} accessibilityLabel={`Rated ${rating.avg.toFixed(1)} from ${rating.n} reviews`}>
              <Icon name="star" size={11} color={t.colors.gold} />
              <RNText style={tx('600', 11, t.colors.muted)}>
                {rating.avg.toFixed(1)} ({rating.n})
              </RNText>
            </View>
          ) : null}
        </View>
      </View>
      <Pressy onPress={() => go('chat', { taskId: task.id })} label="Chat" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: t.colors.line, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14 }}>
        <Icon name="chat" size={14} color={t.colors.accentDeep} />
        <RNText style={tx('700', 13, t.colors.accentDeep)}>Chat</RNText>
      </Pressy>
    </View>
  );

  // The report card under the banner (V07, the same card the customer sees): open now, or decided with a report row.
  const reportCard =
    worker && (disputed || (report && WORKER_REPORT_STATUSES.includes(status ?? ''))) ? (
      <ReportCard
        role="worker"
        status={status ?? 'DISPUTED'}
        report={report}
        otherName={other?.display_name?.trim() || 'the customer'}
        // The money card below already shows what the worker earns and that it is on hold.
        heldText={null}
        refundTo={planB || (task.funded_via ?? 'wallet') !== 'wallet' ? 'source' : 'wallet'}
        // The full Proof of work card is further down once the work was sent: then the report card has no proof row.
        proof={proof && (doneAt || finished) ? undefined : proof ? { summary: proof.summary, files: Array.isArray(proof.files) ? proof.files.length : 0, at: proof.created_at } : null}
        onAddInfo={() => go('contact', { taskId: task.id, taskTitle: task.title, topic: 'task' })}
        style={{ marginTop: 12 }}
      />
    ) : null;
  // Paid and not started: the real swipe is on its own screen.
  const startButton =
    hunt ? (
      // The payment opens the find by itself; this is for the rare time it did not.
      !worker && status === 'LOCKED' && funded ? <PrimaryAction label="Open the find" busy={busy} onPress={() => void openFind()} /> : null
    ) : onJob && status === 'LOCKED' && funded ? (
      <PrimaryAction label="Swipe to start" onPress={() => go('swipe', { taskId: task.id, title: task.title, priceMinor: offerMinor, escrowMinor })} />
    ) : null;
  // An open report: the report card replaces the banner, which said the same (reported, TaskDrop reviewing, on hold).
  const bannerView = (
    <>
      {disputed && reportCard ? null : <StatusBanner {...banner} />}
      {startButton}
      {reportCard}
    </>
  );

  // Either side can raise a problem while the job is under way; it freezes the payment for the team to decide.
  // A job the poster's worker has only just started (no proof yet) is the poster's to cancel, not report (lib/taskRights).
  const canReport = canReportTask(worker ? 'worker' : 'poster', task, now);
  // Late work: the customer can move the agreed date (the late notice says so).
  const moreTimeLink =
    !worker && late && canGiveMoreTime(task) ? (
      <Pressable
        onPress={() => setMoreTime(true)}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel="Give more time"
        style={{ alignSelf: 'center', marginTop: 10, padding: 8 }}
      >
        <RNText style={tx('700', 13, t.colors.accentDeep)}>Give more time</RNText>
      </Pressable>
    ) : null;
  // Changes were asked, and the customer is happy with the work after all.
  const approveAsIs =
    !worker && status === 'REVISION_REQUESTED' ? (
      <Pressable onPress={() => setConfirmingRelease(true)} disabled={busy} accessibilityRole="button" style={{ alignSelf: 'center', marginTop: 10, padding: 8 }}>
        <RNText style={tx('700', 13, t.colors.accentDeep)}>Approve as it is</RNText>
      </Pressable>
    ) : null;
  // The worker's way out until the work is sent; after that a problem is reported instead.
  const leaveLink =
    onJob && (status === 'LOCKED' || status === 'TASK_STARTED' || status === 'OVERDUE') ? (
      <Pressable onPress={() => setLeaving(true)} disabled={busy} accessibilityRole="button" style={{ alignSelf: 'center', marginTop: 10, padding: 8 }}>
        <RNText style={tx('700', 13, t.colors.muted)}>{LEAVE_LABEL}</RNText>
      </Pressable>
    ) : null;

  const reportLink = (
    <Pressable
      onPress={() => setReporting(true)}
      accessibilityRole="button"
      accessibilityLabel="Report a problem"
      style={{ alignSelf: 'center', marginTop: 10, padding: 8 }}
    >
      <RNText style={tx('700', 13, t.colors.signalDeep)}>Report a problem</RNText>
    </Pressable>
  );

  // The poster's three answers to sent work.
  const reviewing = !worker && status === 'WORK_DONE';
  const reviewActions = reviewing ? (
    <>
      <PrimaryAction label="Approve and release payment" busy={busy} onPress={() => setConfirmingRelease(true)} />
      {changing ? (
        <View style={{ marginTop: 12, gap: 8 }}>
          <Field
            label="What should they change?"
            value={changeNote}
            onChangeText={setChangeNote}
            multiline
            maxLength={2000}
            placeholder="E.g. the left corner still has paint on it"
          />
          <PrimaryAction label="Send back for changes" busy={busy} onPress={() => setAsking('changes')} />
          <Pressable onPress={() => setChanging(false)} disabled={busy} accessibilityRole="button" style={{ alignSelf: 'center', padding: 4 }}>
            <RNText style={tx('700', 13, t.colors.muted)}>Not now</RNText>
          </Pressable>
        </View>
      ) : hunt ? null : (
        <Pressable onPress={() => setChanging(true)} disabled={busy} accessibilityRole="button" style={{ alignSelf: 'center', marginTop: 12, padding: 4 }}>
          <RNText style={tx('700', 13, t.colors.accentDeep)}>Ask for changes</RNText>
        </Pressable>
      )}
      {canReport ? reportLink : null}
    </>
  ) : worker && finished ? (
    // The worker rates the customer too (submit_review takes it); there was no way to reach it from here (sweep 2 Dec).
    <PrimaryAction
      label="Rate the customer"
      onPress={() => go('review', { title: task.title ?? '', taskId: task.id, price: formatINR(splitPaid ? earnsMinor : offerMinor), side: 'earn' })}
    />
  ) : null;

  // Proof of work, once sent: both sides see it; the poster answers it right under the files.
  const proofShown = Boolean(proof && (doneAt || finished));
  const findPin = hunt && proof ? pinInProof(proof.summary) : null;
  const proofCard =
    proof && proofShown ? (
      <View style={card}>
        <Caption>{hunt ? 'The find' : 'Proof of work'}</Caption>
        <RNText style={tx('400', 14, t.colors.ink, { marginTop: 8, lineHeight: 21 })}>{hunt ? proof.summary.replace('Hunt find: ', '') : proof.summary}</RNText>
        {findPin ? (
          <Pressable
            onPress={() => void Linking.openURL(pinLink(findPin.lat, findPin.lng))}
            accessibilityRole="link"
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, alignSelf: 'flex-start' }}
          >
            <Icon name="pin" size={14} color={t.colors.accentDeep} />
            <RNText style={tx('700', 13, t.colors.accentDeep)}>Open the pin in maps</RNText>
          </Pressable>
        ) : null}
        {proof.files.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>{proof.files.map((f) => fileTile(f))}</View>
        ) : null}
        <RNText style={tx('400', 11, t.colors.muted, { marginTop: 10 })}>Sent {when(proof.created_at)}</RNText>
        {reviewActions}
      </View>
    ) : reviewActions ? (
      <View style={card}>{reviewActions}</View>
    ) : null;

  // Proof sent before changes were asked: under the current proof once the work is in again, or all of it while
  // the changes are being made. Both sides keep it as the job's history. A job never sent back has none.
  const rr = task.revision_requested_at;
  const history = !rr ? [] : proofShown ? proofsBefore(proofs.slice(1), rr) : status === 'REVISION_REQUESTED' ? proofsBefore(proofs, rr) : [];
  const historyCard = history.length ? (
    <View style={card}>
      <Caption>{history.length === 1 ? 'Earlier proof' : `Earlier proof · ${history.length}`}</Caption>
      {history.slice(0, 5).map((p, i) => (
        <View key={p.id} style={i > 0 ? { marginTop: 14, paddingTop: 14, borderTopWidth: 1, borderTopColor: t.colors.line } : { marginTop: 10 }}>
          <RNText style={tx('400', 13, t.colors.ink, { lineHeight: 19 })} numberOfLines={6}>
            {p.summary}
          </RNText>
          {p.files.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>{p.files.map((f) => fileTile(f))}</View> : null}
          <RNText style={tx('400', 11, t.colors.muted, { marginTop: 8 })}>Sent {when(p.created_at)}</RNText>
        </View>
      ))}
    </View>
  ) : null;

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
  const cardRows: CardRow[] = taskCardRows({
    viewer,
    descFacts: parseDescription(task.description).facts,
    budget: formatINR(task.benchmark_minor),
    closes: null,
    category: categoryLabel(task),
    difficulty: task.difficulty,
    location: taskCardLocation(viewer, { address: detail.address, locLabel: task.loc_label, hasPin: task.loc_lat != null, rough: roughPlace }),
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
          {afterWorkNote(onWallet, TIMING.REVIEW_WINDOW_DAYS, fees.clearingDays)}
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

  if (split) {
    // Wide desktop: the person, where it stands, the work and the progress on the left; the money and the
    // job's details in a side column on the right (components/TwoPane.tsx).
    return (
      <Screen padded={false}>
        {headerRow}
        {/* The cards line up with the page header, 20 px in from the column edge. */}
        <View style={{ flex: 1, paddingHorizontal: 20 }}>
        <TwoPane
          fixed="right"
          width={Math.round(Math.min(380, Math.max(320, contentWidth('feed') * 0.3)))}
          left={
            <View style={{ marginTop: -12 }}>
              {personCard}
              {bannerView}
              {worker ? (proofCard ?? proofForm) : proofCard}
              {historyCard}
              {progressCard}
              {crewCard}
              {bottomReport}
            </View>
          }
          right={
            <View style={{ marginTop: -12 }}>
              {moneyCard}
              {detailsCards}
              {whatNext}
            </View>
          }
          single={null}
        />
        </View>
        {sheets}
      </Screen>
    );
  }

  return (
    <Screen scroll padded={false}>
      <View style={{ paddingHorizontal: 20, paddingTop: 6, paddingBottom: 28 }}>
        {headerRow}
        {personCard}
        {bannerView}
        {worker ? (
          <>
            {moneyCard}
            {detailsCards}
            {proofCard ?? proofForm}
            {historyCard}
          </>
        ) : (
          <>
            {proofCard}
            {historyCard}
            {moneyCard}
            {detailsCards}
          </>
        )}
        {progressCard}
        {crewCard}
        {whatNext}
        {bottomReport}
      </View>
      {sheets}
    </Screen>
  );
}

function PrimaryAction({ label, onPress, busy, disabled }: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean }) {
  const t = useTheme();
  const off = disabled || busy;
  return (
    <Pressy
      onPress={() => !off && onPress()}
      style={{ marginTop: 16, borderRadius: 999, paddingVertical: 16, alignItems: 'center', backgroundColor: off ? t.colors.surface2 : t.colors.btn }}
    >
      {busy ? <ActivityIndicator color={t.colors.onBtn} /> : <RNText style={tx('700', 16, off ? t.colors.muted : t.colors.onBtn)}>{label}</RNText>}
    </Pressy>
  );
}
