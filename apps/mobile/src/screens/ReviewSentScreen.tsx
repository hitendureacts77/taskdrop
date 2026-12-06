import { useEffect, useState } from 'react';
import { View, Text as RNText, Pressable, ScrollView } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Screen } from '../components/ui';
import { Icon } from '../components/Icon';
import { Avatar } from '../components/ui';
import { PrimaryButton } from '../components/kit';
import { tx } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useAuth } from '../providers/AuthProvider';
import { useActions } from '../providers/AppStateProvider';
import { getTask } from '../data/api';
import { appOrigin } from '../lib/links';
import { copyLink, shareTo, type Shareable } from '../lib/share';
import { shareNudgeDue } from '../lib/shareNudge';

/**
 * After a review (A11, I7): thanks, "Book <name> again" (a copy of the task, the same worker asked first), and
 * a share card shown at most once a week. Reached by a stack reset to My tasks and then a push, so Back from
 * here lands on My tasks, never on the finished review form.
 * Params: taskId, workerId, workerName (all optional), reviewed ('0' when the person tapped Not now).
 */
export function ReviewSentScreen() {
  const t = useTheme();
  const { params, go, back } = useNav();
  const { mode } = useMode();
  const { userId } = useAuth();
  const { flash } = useActions();

  const hire = params.side ? params.side !== 'earn' : mode !== 'worker';
  const taskId = typeof params.taskId === 'string' ? params.taskId : null;
  const workerId = typeof params.workerId === 'string' ? params.workerId : null;
  const workerName = typeof params.workerName === 'string' && params.workerName.trim() ? params.workerName.trim() : null;
  const skipped = params.reviewed === '0';
  const first = workerName ? workerName.split(' ')[0]! : null;

  const [showShare, setShowShare] = useState(false);
  const [busy, setBusy] = useState(false);
  const storeKey = `taskdrop.shareNudge.v1.${userId ?? 'guest'}`;
  useEffect(() => {
    let live = true;
    void AsyncStorage.getItem(storeKey)
      .then((raw) => {
        if (!live) return;
        if (shareNudgeDue(raw ? Number(raw) : null, Date.now())) {
          setShowShare(true);
          void AsyncStorage.setItem(storeKey, String(Date.now())).catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [storeKey]);

  const origin = appOrigin();
  const item: Shareable | null = origin
    ? { title: 'TaskDrop', message: 'Need a hand with something? Ask on TaskDrop. Posting is free.', url: origin }
    : null;

  const bookAgain = async () => {
    if (busy || !taskId) return;
    setBusy(true);
    try {
      const task = await getTask(taskId);
      if (!task) {
        flash('That task is not available');
        return;
      }
      go('aiPost', workerId && first ? { similar: task, preferWorker: { id: workerId, name: workerName ?? first } } : { similar: task });
    } catch {
      flash('Could not open that task. Try again');
    } finally {
      setBusy(false);
    }
  };

  const say = (outcome: string) => {
    if (outcome === 'copied') flash('Link copied');
    else if (outcome === 'failed') flash('Could not share that link');
  };

  const mini = (label: string, icon: 'send' | 'copy', onPress: () => void, filled: boolean) => (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        minHeight: 44,
        borderRadius: 999,
        backgroundColor: filled ? t.colors.btn : 'transparent',
        borderWidth: 1.5,
        borderColor: filled ? t.colors.btn : t.colors.accentBorder,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Icon name={icon} size={16} color={filled ? t.colors.onAccent : t.colors.accentDeep} />
      <RNText style={tx('700', 14, filled ? t.colors.onAccent : t.colors.accentDeep)}>{label}</RNText>
    </Pressable>
  );

  return (
    <Screen padded={false}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 40, paddingBottom: 32 }} showsVerticalScrollIndicator={false}>
        <View style={{ alignItems: 'center' }}>
          <View style={{ width: 72, height: 72, borderRadius: 999, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="check" size={36} color={t.colors.accentDeep} strokeWidth={2.6} />
          </View>
          <RNText accessibilityRole="header" style={tx('800', 28, t.colors.ink, { marginTop: 16, letterSpacing: -0.8, textAlign: 'center' })}>
            {skipped ? 'No problem' : 'Thanks for the review'}
          </RNText>
          <RNText style={tx('400', 15, t.colors.muted, { marginTop: 8, textAlign: 'center', lineHeight: 21 })}>
            {skipped
              ? 'You can rate from the task any time.'
              : hire
                ? `${first ?? 'The worker'} gets paid today. Your review helps others pick well.`
                : 'Your review helps others stay safe and pick well.'}
          </RNText>
        </View>

        {hire && taskId ? (
          <View style={{ marginTop: 24, borderRadius: 18, borderWidth: 1, borderColor: t.colors.line, backgroundColor: t.colors.surface, padding: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Avatar name={workerName ?? 'Worker'} size={44} />
              <View style={{ flex: 1 }}>
                <RNText style={tx('700', 15, t.colors.ink)}>{first ? `Need ${first} again?` : 'Need this again?'}</RNText>
                <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })}>
                  {first ? `Same task, ${first} gets asked first` : 'Post the same task again'}
                </RNText>
              </View>
            </View>
            <PrimaryButton label={first ? `Book ${first} again` : 'Post it again'} onPress={() => void bookAgain()} busy={busy} style={{ marginTop: 12, minHeight: 46 }} />
          </View>
        ) : null}

        {showShare && item ? (
          <View style={{ marginTop: 14, borderRadius: 18, borderWidth: 1, borderColor: t.colors.accentBorder, backgroundColor: t.colors.accentSoft, padding: 16 }}>
            <RNText style={tx('700', 15, t.colors.ink)}>Know someone who needs a hand?</RNText>
            <RNText style={tx('400', 13, t.colors.muted, { marginTop: 4 })}>Send them TaskDrop. Posting is free.</RNText>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              {mini('WhatsApp', 'send', () => void shareTo('whatsapp', item).then(say), true)}
              {mini('Copy link', 'copy', () => void copyLink(item.url).then(say), false)}
            </View>
          </View>
        ) : null}

        <Pressable
          onPress={back}
          accessibilityRole="button"
          accessibilityLabel={hire ? 'Back to My tasks' : 'Back to My work'}
          style={({ pressed }) => ({ marginTop: 18, minHeight: 50, borderRadius: 999, borderWidth: 1.5, borderColor: t.colors.line, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}
        >
          <RNText style={tx('700', 15, t.colors.ink)}>{hire ? 'Back to My tasks' : 'Back to My work'}</RNText>
        </Pressable>
      </ScrollView>
    </Screen>
  );
}
