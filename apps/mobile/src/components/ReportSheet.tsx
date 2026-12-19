import { useEffect, useState } from 'react';
import { useActions } from '../providers/AppStateProvider';
import { reportContent } from '../data/api';
import { BottomSheet, Field, PrimaryButton } from './kit';
import { lengthHint } from '../lib/fieldHint';
import { isNeedsAccount, useAccountHold } from '../lib/guest';

const TITLES = { user: 'Report this person', task: 'Report this task', message: 'Report this message', review: 'Report this review' } as const;

/**
 * Report a person, a task, a message or a review to the TaskDrop team (not a dispute: no payment is
 * held). The team sees it in the admin panel's reports queue. There is no option to block a person
 * (owner, 19 Dec 2026).
 */
export function ReportSheet({
  visible,
  onClose,
  targetType,
  targetId,
}: {
  visible: boolean;
  onClose: () => void;
  targetType: 'user' | 'task' | 'message' | 'review';
  targetId: string | null;
}) {
  // Steps aside while the account pop-up, or the sign-in page it opened, is showing.
  const held = useAccountHold();
  const { flash, celebrate } = useActions();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (visible) setReason('');
  }, [visible]);

  const send = async () => {
    if (busy) return;
    if (!targetId) return flash('Try again in a moment');
    if (reason.trim().length < 5) return flash('Tell us what is wrong, in a few words');
    setBusy(true);
    try {
      await reportContent(targetType, targetId, reason);
      onClose();
      celebrate('Thanks, we will look into it');
    } catch (e) {
      if (isNeedsAccount(e)) return;
      flash(e instanceof Error ? e.message : 'Could not send the report');
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      visible={visible && !held}
      onClose={() => !busy && onClose()}
      title={TITLES[targetType]}
      subtitle="The TaskDrop team reads every report. The other person is not told who reported."
      footer={<PrimaryButton label="Send report" onPress={() => void send()} busy={busy} disabled={reason.trim().length < 5} />}
    >
      <Field
        label="What is wrong?"
        value={reason}
        onChangeText={setReason}
        multiline
        maxLength={500}
        placeholder="E.g. asking to pay outside TaskDrop, abusive messages, a scam"
        hint={lengthHint(reason, 5, 'what is wrong') ?? undefined}
      />
    </BottomSheet>
  );
}
