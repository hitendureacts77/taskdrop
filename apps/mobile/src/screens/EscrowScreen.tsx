import { useEffect, useRef, useState } from 'react';
import { BackButton, ConfirmDialog, systemHeader } from '../components/kit';
import { Icon } from '../components/Icon';
import { View, Text as RNText, Animated, ScrollView, Modal, Platform } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Screen, formatINR } from '../components/ui';
import { useTheme } from '../providers/ThemeProvider';
import { useNav, useFocusTick } from '../providers/NavProvider';
import { useApp } from '../providers/AppStateProvider';
import { reportError } from '../lib/errors';
import {
  getTaskDetail,
  getTaskHold,
  dropUnpaidHire,
  getWallet,
  moneyCheckout,
  moneySync,
  payTaskFromWallet,
  WalletShortError,
} from '../data/api';
import { FEES, planBSplit, posterEscrowCharge } from '@taskdrop/rules';
import { useMoneyMode } from '../lib/useMoneyMode';
import { paymentReturnUrl } from '../lib/links';
import { claimCheckoutWindow, dropCheckoutWindow, fillCheckoutWindow, spendAutoPayToken, takeHandedCheckoutWindow } from '../lib/checkoutWindow';
import { canTapPay, payButtonMode, payOutcome, payWaitExpired, type PayOutcome } from '../lib/payStep';
import { PaymentSheet } from '../components/PaymentSheet';
import { hireFineNote } from '../lib/closeTaskText';
import { isWaitingForPayee, waitingOnWorkerPayee, JUST_ADDED_PAYEE } from '../lib/moneyText';
import { useFees } from '../lib/useFees';
import { Pressy, tx } from '../components/primitives';
import { AddFundsSheet } from '../components/AddFundsSheet';
import { KeyboardSafe } from '../components/KeyboardSafe';
import { ActionBar, FormPage, FormSection } from '../components/FormPage';
import { useLayout } from '../lib/layout';

/** Shield + checkmark; the check draws in over ~0.7s. Cleans up on unmount. */
function ShieldCheck({ color }: { color: string }) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const anim = Animated.timing(progress, { toValue: 1, duration: 700, delay: 150, useNativeDriver: false });
    anim.start();
    return () => anim.stop();
  }, [progress]);
  const AnimatedPath = Animated.createAnimatedComponent(Path);
  const dashoffset = progress.interpolate({ inputRange: [0, 1], outputRange: [60, 0] });
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
      <Path d="M12 3 5 6v6c0 4.2 2.9 7.6 7 9 4.1-1.4 7-4.8 7-9V6l-7-3Z" stroke={color} strokeWidth={1.7} strokeLinejoin="round" />
      <AnimatedPath
        d="m9 12 2.2 2.2L15.5 10"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={60}
        strokeDashoffset={dashoffset as unknown as number}
      />
    </Svg>
  );
}

/**
 * Paying for a job that is locked but not yet paid for -- an auto-hire that
 * found the wallet short, or a job from before jobs were paid at the moment of
 * choosing. The money comes from the poster's TaskDrop wallet and is locked in
 * the job until it is done; a short wallet is topped up by exactly the
 * difference, and the job is paid as soon as that lands.
 */
export function EscrowScreen() {
  const t = useTheme();
  const { desktop } = useLayout();
  const { params, go, back } = useNav();
  const focusTick = useFocusTick();
  const { celebrate, flash } = useApp();
  const [busy, setBusy] = useState(false);
  const [balanceMinor, setBalanceMinor] = useState<number | null>(null);
  const liveFees = useFees();
  const cancelPct = liveFees.cancelFine ?? FEES.POST_START_CANCEL_PENALTY_PCT;
  // Plan B (pay per task): the payment company holds the money; no wallet is involved.
  const { planB, loaded: modeLoaded } = useMoneyMode();
  const [checkout, setCheckout] = useState<{ url?: string; html?: string } | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [testPay, setTestPay] = useState(false);
  const [waiting, setWaiting] = useState(false);
  // The two-minute check ended without seeing the money (review A7): say so, never go quiet.
  const [stale, setStale] = useState(false);
  const winRef = useRef<Window | null>(null);
  const finished = useRef(false);
  const [shortBy, setShortBy] = useState<number | null>(null);
  // Poster sweep: the hire ended, the money is going back, or staff are checking the amount. No Pay button then.
  const [ended, setEnded] = useState<Exclude<PayOutcome, 'open'> | null>(null);

  const taskId = typeof params.taskId === 'string' ? params.taskId : null;
  const title = typeof params.title === 'string' ? params.title : null;
  const who = typeof params.who === 'string' ? params.who : null;
  const by = typeof params.by === 'string' ? params.by : null;
  // No fallback price: arriving without a chosen offer means there is nothing to pay.
  const lockedMinor = typeof params.priceMinor === 'number' ? params.priceMinor : null;

  // What the database says this costs -- the only figure that can pay for the
  // job. The local calculation is a first paint while this loads.
  const [dueMinor, setDueMinor] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    if (!modeLoaded) return;
    if (planB && taskId) {
      void getTaskHold(taskId)
        .then((h) => {
          if (!alive) return;
          // Opened again after paying, or after the hire ended elsewhere: say so instead of a live Pay button.
          const outcome = payOutcome(h?.status);
          if (outcome !== 'open') setEnded(outcome);
          if (!h) return;
          if (h.charged_minor) setDueMinor(Number(h.charged_minor));
        })
        .catch((e) => reportError(e, 'money'));
    }
    if (taskId) {
      void getTaskDetail(taskId)
        .then((d) => {
          if (alive && d?.assignment?.escrow_minor) setDueMinor(Number(d.assignment.escrow_minor));
        })
        .catch((e) => {
          reportError(e, 'money');
          flash('Could not check the price for this task');
        });
    }
    if (!planB) {
      void getWallet()
        .then((w) => alive && setBalanceMinor(w?.balance_minor ?? 0))
        .catch((e) => {
          reportError(e, 'money');
          flash('Could not load your wallet balance');
        });
    }
    return () => {
      alive = false;
    };
  }, [taskId, planB, modeLoaded]);

  // Migration 281: the worker may be hired before they add a UPI or bank. Then only the poster's payment waits.
  const [payeeWait, setPayeeWait] = useState(false);
  useEffect(() => {
    if (!modeLoaded || !planB || !taskId) return;
    let alive = true;
    void getTaskHold(taskId)
      .then((h) => alive && h && setPayeeWait(waitingOnWorkerPayee(h)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [taskId, planB, modeLoaded, focusTick]);

  // Poster drops a hire that is only waiting for the worker's UPI and goes back to the offers.
  const [dropAsk, setDropAsk] = useState(false);
  const [dropping, setDropping] = useState(false);
  const dropHire = async () => {
    if (dropping || !taskId) return;
    setDropping(true);
    try {
      await dropUnpaidHire(taskId);
      setDropAsk(false);
      flash('Hire dropped. Pick another offer.');
      go('taskManage', { taskId });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not drop this hire';
      setDropAsk(false);
      if (msg === JUST_ADDED_PAYEE) {
        // They added their UPI while we looked: re-read the hold so the Pay button appears.
        void getTaskHold(taskId)
          .then((h) => setPayeeWait(waitingOnWorkerPayee(h)))
          .catch((er) => reportError(er, 'money'));
      }
      flash(msg);
    } finally {
      setDropping(false);
    }
  };

  const totalMinor =
    dueMinor ??
    (lockedMinor === null ? 0 : planB ? planBSplit(lockedMinor, { feePct: liveFees.posterFee }).charged : posterEscrowCharge(lockedMinor));
  const feeMinor = lockedMinor === null ? 0 : totalMinor - lockedMinor;
  const enough = balanceMinor !== null && balanceMinor >= totalMinor;

  const rows: { label: string; value: string; strong: boolean }[] = [
    { label: who ? `Chosen offer · ${who}` : 'Chosen offer', value: formatINR(lockedMinor ?? 0), strong: false },
    {
      label: planB ? `TaskDrop service fee · ${Math.round(liveFees.posterFee * 1000) / 10}%` : 'TaskDrop service fee · 3%',
      value: formatINR(feeMinor),
      strong: false,
    },
    ...(by ? [{ label: 'Complete by', value: by, strong: false }] : []),
    { label: planB ? 'Total to pay' : 'Locked in this task', value: formatINR(totalMinor), strong: true },
  ];

  const pay = async () => {
    if (busy || !taskId) return;
    setBusy(true);
    try {
      await payTaskFromWallet(taskId);
      celebrate(`${formatINR(totalMinor)} paid from your wallet`);
      go('taskManage', { taskId });
    } catch (e) {
      if (e instanceof WalletShortError) setShortBy(e.shortMinor);
      else flash(e instanceof Error ? e.message : 'Could not pay for this task');
    } finally {
      setBusy(false);
    }
  };

  /** Paid and held: the worker can start. */
  const paidAndHeld = () => {
    if (finished.current || !taskId) return;
    finished.current = true;
    setWaiting(false);
    setPayOpen(false);
    setTestPay(false);
    dropCheckoutWindow(winRef.current);
    celebrate(`Paid and held. ${who ?? 'The worker'} can start.`);
    go('taskManage', { taskId });
  };

  /** What a payment check said: paid, still open, or one of the end states (stop waiting, show why). */
  const afterCheck = (status: string | null | undefined) => {
    const outcome = payOutcome(status);
    if (outcome === 'held') return paidAndHeld();
    if (outcome === 'open') return;
    setWaiting(false);
    setStale(false);
    setPayOpen(false);
    setTestPay(false);
    dropCheckoutWindow(winRef.current);
    setEnded(outcome);
  };

  const payPlanB = async (handed?: Window | null) => {
    if (busy || !taskId) return;
    setBusy(true);
    setStale(false);
    // web: claimed inside the tap, filled below. Hire-and-pay hands over the tab its confirm tap claimed (A6).
    winRef.current = handed !== undefined ? handed : claimCheckoutWindow();
    try {
      const out = await moneyCheckout(taskId, paymentReturnUrl());
      if (out.status === 'held') return paidAndHeld();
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
      // The worker has not added where to be paid yet: a calm waiting state, not an error.
      if (e instanceof Error && isWaitingForPayee(e.message)) setPayeeWait(true);
      else flash(e instanceof Error ? e.message : 'Could not start the payment. Nothing was charged.');
      // Refused because the hire ended meanwhile (dropped or expired on another device): show that, not a live Pay.
      void getTaskHold(taskId)
        .then((h) => payOutcome(h?.status) !== 'open' && afterCheck(h?.status))
        .catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  /** Staging only: the simulated provider's "payment". No real money moves. */
  const payTest = async () => {
    if (busy || !taskId) return;
    setBusy(true);
    try {
      const r = await moneySync(taskId, true);
      if (payOutcome(r.status) !== 'open') afterCheck(r.status);
      else flash('The test payment did not go through. Please try again.');
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not complete the test payment');
    } finally {
      setBusy(false);
    }
  };

  // Watch for the money (the webhook usually lands first): ask every few seconds, for about two minutes.
  useEffect(() => {
    if (!planB || !waiting || !taskId) return;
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
      void moneySync(taskId)
        .then((r) => alive && afterCheck(r.status))
        .catch(() => {
          /* one failed check is not worth a message; the next will try again */
        });
    }, 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planB, waiting, taskId]);

  // Hire-and-pay in one confirm (review A6): arriving from the "Pay" confirm, the payment opens at once,
  // and this screen is only seen if that first try is closed. Runs once per visit.
  // A one-time token (checkoutWindow.ts): Back to this screen later shows the Pay button, it does not reopen the payment.
  const autoPay = params.autoPay;
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoPay || autoStarted.current || !modeLoaded) return;
    autoStarted.current = true;
    const handed = takeHandedCheckoutWindow();
    if (!spendAutoPayToken(autoPay)) {
      dropCheckoutWindow(handed);
      return;
    }
    if (!planB || lockedMinor === null || !taskId) {
      dropCheckoutWindow(handed);
      return;
    }
    void payPlanB(handed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPay, modeLoaded, planB]);

  const mode = payButtonMode({ busy, waiting, stale });
  /** Stop waiting and look for the money again, for another two minutes. */
  const checkAgain = () => {
    if (!taskId) return;
    setStale(false);
    setWaiting(true);
    void moneySync(taskId)
      .then((r) => afterCheck(r.status))
      .catch(() => {
        /* the timed checks keep trying */
      });
  };
  /** Open the same payment again (the server re-uses one order per hire, so this cannot charge twice). */
  const openAgain = () => {
    if (busy || !taskId) return;
    setWaiting(false);
    void payPlanB();
  };

  if (lockedMinor === null || !taskId) {
    return (
      <Screen padded={false}>
        <View style={{ paddingHorizontal: 20, paddingTop: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <BackButton onBack={back} title="Pay for this task" />
            {systemHeader ? null : <RNText style={tx('700', 17, t.colors.ink)}>Pay for this task</RNText>}
          </View>
          <RNText style={tx('800', 20, t.colors.ink, { marginTop: 40, letterSpacing: -0.4 })}>Nothing to pay for yet</RNText>
          <RNText style={tx('400', 14, t.colors.muted, { marginTop: 10, lineHeight: 21 })}>
            You pay once you choose an offer. Open the request and pick the offer you want.
          </RNText>
          <Pressy
            onPress={() => go('orders')}
            style={{ marginTop: 22, backgroundColor: t.colors.btn, borderRadius: 999, paddingVertical: 15, alignItems: 'center' }}
          >
            <RNText style={tx('700', 15, t.colors.onAccent)}>Go to my requests</RNText>
          </Pressy>
        </View>
      </Screen>
    );
  }

  const backRow = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
      <BackButton onBack={back} title="Pay for this task" />
      {systemHeader ? null : <RNText style={tx('700', 17, t.colors.ink)}>Pay for this task</RNText>}
    </View>
  );

  const amountBlock = (
    <>
      <RNText style={tx('400', 13, t.colors.muted, { marginTop: desktop ? 20 : 24 })}>
        {planB ? 'Held by Razorpay until you approve' : 'Locked in the task until it is done'}
      </RNText>
      <RNText style={tx('700', 15, t.colors.ink, { marginTop: 6 })} numberOfLines={2}>
        {title}
      </RNText>
      <RNText style={tx('800', 44, t.colors.ink, { letterSpacing: -1.76, lineHeight: 46.2, marginTop: 5 })}>
        {formatINR(totalMinor)}
      </RNText>
    </>
  );

  const rowsView = (
    <View style={{ marginTop: desktop ? 0 : 22 }}>
      {rows.map((r) => (
        <View
          key={r.label}
          style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: t.colors.line }}
        >
          <RNText style={tx('400', 14, r.strong ? t.colors.ink : t.colors.muted)}>{r.label}</RNText>
          <RNText style={tx(r.strong ? '800' : '600', 14, t.colors.ink)}>{r.value}</RNText>
        </View>
      ))}
    </View>
  );

  // Where the money comes from. Plan B: the payment company, not the wallet.
  const walletBox = planB ? (
    <View style={{ marginTop: 20, flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: t.colors.line, borderRadius: 14, padding: 15 }}>
      <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="lock" size={18} color={t.colors.accentDeep} />
      </View>
      <View style={{ flex: 1 }}>
        <RNText style={tx('700', 14, t.colors.ink)}>Pay with UPI, card or netbanking</RNText>
        <RNText style={tx('400', 13, t.colors.muted, { marginTop: 3 })}>Held by Razorpay until you approve the work.</RNText>
      </View>
    </View>
  ) : (
    <View
      style={{
        marginTop: 20,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderWidth: 1,
        borderColor: enough ? t.colors.line : t.colors.signal,
        borderRadius: 14,
        padding: 15,
      }}
    >
      <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="wallet" size={18} color={t.colors.accentDeep} />
      </View>
      <View style={{ flex: 1 }}>
        <RNText style={tx('700', 14, t.colors.ink)}>Your TaskDrop wallet</RNText>
        <RNText style={tx('400', 13, enough ? t.colors.muted : t.colors.signalDeep, { marginTop: 3 })}>
          {balanceMinor === null
            ? 'Checking your balance…'
            : enough
              ? `${formatINR(balanceMinor)} available`
              : `${formatINR(balanceMinor)} available · ${formatINR(totalMinor - balanceMinor)} short`}
        </RNText>
      </View>
    </View>
  );

  const lockNote = (
    <View
      style={{
        marginTop: desktop ? 0 : 14,
        backgroundColor: t.colors.accentSoft,
        borderWidth: 1,
        borderColor: t.colors.accentBorder,
        borderRadius: 12,
        paddingVertical: 14,
        paddingHorizontal: 16,
        flexDirection: 'row',
        gap: 12,
      }}
    >
      <ShieldCheck color={t.colors.accent} />
      <RNText style={tx('400', 13, t.colors.accentDeep, { lineHeight: 19.5, flex: 1 })}>
        {planB
          ? 'Razorpay holds the money for this task. The worker is paid only when you approve the work.'
          : 'The money stays locked in this task and cannot be withdrawn. The worker is paid only when you approve the work.'}{' '}
        {hireFineNote({ fineMinor: Math.round((lockedMinor ?? 0) * cancelPct), finePct: Math.round(cancelPct * 100), money: formatINR })}
      </RNText>
    </View>
  );

  // Plan B, worker not payable yet: no Pay button, a waiting card instead (jade: protected money).
  const waitCard = (
    <View
      accessibilityLiveRegion="polite"
      style={{ backgroundColor: t.colors.accentSoft, borderWidth: 1, borderColor: t.colors.accentBorder, borderRadius: 14, padding: 16 }}
    >
      <RNText style={tx('700', 15, t.colors.accentDeep)}>Waiting for {who ?? 'the worker'} to add their UPI</RNText>
      <RNText style={tx('400', 13, t.colors.accentDeep, { marginTop: 6, lineHeight: 19.5 })}>
        We've told them. You'll get a notice the moment you can pay. Nothing is charged until then. If they don't add it within 24 hours, the hire ends and your task takes offers again. Or pick someone else now.
      </RNText>
      <Pressy
        onPress={() => setDropAsk(true)}
        disabled={dropping}
        scaleTo={0.97}
        style={{ marginTop: 12, borderRadius: 999, borderWidth: 1, borderColor: t.colors.accentBorder, paddingVertical: 12, alignItems: 'center', opacity: dropping ? 0.6 : 1 }}
      >
        <RNText style={tx('700', 14, t.colors.accentDeep)}>Pick someone else</RNText>
      </Pressy>
    </View>
  );
  const showWait = planB && payeeWait;

  // Poster sweep: the hire ended, it is already paid, the money is going back, or staff are checking the amount.
  const endedText: Record<Exclude<PayOutcome, 'open'>, { title: string; body: string; cta: string }> = {
    held: { title: 'This task is paid', body: 'The money is held until you approve the work.', cta: 'Open the task' },
    ended: {
      title: 'This hire has ended',
      body: 'It was not paid in time, or it was dropped. Nothing was charged. Your task is taking offers again.',
      cta: 'See the offers',
    },
    refunding: {
      title: 'Your money is coming back',
      body: 'This hire ended before your payment went through, so it is going back to the card or UPI you paid with.',
      cta: 'Open the task',
    },
    checking: {
      title: 'We are checking your payment',
      body: 'The amount we received does not match this task. Our team is checking it. Please do not pay again.',
      cta: 'Open the task',
    },
  };
  const endedCard = ended ? (
    <View
      accessibilityLiveRegion="polite"
      style={{ backgroundColor: t.colors.accentSoft, borderWidth: 1, borderColor: t.colors.accentBorder, borderRadius: 14, padding: 16 }}
    >
      <RNText style={tx('700', 15, t.colors.accentDeep)}>{endedText[ended].title}</RNText>
      <RNText style={tx('400', 13, t.colors.accentDeep, { marginTop: 6, lineHeight: 19.5 })}>{endedText[ended].body}</RNText>
      <Pressy
        onPress={() => taskId && go('taskManage', { taskId })}
        scaleTo={0.97}
        style={{ marginTop: 12, borderRadius: 999, borderWidth: 1, borderColor: t.colors.accentBorder, paddingVertical: 12, alignItems: 'center' }}
      >
        <RNText style={tx('700', 14, t.colors.accentDeep)}>{endedText[ended].cta}</RNText>
      </Pressy>
    </View>
  ) : null;

  const payButton = endedCard ?? (showWait ? waitCard : (
    <Pressy
      onPress={() =>
        planB
          ? mode === 'stale'
            ? checkAgain()
            : canTapPay(mode)
              ? void payPlanB()
              : undefined
          : enough || balanceMinor === null
            ? void pay()
            : setShortBy(totalMinor - (balanceMinor ?? 0))
      }
      // A7: while the payment page is open, Pay is not tappable (one try at a time).
      disabled={planB && (mode === 'starting' || mode === 'waiting')}
      scaleTo={0.96}
      style={{
        backgroundColor: t.colors.btn,
        borderRadius: 999,
        paddingVertical: 16,
        // Desktop: the button is its natural width in the action bar, not full width.
        ...(desktop ? { paddingHorizontal: 28, minWidth: 160 } : null),
        alignItems: 'center',
        opacity: busy || (planB && waiting) ? 0.7 : 1,
      }}
    >
      <RNText style={tx('700', 16, t.colors.onAccent)}>
        {planB
          ? mode === 'starting'
            ? 'Starting…'
            : mode === 'waiting'
              ? 'Waiting for your payment…'
              : mode === 'stale'
                ? 'Check my payment again'
                : `Pay ${formatINR(totalMinor)}`
          : busy
          ? 'Paying…'
          : enough || balanceMinor === null
            ? `Pay ${formatINR(totalMinor)} from wallet`
            : `Add ${formatINR(totalMinor - balanceMinor)} and pay`}
      </RNText>
    </Pressy>
  ));
  const phoneNumbersNote = 'Phone numbers are shared once the work starts.';

  // A7: while waiting, a way back into the same payment; after two minutes, say what is happening.
  const linkStyle = { paddingVertical: 8, paddingHorizontal: 6, alignItems: 'center' as const };
  const payStatus =
    planB && !payeeWait && !ended && (mode === 'waiting' || mode === 'stale') ? (
      <View style={{ marginTop: 10 }}>
        {mode === 'stale' ? (
          <View
            accessibilityLiveRegion="polite"
            style={{ borderWidth: 1, borderColor: t.colors.line, backgroundColor: t.colors.surface, borderRadius: 12, padding: 14, marginBottom: 6 }}
          >
            <RNText style={tx('700', 14, t.colors.ink)}>Still checking your payment</RNText>
            <RNText style={tx('400', 13, t.colors.muted, { marginTop: 4, lineHeight: 19 })}>
              If money left your account, it will show on the task page. Please do not pay a second time.
            </RNText>
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 14 }}>
          <Pressy onPress={openAgain} style={linkStyle}>
            <RNText style={tx('600', 13, t.colors.accentDeep)}>Open payment again</RNText>
          </Pressy>
          {mode === 'stale' ? (
            <Pressy onPress={() => go('taskManage', { taskId })} style={linkStyle}>
              <RNText style={tx('600', 13, t.colors.accentDeep)}>Open the task page</RNText>
            </Pressy>
          ) : null}
        </View>
      </View>
    ) : null;

  const addFunds = planB ? (
    <>
      <PaymentSheet
        url={checkout?.url ?? null}
        html={checkout?.html ?? null}
        visible={payOpen}
        onClose={() => {
          setPayOpen(false);
          if (taskId) {
            // Back from the payment page: look once now instead of waiting for the next check.
            // Closed without paying: Pay is tappable again at once (the same order is reused, so it cannot
            // charge twice) instead of staying on "Waiting…" for two minutes.
            void moneySync(taskId)
              .then((r) => {
                if (payOutcome(r.status) === 'open') setWaiting(false);
                else afterCheck(r.status);
              })
              .catch(() => setWaiting(false));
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
              <RNText style={tx('700', 15, t.colors.onAccent)}>{busy ? 'Paying…' : `Pay ${formatINR(totalMinor)} (test)`}</RNText>
            </Pressy>
            <Pressy onPress={() => setTestPay(false)} style={{ marginTop: 8, paddingVertical: 12, alignItems: 'center' }}>
              <RNText style={tx('600', 14, t.colors.muted)}>Not now</RNText>
            </Pressy>
          </View>
        </View>
      </Modal>
      <ConfirmDialog
        visible={dropAsk}
        icon="close"
        title="Pick someone else?"
        message={`${who ?? 'The worker'} will be told you went with another offer. Your task goes back to taking offers, and their offer stays in the list in case they add their UPI later.`}
        confirmLabel="Pick someone else"
        cancelLabel="Keep waiting"
        busy={dropping}
        onCancel={() => setDropAsk(false)}
        onConfirm={() => void dropHire()}
      />
    </>
  ) : (
    <AddFundsSheet
      visible={shortBy !== null}
      initialMinor={shortBy ?? undefined}
      reason={
        shortBy !== null
          ? `Your wallet is ${formatINR(shortBy)} short for this task. Add at least that much, and the task is paid as soon as the money arrives.`
          : undefined
      }
      onClose={() => setShortBy(null)}
      flash={flash}
      onFunded={(added) => {
        setShortBy(null);
        setBalanceMinor((b) => (b ?? 0) + added);
        void pay();
      }}
    />
  );

  if (desktop) {
    // Desktop: the amount, the rows and the wallet on the card; the lock note in the side column; the pay button in the action bar.
    return (
      <Screen padded={false}>
        <FormPage
          aside={lockNote}
          actions={<ActionBar hint={phoneNumbersNote}>{payButton}</ActionBar>}
        >
          <FormSection first>
            {backRow}
            {amountBlock}
          </FormSection>
          <FormSection>
            {rowsView}
            {walletBox}
            {payStatus}
          </FormSection>
        </FormPage>
        {addFunds}
      </Screen>
    );
  }

  return (
    <Screen padded={false}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 }}
        showsVerticalScrollIndicator={false}
      >
        {backRow}
        {amountBlock}
        {rowsView}
        {walletBox}
        {lockNote}
      </ScrollView>

      <KeyboardSafe style={{ paddingHorizontal: 20, paddingTop: 14, paddingBottom: 24 }}>
        {payButton}
        {payStatus}
        <RNText style={tx('400', 12, t.colors.muted, { textAlign: 'center', marginTop: 10 })}>{phoneNumbersNote}</RNText>
      </KeyboardSafe>

      {addFunds}
    </Screen>
  );
}
