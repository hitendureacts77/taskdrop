import { useRef, useState } from 'react';
import { View, Text as RNText } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useActions } from '../providers/AppStateProvider';
import { sendFeedback, type FeedbackKind } from '../data/extras';
import { BottomSheet, Field, Pill, PrimaryButton } from './kit';
import { lengthHint } from '../lib/fieldHint';
import { tx } from './primitives';
import { isNeedsAccount, useAccountHold } from '../lib/guest';
import { FeedbackAttach } from './FeedbackFiles';
import type { FeedbackFile } from '../lib/media';

const KINDS: { key: FeedbackKind; label: string }[] = [
  { key: 'broken', label: 'Something is broken' },
  { key: 'confusing', label: 'Something is confusing' },
  { key: 'idea', label: 'I have an idea' },
  { key: 'praise', label: 'Something I love' },
];

/** "Send feedback": goes straight to the team, no reply expected. */
export function FeedbackSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  // Steps aside while the account pop-up, or the sign-in page it opened, is showing.
  const held = useAccountHold();
  const t = useTheme();
  const { screen } = useNav();
  const { flash, celebrate } = useActions();
  const [kind, setKind] = useState<FeedbackKind>('idea');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<FeedbackFile[]>([]);
  const [uploading, setUploading] = useState(false);

  // A ref, not busy: a double tap in one frame sent the same feedback twice (there is no server dedupe for it).
  const sending = useRef(false);
  const send = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      await sendFeedback(kind, body, screen, files);
      setBody('');
      setFiles([]);
      onClose();
      celebrate('Thanks — the team will read it');
    } catch (e) {
      if (isNeedsAccount(e)) return;
      flash(e instanceof Error ? e.message : 'Could not send that');
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      visible={visible && !held}
      onClose={onClose}
      title="Send feedback"
      subtitle="Goes straight to the team that builds TaskDrop. For help with a payment or a task, use Help & support instead."
      footer={<PrimaryButton label="Send feedback" onPress={() => void send()} busy={busy} disabled={body.trim().length < 3 || uploading} />}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {KINDS.map((k) => (
          <Pill key={k.key} label={k.label} active={kind === k.key} onPress={() => setKind(k.key)} />
        ))}
      </View>
      <Field
        style={{ marginTop: 14 }}
        value={body}
        onChangeText={setBody}
        multiline
        maxLength={2000}
        placeholder="Tell us what happened or what you’d like"
        hint={lengthHint(body, 3, 'your feedback') ?? undefined}
      />
      <FeedbackAttach files={files} onChange={setFiles} onBusy={setUploading} note="Only you and the team can see them." />
      <RNText style={tx('400', 11, t.colors.muted, { marginTop: 8 })}>
        We attach the screen you were on, so you don’t have to describe where you were.
      </RNText>
    </BottomSheet>
  );
}
