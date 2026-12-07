import { useCallback, useEffect, useState } from 'react';
import { View, Text as RNText, type StyleProp, type ViewStyle } from 'react-native';
import { Pressy, tx } from './primitives';
import { formatINR, cardSurface } from './ui';
import { GetPaidSheet } from './GetPaidSheet';
import { ConfirmDialog } from './kit';
import { useTheme } from '../providers/ThemeProvider';
import { useNav, useFocusTick } from '../providers/NavProvider';
import { useApp } from '../providers/AppStateProvider';
import { acceptInvite, declineInvite, getTaskInvites, type TaskInvites } from '../data/api';
import { acceptInviteWords, declineInviteWords } from '../lib/consequences';
import { closesInText, inviteIsLive, workerInviteState } from '../lib/inviteText';

type Worker = Extract<TaskInvites, { mine: 'worker' }>;

/**
 * What an invited helper sees on the task page (Plan B, task 292): "You're invited. First to accept gets it."
 * Royal blue, because it is about earning. Accept needs a UPI or bank to be paid into; without one the button
 * opens the Get paid sheet instead. The server decides who is first.
 */
export function WorkerInviteCard({
  taskId,
  title,
  style,
  onLive,
}: {
  taskId: string;
  title?: string;
  style?: StyleProp<ViewStyle>;
  /** Whether an invite is live for this worker: the offer behind it cannot be withdrawn then. */
  onLive?: (live: boolean) => void;
}) {
  const t = useTheme();
  const { go } = useNav();
  const { flash, celebrate } = useApp();
  const focusTick = useFocusTick();
  const [invite, setInvite] = useState<Worker | null>(null);
  const [busy, setBusy] = useState(false);
  const [getPaid, setGetPaid] = useState(false);
  const [asking, setAsking] = useState<'accept' | 'decline' | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await getTaskInvites(taskId);
      setInvite(r && r.mine === 'worker' ? r : null);
    } catch {
      setInvite(null);
    }
  }, [taskId]);

  useEffect(() => {
    void load();
  }, [load, focusTick]);

  const live = invite !== null && inviteIsLive(invite.status);
  useEffect(() => onLive?.(live), [live, onLive]);

  // The job page shows the real state: the payment being confirmed, then Swipe to start.
  const openJob = (priceMinor: number) => go('active', { taskId, ...(title ? { title } : null), priceMinor });

  if (!invite) return null;
  const state = workerInviteState(invite.status);
  if (!state) return null;

  const box = { ...cardSurface(t, 18), padding: 16, backgroundColor: t.colors.purpleSoft } as const;

  if (state === 'lost' || state === 'closed') {
    return (
      <View style={[box, style]}>
        <RNText style={tx('700', 15, t.colors.purpleDeep)}>{state === 'lost' ? 'Someone else took it.' : 'This invite has closed.'}</RNText>
      </View>
    );
  }
  if (state === 'accepted') {
    return (
      <View style={[box, style]}>
        <RNText style={tx('700', 15, t.colors.purpleDeep)}>You got this task.</RNText>
        <Pressy
          onPress={() => openJob(invite.offer_minor)}
          style={{ marginTop: 12, backgroundColor: t.colors.purpleFill, borderRadius: 999, paddingVertical: 14, alignItems: 'center' }}
        >
          <RNText style={tx('700', 15, t.colors.onAccent)}>Open the task</RNText>
        </Pressy>
      </View>
    );
  }

  const left = closesInText(invite.expires_at);
  const accept = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await acceptInvite(taskId);
      celebrate('You got the task');
      await load();
      openJob(invite.offer_minor);
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not accept this invite');
      void load();
    } finally {
      setBusy(false);
    }
  };
  const decline = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await declineInvite(taskId);
      flash('Invite declined');
      await load();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not decline this invite');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[box, style]} accessibilityLiveRegion="polite">
      <RNText style={tx('800', 17, t.colors.purpleDeep, { letterSpacing: -0.3 })}>You’re invited. First to accept gets it.</RNText>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 10, gap: 10 }}>
        <RNText style={tx('700', 14, t.colors.purpleDeep)}>
          You get <RNText style={tx('800', 14, t.colors.purpleDeep, { fontVariant: ['tabular-nums'] })}>{formatINR(invite.worker_share_minor)}</RNText>
        </RNText>
        {left ? <RNText style={tx('600', 12.5, t.colors.purpleDeep)}>{left}</RNText> : null}
      </View>
      <Pressy
        onPress={() => (invite.payee_ready ? setAsking('accept') : setGetPaid(true))}
        disabled={busy}
        style={{ marginTop: 14, backgroundColor: t.colors.purpleFill, borderRadius: 999, paddingVertical: 14, alignItems: 'center', opacity: busy ? 0.7 : 1 }}
      >
        <RNText style={tx('700', 15, t.colors.onAccent)}>{invite.payee_ready ? 'Accept' : 'Add UPI to accept'}</RNText>
      </Pressy>
      <Pressy onPress={() => setAsking('decline')} disabled={busy} style={{ marginTop: 4, paddingVertical: 12, alignItems: 'center' }}>
        <RNText style={tx('600', 14, t.colors.purpleDeep)}>No thanks</RNText>
      </Pressy>
      <ConfirmDialog
        visible={asking !== null}
        {...(asking === 'decline' ? declineInviteWords() : acceptInviteWords(formatINR(invite.worker_share_minor)))}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          const what = asking;
          setAsking(null);
          void (what === 'decline' ? decline() : accept());
        }}
      />
      <GetPaidSheet visible={getPaid} onClose={() => setGetPaid(false)} onDone={() => void load()} />
    </View>
  );
}
