import { Linking } from 'react-native';
import { formatINR } from '../../components/ui';
import { formatDeadline } from '../../components/DateTimeSheet';
import { settledMoney } from '../../lib/taskMoney';
import { confirmRelease, huntAcceptFind, huntFinds, markWorkDone, requestRevision, setTaskDue, submitProof } from '../../data/api';
import { pickDocument, pickMedia, signedMediaUrl, uploadProofFile, type ProofFile } from '../../lib/media';
import { isHunt } from '../../lib/hunt';
import { maskContacts } from '../../lib/mask';
import { agreedMinor, workerEarnsMinor } from '../../lib/heldWords';
import { newProofNeeded, proofStillNeeded } from '../../lib/proofNeeds';
import { proofKey } from '../../lib/jobSide';
import { jobClock, type JobClock } from '../../lib/jobClock';
import { jobPaid } from '../../lib/workerMoney';
import { when } from './helpers';
import { useActiveState } from './useActiveState';

export function buildActiveFacts(s: ReturnType<typeof useActiveState>, detail: NonNullable<ReturnType<typeof useActiveState>['detail']>, task: NonNullable<ReturnType<typeof useActiveState>['task']>) {
  const { go, userId, flash, celebrate, fees, hold, proofs, setProofUrls, now, setBusy, sendingRef, sentProofRef, setMoreTime, setChanging, changeNote, setChangeNote, summary, files, setFiles, uploading, setUploading, load, worker, status, doneAt, startedAt, running, dueMs } = s;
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

  return { ...s, detail, task, other, otherName, escrowMinor, finished, settled, splitPaid, earnsMinor, offerMinor, cancelled, disputed, funded, onJob, clockDeadline, overdue, late, dueText, clockAt, hunt, huntSteps, workSteps, steps, addPhoto, addDocument, openFile, stillNeeded, finishWork, approve, openFind, giveMoreTime, askChanges };
}
