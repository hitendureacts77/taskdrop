import { useCallback, useEffect, useRef, useState } from 'react';
import { Text as RNText, Pressable } from 'react-native';
import { Icon } from '../../components/Icon';
import { reportError } from '../../lib/errors';
import { useDesktopHeaderPortal } from '../../components/pageHeader';
import { useTheme } from '../../providers/ThemeProvider';
import { useNav } from '../../providers/NavProvider';
import { useMode } from '../../providers/ModeProvider';
import { useAuth } from '../../providers/AuthProvider';
import { useActions } from '../../providers/AppStateProvider';
import { getTaskDetail, getTaskHold, listProofs, type Proof, type TaskDetail, type TaskHold } from '../../data/api';
import { signedMediaUrls, type ProofFile } from '../../lib/media';
import { tx } from '../../components/primitives';
import { useFees } from '../../lib/useFees';
import { useLayout } from '../../lib/layout';
import { isWorkerSide } from '../../lib/jobSide';
import { jobDeadline } from '../../lib/jobClock';
import { type ReportInfo } from '../../components/TaskProgressCards';
import { listDisputeReasons } from '../../data/extras';
import { WORKER_REPORT_STATUSES } from './helpers';

export function useActiveState() {
  const t = useTheme();
  const { params, back, go } = useNav();
  const { mode } = useMode();
  const { userId } = useAuth();
  const { flash, celebrate } = useActions();
  const { twoPane: split, contentWidth } = useLayout();
  const fees = useFees();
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

  // Only the newest read is shown: a slow answer for an older request must not land over a newer one.
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const my = ++loadSeq.current;
    if (!taskId) return setDetail(null);
    const [d, list, h] = await Promise.all([getTaskDetail(taskId), listProofs(taskId), getTaskHold(taskId).catch(() => undefined)]);
    if (my !== loadSeq.current) return;
    setDetail(d);
    setHold(h);
    setProof(list[0] ?? null);
    setProofs(list);
    setFailed(false);
    const paths = [...new Set(list.flatMap((p) => p.files).filter((f) => f.kind !== 'file').map((f) => f.path))];
    if (paths.length) {
      const urls = await signedMediaUrls(paths);
      if (my === loadSeq.current) setProofUrls(urls);
    }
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

  return { t, params, back, go, mode, userId, flash, celebrate, split, contentWidth, fees, taskId, detail, setDetail, hold, setHold, failed, setFailed, proof, setProof, proofs, setProofs, proofUrls, setProofUrls, now, setNow, busy, setBusy, sendingRef, sentProofRef, confirmingRelease, setConfirmingRelease, leaving, setLeaving, reporting, setReporting, moreTime, setMoreTime, asking, setAsking, changing, setChanging, changeNote, setChangeNote, summary, setSummary, files, setFiles, uploading, setUploading, load, loadOrFail, task, worker, status, doneAt, startedAt, running, dueMs, reportFor, report, setReport, detailsButton, knownTitle, desktopHeader };
}
