import { useState } from 'react';
import { ConfirmDialog } from './kit';
import { cancelTask } from '../data/api';
import { useApp } from '../providers/AppStateProvider';

/** The quiet way out of a job, on the job page and in the My work card's menu. */
export const LEAVE_LABEL = 'I can’t do this task';

/** Asks a hired worker once before they leave a job, says what happens to the task and the money, then leaves it. */
export function LeaveJobDialog({ job, onClose, onLeft }: { job: { taskId: string; paid: boolean } | null; onClose: () => void; onLeft: () => void }) {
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
      danger
      icon="close"
      title="Leave this task?"
      message={
        job?.paid
          ? 'The task opens again for other workers. The customer gets all their money back, and you are not paid.'
          : 'The task opens again for other workers. The customer has not paid yet, and you are not paid.'
      }
      confirmLabel="Yes, leave it"
      cancelLabel="Keep the task"
      busy={busy}
      onCancel={onClose}
      onConfirm={() => void leave()}
    />
  );
}
