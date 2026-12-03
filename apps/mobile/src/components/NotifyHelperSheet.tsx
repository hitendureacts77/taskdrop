import { useEffect, useState } from 'react';
import { Text as RNText, View } from 'react-native';
import { BottomSheet, MenuRow, Shimmer } from './kit';
import { tx } from './primitives';
import { formatINR } from './ui';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useAuth } from '../providers/AuthProvider';
import { listMyTasks, notifyHelperAboutTask, notifyRegularsAboutTask, type Task } from '../data/api';
import { messageOf } from '../lib/errors';
import { regularsSentText } from '../lib/regularsText';

export type NotifyHelper = {
  id: string;
  name: string;
  /** A finished task to start the new post from ("Notify about a task" on a My tasks card). */
  similar?: Task;
};

/**
 * "Notify about a task" (task 1.21 row C, owner 27 Nov 2026): pick one of your open tasks, or post a new
 * one, and this person gets one notification with its link. Nothing is reserved for them: the task stays
 * open to everyone, and they send an offer like anyone else. The server allows it only for someone you
 * hired before, never for a blocked or deleted person, and once per person per task (migration 231).
 *
 * With `all` (My regulars "Notify all about a task", row N, owner 1 Dec 2026) the picked task goes to every
 * regular in one tap (migration 294), each of them once per task.
 */
export function NotifyHelperSheet({
  helper,
  all = null,
  onClose,
  flash,
}: {
  helper: NotifyHelper | null;
  /** Send to every regular instead of one person: how many regulars there are. */
  all?: { count: number } | null;
  onClose: () => void;
  flash: (msg: string) => void;
}) {
  const t = useTheme();
  const { go } = useNav();
  const { userId } = useAuth();
  const [open, setOpen] = useState<Task[] | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  // A failed read offers a retry: it used to list nothing, as if the poster had no open task (poster bug hunt).
  const [failed, setFailed] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const visible = helper !== null || all !== null;

  useEffect(() => {
    if (!visible || !userId) return;
    let alive = true;
    setOpen(null);
    setFailed(false);
    listMyTasks(userId, 'request')
      .then((list) => alive && setOpen(list.filter((x) => x.status === 'OPEN')))
      .catch(() => {
        if (!alive) return;
        setOpen([]);
        setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [visible, userId, reloadTick]);

  const first = helper?.name.split(' ')[0] ?? '';

  const send = async (task: Task) => {
    if (sending) return;
    setSending(task.id);
    try {
      if (helper) {
        const r = await notifyHelperAboutTask(task.id, helper.id);
        flash(r.already ? `${first} was already told about this task` : `${first} was notified. Your task stays open to everyone`);
      } else {
        flash(regularsSentText(await notifyRegularsAboutTask(task.id)));
      }
      onClose();
    } catch (e) {
      flash(messageOf(e, helper ? 'Could not notify them. Try again' : 'Could not send it to your regulars. Try again'));
    } finally {
      setSending(null);
    }
  };

  const postNew = () => {
    onClose();
    if (!helper) {
      // All regulars: post first; "Send to my regulars" waits on the task page right after posting.
      go('aiPost');
      return;
    }
    const preferWorker = { id: helper.id, name: helper.name };
    go('aiPost', helper.similar ? { similar: helper.similar, preferWorker } : { preferWorker });
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} title={helper ? `Notify ${first} about a task` : 'Notify all your regulars'}>
      <RNText style={tx('500', 13, t.colors.muted, { lineHeight: 19, marginBottom: 6 })}>
        {helper
          ? `${first} gets a notification with the link. Your task stays open to everyone.`
          : `Pick a task. ${all?.count === 1 ? 'Your regular gets' : `Your ${all?.count ?? ''} regulars each get`} one notification with the link. Your task stays open to everyone.`}
      </RNText>
      {open === null ? (
        <View style={{ gap: 8, marginTop: 6 }}>
          <Shimmer height={52} />
          <Shimmer height={52} />
        </View>
      ) : failed ? (
        <MenuRow
          icon="refresh"
          label="Couldn’t load your open tasks"
          sub="Tap to try again"
          onPress={() => setReloadTick((n) => n + 1)}
        />
      ) : (
        open.map((task) => (
          <MenuRow
            key={task.id}
            icon="send"
            label={task.title}
            sub={sending === task.id ? 'Sending…' : `Open · ${formatINR(task.benchmark_minor)}`}
            onPress={() => void send(task)}
          />
        ))
      )}
      <MenuRow
        icon="plus"
        label="Post a new task"
        sub={helper ? `${first} is notified when it goes live` : 'Then send it to your regulars in one tap'}
        onPress={postNew}
      />
    </BottomSheet>
  );
}
