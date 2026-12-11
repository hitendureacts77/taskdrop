import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text as RNText, ScrollView, Modal, Platform } from 'react-native';
import { Screen, formatINR, cardSurface } from '../components/ui';
import { BackButton, ConfirmDialog, LoadFailed, Shimmer, systemHeader } from '../components/kit';
import { Icon } from '../components/Icon';
import { Pressy, tx } from '../components/primitives';
import { ShowMore, useShowMore } from '../components/ShowMore';
import { PaymentSheet } from '../components/PaymentSheet';
import { KeyboardSafe } from '../components/KeyboardSafe';
import { useTheme } from '../providers/ThemeProvider';
import { useNav, useFocusTick } from '../providers/NavProvider';
import { useApp } from '../providers/AppStateProvider';
import { cancelInvite, getTaskInvites, moneyFundCheckout, moneyFundSync, type TaskInvites } from '../data/api';
import { reportError } from '../lib/errors';
import { paymentReturnUrl } from '../lib/links';
import { claimCheckoutWindow, dropCheckoutWindow, fillCheckoutWindow } from '../lib/checkoutWindow';
import { payButtonMode, payWaitExpired } from '../lib/payStep';
import { cancelInviteWords } from '../lib/consequences';
import { canCancelInvite, closesInText, inviteStatusLabel, roundHeadline, roundIsOpen, roundNote } from '../lib/inviteText';
import { PAYMENTS_OFF_REFUSAL, isPaymentsOff, paymentsOff, paymentsOffCard } from '../lib/moneyText';
import { useMoneyMode } from '../lib/useMoneyMode';

type Poster = Extract<TaskInvites, { mine: 'poster' }>;

/** Once the money is in for the round, it is "held" from here on. */
const PAID_STATES = ['authorized', 'capture_asked', 'captured'];

/**
 * The poster's side of "invite several helpers" (Plan B, task 292): pay once, then the first invited helper to
 * accept gets the task. Every money rule is the server's; this screen shows the round and its next step.
 */
export function InvitesScreen() {
  const inviteList = useShowMore(5, 5);
  const t = useTheme();
  const { params, go, back } = useNav();
  const focusTick = useFocusTick();
  const { flash, celebrate } = useApp();
  // M1: the server says payments are off (money paused): the off words instead of Pay.
  const { mode: money, refresh: askMode } = useMoneyMode();
  const off = paymentsOff(money);
  const taskId = typeof params.taskId === 'string' ? params.taskId : null;
  const title = typeof params.title === 'string' ? params.title : null;

  const [round, setRound] = useState<TaskInvites | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checkout, setCheckout] = useState<{ url?: string; html?: string } | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [testPay, setTestPay] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [stale, setStale] = useState(false);
  const [cancelAll, setCancelAll] = useState(false);
  const [cancelAsk, setCancelAsk] = useState<{ workerId: string; name: string } | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const winRef = useRef<Window | null>(null);
  const finished = useRef(false);

  const load = useCallback(async () => {
    if (!taskId) return setRound(null);
    try {
      setRound(await getTaskInvites(taskId));
      setFailed(false);
    } catch (e) {
      reportError(e, 'invites');
      setFailed(true);
    }
  }, [taskId]);

  useEffect(() => {
    void load();
  }, [load, focusTick]);

  /** The money is in: show the sent invites. */
  const paid = () => {
    if (finished.current) return;
    finished.current = true;
    setWaiting(false);
    setPayOpen(false);
    setTestPay(false);
    dropCheckoutWindow(winRef.current);
    celebrate('Invites sent. The first to accept gets the task.');
    void load();
  };

  const pay = async () => {
    if (busy || !taskId || off) return;
    setBusy(true);
    setStale(false);
    finished.current = false;
    winRef.current = claimCheckoutWindow();
    try {
      const out = await moneyFundCheckout(taskId, paymentReturnUrl());
      if (!('checkout' in out)) {
        dropCheckoutWindow(winRef.current);
        if (PAID_STATES.includes(out.status)) paid();
        else void load();
        return;
      }
      if (out.simulated) {
        dropCheckoutWindow(winRef.current);
        setTestPay(true);
        return;
      }
      setCheckout(out.checkout);
      setWaiting(true);
      if (Platform.OS === 'web') await fillCheckoutWindow(winRef.current, out.checkout);
      else setPayOpen(true);
    } catch (e) {
      dropCheckoutWindow(winRef.current);
      const offNow = e instanceof Error && isPaymentsOff(e.message);
      // M1: payments were switched off since this screen asked: ask again, so the off words replace Pay.
      if (offNow) void askMode();
      flash(offNow ? PAYMENTS_OFF_REFUSAL : e instanceof Error ? e.message : 'Could not start the payment. Nothing was charged.');
    } finally {
      setBusy(false);
    }
  };

  /** Staging only: the simulated provider's "payment". No real money moves. */
  const payTest = async () => {
    if (busy || !taskId) return;
    setBusy(true);
    try {
      const r = await moneyFundSync(taskId, true);
      if (PAID_STATES.includes(r.status)) paid();
      else flash('The test payment did not go through. Please try again.');
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not complete the test payment');
    } finally {
      setBusy(false);
    }
  };

  // Watch for the money (the webhook usually lands first): ask every few seconds, for about two minutes.
  useEffect(() => {
    if (!waiting || !taskId) return;
    let alive = true;
    const started = Date.now();
    const timer = setInterval(() => {
      if (payWaitExpired(started, Date.now())) {
        clearInterval(timer);
        if (alive) {
          setWaiting(false);
          setStale(true);
        }
        return;
      }
      void moneyFundSync(taskId)
        .then((r) => alive && PAID_STATES.includes(r.status) && paid())
        .catch(() => {
          /* one failed check is not worth a message; the next will try again */
        });
    }, 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, taskId]);

  const checkAgain = () => {
    if (!taskId) return;
    setStale(false);
    setWaiting(true);
    void moneyFundSync(taskId)
      .then((r) => PAID_STATES.includes(r.status) && paid())
      .catch(() => {});
  };

  const cancelOne = async (workerId: string, name: string) => {
    if (!taskId || cancelling) return;
    setCancelling(workerId);
    try {
      setRound(await cancelInvite(taskId, workerId));
      flash(`Invite to ${name} cancelled`);
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not cancel that invite');
      void load();
    } finally {
      setCancelling(null);
    }
  };

  const doCancelAll = async () => {
    if (!taskId || cancelling) return;
    setCancelling('all');
    try {
      setRound(await cancelInvite(taskId));
      setCancelAll(false);
      flash('All invites cancelled. Your money is released back.');
    } catch (e) {
      setCancelAll(false);
      flash(e instanceof Error ? e.message : 'Could not cancel the invites');
      void load();
    } finally {
      setCancelling(null);
    }
  };

  const mode = payButtonMode({ busy, waiting, stale });
  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
      <BackButton onBack={back} title="Invite workers" />
      {systemHeader ? null : <RNText style={tx('700', 17, t.colors.ink)}>Invite workers</RNText>}
    </View>
  );

  if (!taskId || round === null) {
    return (
      <Screen padded={false}>
        <View style={{ paddingHorizontal: 20, paddingTop: 8 }}>
          {header}
          <RNText style={tx('800', 20, t.colors.ink, { marginTop: 40, letterSpacing: -0.4 })}>No invites yet</RNText>
          <RNText style={tx('400', 14, t.colors.muted, { marginTop: 10, lineHeight: 21 })}>
            Open your task, tick up to 5 offers and invite them. The first to accept gets the task.
          </RNText>
          <Pressy
            onPress={() => (taskId ? go('taskManage', { taskId, tab: 'offers' }) : go('orders'))}
            style={{ marginTop: 22, backgroundColor: t.colors.btn, borderRadius: 999, paddingVertical: 15, alignItems: 'center' }}
          >
            <RNText style={tx('700', 15, t.colors.onAccent)}>{taskId ? 'See the offers' : 'Go to my tasks'}</RNText>
          </Pressy>
        </View>
      </Screen>
    );
  }

  if (round === undefined || round.mine !== 'poster') {
    return (
      <Screen padded={false}>
        <View style={{ paddingHorizontal: 20, paddingTop: 8 }}>{header}</View>
        {failed ? (
          <LoadFailed title="Couldn’t load the invites" onRetry={() => void load()} />
        ) : (
          <View style={{ paddingHorizontal: 20, paddingTop: 24, gap: 12 }}>
            <Shimmer height={90} />
            <Shimmer height={160} />
          </View>
        )}
      </Screen>
    );
  }

  const r: Poster = round;
  const winner = r.invites.find((i) => i.status === 'accepted') ?? null;
  const left = closesInText(r.expires_at);
  const open = roundIsOpen(r.status);
  const openInvites = r.invites.filter((i) => canCancelInvite(i.status));
  const card = { ...cardSurface(t, 18), padding: 16, marginTop: 14 } as const;

  const summary = (
    <View style={{ marginTop: 22 }}>
      {r.status === 'awaiting_payment' ? (
        <>
          <RNText style={tx('400', 13, t.colors.muted)}>{title ?? 'Your task'}</RNText>
          <RNText style={tx('800', 28, t.colors.ink, { letterSpacing: -0.8, marginTop: 6, lineHeight: 34, fontVariant: ['tabular-nums'] })}>
            Pay {formatINR(r.amount_minor)} to send the invites
          </RNText>
        </>
      ) : (
        <RNText accessibilityRole="header" style={tx('800', 24, t.colors.ink, { letterSpacing: -0.6, lineHeight: 30 })}>
          {roundHeadline(r.status, winner?.name)}
        </RNText>
      )}
      <RNText style={tx('400', 14, t.colors.muted, { marginTop: 10, lineHeight: 21 })}>{roundNote(r.status)}</RNText>
      {r.status === 'authorized' && left ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12 }}>
          <Icon name="clock" size={14} color={t.colors.accentDeep} />
          <RNText style={tx('700', 13, t.colors.accentDeep)}>Invites close in {left.replace(' left', '')}</RNText>
        </View>
      ) : null}
    </View>
  );

  const list = r.invites.length ? (
    <View style={card}>
      {r.invites.slice(0, inviteList.count).map((i, idx) => (
        <View
          key={i.worker_id}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingVertical: 12,
            borderTopWidth: idx ? 1 : 0,
            borderTopColor: t.colors.line,
          }}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <RNText style={tx('700', 14, t.colors.ink)} numberOfLines={1}>{i.name}</RNText>
            <RNText
              style={tx('500', 12, i.status === 'accepted' ? t.colors.accentDeep : t.colors.muted, { marginTop: 2 })}
              accessibilityLiveRegion="polite"
            >
              {inviteStatusLabel(i.status)}
            </RNText>
          </View>
          <RNText style={tx('800', 15, t.colors.ink, { fontVariant: ['tabular-nums'] })}>{formatINR(i.offer_minor)}</RNText>
          {open && canCancelInvite(i.status) ? (
            <Pressy
              onPress={() => setCancelAsk({ workerId: i.worker_id, name: i.name })}
              disabled={cancelling !== null}
              label={`Cancel the invite to ${i.name}`}
              style={{ paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: t.colors.line, opacity: cancelling === i.worker_id ? 0.5 : 1 }}
            >
              <RNText style={tx('700', 12, t.colors.ink)}>Cancel</RNText>
            </Pressy>
          ) : null}
        </View>
      ))}
      {r.invites.length > 5 ? (
        <View style={{ paddingHorizontal: 12, paddingBottom: 12 }}>
          <ShowMore
            shown={Math.min(inviteList.count, r.invites.length)}
            total={r.invites.length}
            step={5}
            onMore={inviteList.more}
            onLess={inviteList.count > 5 ? inviteList.less : undefined}
          />
        </View>
      ) : null}
    </View>
  ) : null;

  const payBlock =
    r.status === 'awaiting_payment' ? (
      <View>
        {off ? (
          // M1: payments are off (money paused): say so plainly; cancelling the invites stays below.
          <View
            accessibilityLiveRegion="polite"
            style={{ backgroundColor: t.colors.accentSoft, borderWidth: 1, borderColor: t.colors.accentBorder, borderRadius: 14, padding: 16 }}
          >
            <RNText style={tx('700', 15, t.colors.accentDeep)}>{paymentsOffCard('invites').title}</RNText>
            <RNText style={tx('400', 13, t.colors.accentDeep, { marginTop: 6, lineHeight: 19.5 })}>{paymentsOffCard('invites').body}</RNText>
          </View>
        ) : (
        <Pressy
          onPress={() => (mode === 'stale' ? checkAgain() : mode === 'ready' ? void pay() : undefined)}
          disabled={mode === 'starting' || mode === 'waiting'}
          style={{ backgroundColor: t.colors.btn, borderRadius: 999, paddingVertical: 16, alignItems: 'center', opacity: mode === 'ready' || mode === 'stale' ? 1 : 0.7 }}
        >
          <RNText style={tx('700', 16, t.colors.onAccent)}>
            {mode === 'starting'
              ? 'Starting…'
              : mode === 'waiting'
                ? 'Waiting for your payment…'
                : mode === 'stale'
                  ? 'Check my payment again'
                  : `Pay ${formatINR(r.amount_minor)}`}
          </RNText>
        </Pressy>
        )}
        {!off && mode === 'stale' ? (
          <RNText accessibilityLiveRegion="polite" style={tx('400', 12.5, t.colors.muted, { textAlign: 'center', marginTop: 10, lineHeight: 18 })}>
            Still checking your payment. Please do not pay a second time.
          </RNText>
        ) : null}
        <Pressy onPress={() => setCancelAll(true)} style={{ marginTop: 6, paddingVertical: 12, alignItems: 'center' }}>
          <RNText style={tx('600', 14, t.colors.muted)}>Cancel these invites</RNText>
        </Pressy>
      </View>
    ) : r.status === 'authorized' && openInvites.length ? (
      <Pressy
        onPress={() => setCancelAll(true)}
        disabled={cancelling !== null}
        style={{ borderRadius: 999, borderWidth: 1.5, borderColor: t.colors.line, paddingVertical: 15, alignItems: 'center' }}
      >
        <RNText style={tx('700', 15, t.colors.ink)}>Cancel all invites</RNText>
      </Pressy>
    ) : r.status === 'capture_asked' || r.status === 'captured' ? (
      <Pressy
        onPress={() =>
          go('escrow', {
            taskId,
            ...(title ? { title } : null),
            ...(winner ? { who: winner.name, priceMinor: winner.offer_minor } : null),
          })
        }
        style={{ backgroundColor: t.colors.btn, borderRadius: 999, paddingVertical: 16, alignItems: 'center' }}
      >
        <RNText style={tx('700', 16, t.colors.onAccent)}>Open the payment</RNText>
      </Pressy>
    ) : r.status === 'cancelled' || r.status === 'lapsed' || r.status === 'failed' ? (
      <Pressy
        onPress={() => go('taskManage', { taskId, tab: 'offers' })}
        style={{ backgroundColor: t.colors.btn, borderRadius: 999, paddingVertical: 16, alignItems: 'center' }}
      >
        <RNText style={tx('700', 16, t.colors.onAccent)}>Invite others</RNText>
      </Pressy>
    ) : null;

  return (
    <Screen padded={false}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 }}
        showsVerticalScrollIndicator={false}
      >
        {header}
        {summary}
        {list}
      </ScrollView>
      {payBlock ? <KeyboardSafe style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 24 }}>{payBlock}</KeyboardSafe> : null}

      <PaymentSheet
        url={checkout?.url ?? null}
        html={checkout?.html ?? null}
        visible={payOpen}
        onClose={() => {
          setPayOpen(false);
          if (taskId) {
            void moneyFundSync(taskId)
              .then((x) => PAID_STATES.includes(x.status) && paid())
              .catch(() => {});
          }
        }}
      />
      <Modal visible={testPay} transparent animationType="slide" onRequestClose={() => setTestPay(false)}>
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <View style={{ backgroundColor: t.colors.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 28 }}>
            <RNText style={tx('800', 20, t.colors.ink, { letterSpacing: -0.4 })}>Test payment (staging)</RNText>
            <RNText style={tx('400', 13, t.colors.muted, { marginTop: 6, lineHeight: 19 })}>No real money moves.</RNText>
            <Pressy
              onPress={() => void payTest()}
              style={{ marginTop: 18, backgroundColor: t.colors.btn, borderRadius: 999, paddingVertical: 15, alignItems: 'center', opacity: busy ? 0.7 : 1 }}
            >
              <RNText style={tx('700', 15, t.colors.onAccent)}>{busy ? 'Paying…' : `Pay ${formatINR(r.amount_minor)} (test)`}</RNText>
            </Pressy>
            <Pressy onPress={() => setTestPay(false)} style={{ marginTop: 8, paddingVertical: 12, alignItems: 'center' }}>
              <RNText style={tx('600', 14, t.colors.muted)}>Not now</RNText>
            </Pressy>
          </View>
        </View>
      </Modal>
      <ConfirmDialog
        visible={cancelAll}
        {...cancelInviteWords({ last: true, paid: round?.status === 'authorized' })}
        busy={cancelling === 'all'}
        onCancel={() => setCancelAll(false)}
        onConfirm={() => void doCancelAll()}
      />
      <ConfirmDialog
        visible={cancelAsk !== null}
        {...cancelInviteWords({
          name: cancelAsk?.name ?? 'this worker',
          last: (round?.invites.filter((i) => canCancelInvite(i.status)).length ?? 0) <= 1,
          paid: round?.status === 'authorized',
        })}
        onCancel={() => setCancelAsk(null)}
        onConfirm={() => {
          const c = cancelAsk;
          setCancelAsk(null);
          if (c) void cancelOne(c.workerId, c.name);
        }}
      />
    </Screen>
  );
}
