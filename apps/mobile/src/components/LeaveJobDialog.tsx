import { useState } from 'react';
import { ConfirmDialog } from './kit';
import { cancelTask } from '../data/api';
import { useApp } from '../providers/AppStateProvider';
import { workerIsLate } from '../lib/closeTaskText';
import { leaveJobWords } from '../lib/consequences';
import { isHunt } from '../lib/hunt';
import type { Task } from '../data/api';

/** The quiet way out of a job, on the job page and in the My work card's menu. */
export const LEAVE_LABEL = 'I can’t do this task';

export type LeavingJob = { taskId: string; paid: boolean; started?: boolean; late?: boolean; hunt?: boolean };

/** The job as the leave question needs it. `task` is missing only when the list has not loaded it. */
export function leavingJob(taskId: string, task: Task | null | undefined): LeavingJob {
  if (!task) return { taskId, paid: false };
  return {
    taskId,
    paid: Boolean(task.funded_at),
    started: task.status === 'TASK_STARTED' || task.status === 'OVERDUE',
    late: task.status === 'OVERDUE' || workerIsLate(task),
    hunt: isHunt(task),
  };
}

/** Asks a hired worker once before they leave a job, says what happens to the task and the money, then leaves it. */
export function LeaveJobDialog({ job, onClose, onLeft }: { job: LeavingJob | null; onClose: () => void; onLeft: () => void }) {
  const { flash } = useApp();
  const [busy, setBusy] = useState(false);
  const leave = async () => {
    if (!job || busy) return;
    setBusy(true);
    try {
      await cancelTask(job.taskId);
      flash('You left the task. The customer has been told.');
      onClose();
      onLeft();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not leave this task. Please try again.');
      onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <ConfirmDialog
      visible={job !== null}
      {...leaveJobWords(job ?? { paid: false })}
      busy={busy}
      onCancel={onClose}
      onConfirm={() => void leave()}
    />
  );
}
