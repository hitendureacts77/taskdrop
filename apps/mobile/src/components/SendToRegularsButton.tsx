import { useEffect, useState } from 'react';
import { Pressable, Text as RNText } from 'react-native';
import { Icon } from './Icon';
import { tx } from './primitives';
import { useTheme } from '../providers/ThemeProvider';
import { myRegulars, notifyRegularsAboutTask } from '../data/api';
import { messageOf } from '../lib/errors';
import { regularsSentText, sendToRegularsLabel } from '../lib/regularsText';

/**
 * "Send to my regulars (N)" (owner video, 1 Dec 2026, row N): one tap tells every regular about this open task,
 * next to "Share this task" on the task page and right after posting. Hidden when the poster has no regulars.
 * The server checks everything (migration 294): only the poster, task open, never a blocked person, each regular
 * once per task, 50 a tap and 200 a day.
 */
export function SendToRegularsButton({ taskId, flash }: { taskId: string; flash: (msg: string) => void }) {
  const t = useTheme();
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let alive = true;
    setDone(false);
    void myRegulars().then((r) => alive && setCount(r.length));
    return () => {
      alive = false;
    };
  }, [taskId]);

  if (!count) return null;

  const send = async () => {
    if (busy || done) return;
    setBusy(true);
    try {
      const r = await notifyRegularsAboutTask(taskId);
      flash(regularsSentText(r));
      if (r.sent > 0 || r.already > 0) setDone(true);
    } catch (e) {
      flash(messageOf(e, 'Could not send it to your regulars. Try again'));
    } finally {
      setBusy(false);
    }
  };

  const label = done ? 'Sent to your regulars' : busy ? 'Sending…' : sendToRegularsLabel(count);
  return (
    <Pressable
      onPress={() => void send()}
      disabled={busy || done}
      accessibilityRole="button"
      accessibilityLabel={done ? 'Sent to your regulars' : `Send this task to your ${count} ${count === 1 ? 'regular' : 'regulars'}`}
      accessibilityState={{ disabled: busy || done, busy }}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minHeight: 36,
        paddingHorizontal: 14,
        borderRadius: 999,
        backgroundColor: done ? 'transparent' : t.colors.accentDeep,
        borderWidth: 1.5,
        borderColor: done ? t.colors.accentBorder : t.colors.accentDeep,
        opacity: busy ? 0.75 : 1,
        transform: [{ scale: pressed ? 0.97 : 1 }],
      })}
    >
      <Icon name={done ? 'check' : 'users'} size={14} color={done ? t.colors.accentDeep : t.colors.onAccent} />
      <RNText style={tx('700', 13, done ? t.colors.accentDeep : t.colors.onAccent)}>{label}</RNText>
    </Pressable>
  );
}
