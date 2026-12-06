import { useEffect, useState } from 'react';
import { Pressable, Text as RNText, View } from 'react-native';
import { useActions } from '../providers/AppStateProvider';
import { useTheme } from '../providers/ThemeProvider';
import { blockUser, reportContent } from '../data/api';
import { BottomSheet, Field, PrimaryButton } from './kit';
import { lengthHint } from '../lib/fieldHint';
import { blockWarning } from '../lib/blockWarning';
import { tx } from './primitives';
import { isNeedsAccount, useAccountHold } from '../lib/guest';

const TITLES = { user: 'Report this person', task: 'Report this task', message: 'Report this message', review: 'Report this review' } as const;

/**
 * Report a person, a task, a message or a review to the TaskDrop team (not a dispute: no payment is
 * held). The team sees it in the admin panel's reports queue. Optionally block
 * the person at the same time.
 */
export function ReportSheet({
  visible,
  onClose,
  targetType,
  targetId,
  personId,
  personName,
  taskStatus,
}: {
  visible: boolean;
  onClose: () => void;
  targetType: 'user' | 'task' | 'message' | 'review';
  targetId: string | null;
  /** Who to offer to block; omit to hide the option. */
  personId?: string | null;
  personName?: string;
  /** The status of the task these two have together, when the screen knows it (the chat). */
  taskStatus?: string | null;
}) {
  // Steps aside while the account pop-up, or the sign-in page it opened, is showing.
  const held = useAccountHold();
  const t = useTheme();
  const { flash, celebrate } = useActions();
  const [reason, setReason] = useState('');
  const [block, setBlock] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (visible) {
      setReason('');
      setBlock(false);
    }
  }, [visible]);

  const send = async () => {
    if (busy) return;
    if (!targetId) return flash('Try again in a moment');
    if (reason.trim().length < 5) return flash('Tell us what is wrong, in a few words');
    setBusy(true);
    try {
      await reportContent(targetType, targetId, reason);
      let blocked = false;
      if (block && personId) {
        blocked = await blockUser(personId).then(() => true, () => false);
      }
      onClose();
      if (block && personId && !blocked) flash('Reported, but we could not block them');
      else celebrate(blocked ? 'Reported and blocked' : 'Thanks, we will look into it');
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
      {personId ? (
        <Pressable
          onPress={() => setBlock((b) => !b)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: block }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 }}
        >
          <View
            style={{
              width: 22,
              height: 22,
              borderRadius: 6,
              borderWidth: 2,
              borderColor: block ? t.colors.accentDeep : t.colors.line,
              backgroundColor: block ? t.colors.accentDeep : 'transparent',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {block ? <RNText style={tx('800', 13, t.colors.onBtn)}>✓</RNText> : null}
          </View>
          <RNText style={tx('600', 14, t.colors.ink, { flex: 1 })}>Also block {personName ?? 'this person'}</RNText>
        </Pressable>
      ) : null}
      {personId && block ? (
        <RNText accessibilityLiveRegion="polite" style={tx('500', 13, t.colors.signalDeep, { marginTop: 8, lineHeight: 18 })}>
          {blockWarning(taskStatus)}
        </RNText>
      ) : null}
    </BottomSheet>
  );
}
