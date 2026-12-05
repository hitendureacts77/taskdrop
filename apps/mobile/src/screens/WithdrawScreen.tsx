import { useCallback, useEffect, useState } from 'react';
import { BackButton, PrimaryButton, TopBar, systemHeader } from '../components/kit';
import { View, Text as RNText, Pressable, TextInput } from 'react-native';
import { Screen, formatINR, cardSurface } from '../components/ui';
import { AmountField } from '../components/AmountField';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useApp } from '../providers/AppStateProvider';
import { reportError } from '../lib/errors';
import {
  getWallet,
  requestWithdrawal,
  listPayouts,
  cancelWithdrawal,
  settleClearedEarnings,
  type Payout,
} from '../data/api';
import { PayoutList } from '../components/PayoutList';
import { PayoutDestinationSheet } from '../components/PayoutDestinationSheet';
import {
  addPayoutDestination,
  describeDestination,
  listPayoutDestinations,
  type PayoutDestination,
} from '../data/api';
import { useAuth } from '../providers/AuthProvider';
import { GuestScreen } from '../components/GuestBits';
import { Pressy, tx } from '../components/primitives';
import { MIN_WITHDRAW_MINOR } from './WalletScreen';
import { KeyboardSafe } from '../components/KeyboardSafe';
import { ActionBar, FormPage, FormSection } from '../components/FormPage';
import { useLayout } from '../lib/layout';

export function WithdrawScreen() {
  const t = useTheme();
  const { back } = useNav();
  const { balance, setMoney, celebrate, flash } = useApp();
  const { userId, guest } = useAuth();
  const { desktop } = useLayout();

  // Start from the real wallet balance, not whatever the app-wide figure holds.
  const [availableMinor, setAvailableMinor] = useState(balance);
  // Starts empty: the whole balance used to be filled in, so one tap sent all of it, and typing 50 after it made 576350 (round 7, W3-4). "All" fills it on purpose.
  const [rupees, setRupees] = useState(0);
  const [busy, setBusy] = useState(false);
  // The saved account money is sent to. Replaces an inline text field that
  // edited one UPI id in place.
  const [destination, setDestination] = useState<PayoutDestination | null>(null);
  const [pickingDestination, setPickingDestination] = useState(false);
  const upi = destination
    ? destination.kind === 'upi'
      ? destination.upi_id
      : describeDestination(destination)
    : null;
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [loadingPayouts, setLoadingPayouts] = useState(true);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  /**
   * Re-read the wallet and the queue together. They are two halves of one
   * number — showing a refreshed balance beside a stale payout list is how
   * someone ends up thinking their money vanished.
   */
  const refresh = useCallback(async () => {
    // Anything whose clearing period has elapsed is spendable, so sweep before
    // reading. This is the screen where the difference matters: without it a
    // worker is told to wait for money that cleared days ago.
    await settleClearedEarnings().catch((e) => reportError(e, 'money'));
    const [wallet, rows] = await Promise.allSettled([getWallet(), listPayouts()]);
    if (wallet.status === 'fulfilled' && wallet.value) {
      setAvailableMinor(wallet.value.balance_minor);
    }
    if (rows.status === 'fulfilled') setPayouts(rows.value);
    setLoadingPayouts(false);
  }, []);

  useEffect(() => {
    if (guest) return;
    let alive = true;
    void listPayoutDestinations()
      .then((list) => {
        if (!alive) return;
        setDestination(list.find((d) => d.is_default) ?? list[0] ?? null);
      })
      .catch((e) => {
        reportError(e, 'money');
        flash('Could not load your saved payout account');
      });
    // After the refresh, not beside it: refresh sweeps cleared earnings into
    // the balance, and pre-filling from a read that raced it offers the worker
    // less than they actually have.
    void refresh()
      .then(() => getWallet())
      .then((w) => {
        if (!alive || !w) return;
        setAvailableMinor(w.balance_minor);
        // The amount is the person's number; a refresh must not fill it in or overwrite it.
      })
      .catch((e) => {
        reportError(e, 'money');
        flash('Could not load your balance. Check your connection and try again.');
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, guest]);

  const amountMinor = rupees * 100;
  const overdrawn = amountMinor > availableMinor;
  const empty = amountMinor <= 0;
  const belowMin = !empty && amountMinor < MIN_WITHDRAW_MINOR;

  const rows: { label: string; value: string; strong: boolean }[] = [
    { label: 'Available', value: formatINR(availableMinor), strong: false },
    { label: 'You withdraw', value: formatINR(empty || overdrawn ? 0 : amountMinor), strong: false },
    { label: 'Transfer fee', value: 'Free', strong: false },
    { label: 'You receive', value: formatINR(empty || overdrawn ? 0 : amountMinor), strong: true },
  ];

  // As on Kardoh: with no saved account, type a UPI ID right here. It is saved
  // as the default destination the first time it is used.
  const [typedUpi, setTypedUpi] = useState('');
  const typedUpiValid = /^[a-zA-Z0-9._-]{2,}@[a-zA-Z]{2,}$/.test(typedUpi.trim());

  const doWithdraw = async () => {
    if (busy) return;
    if (empty) {
      flash('Enter an amount to withdraw');
      return;
    }
    if (overdrawn) {
      flash(`You only have ${formatINR(availableMinor)} available`);
      return;
    }
    if (belowMin) {
      flash(`The minimum withdrawal is ${formatINR(MIN_WITHDRAW_MINOR)}`);
      return;
    }
    if (!destination && !typedUpiValid) {
      flash(typedUpi.trim() ? 'That UPI ID doesn’t look right — e.g. name@okaxis' : 'Enter the UPI ID to send the money to');
      return;
    }
    setBusy(true);
    try {
      let dest = destination;
      if (!dest) {
        dest = await addPayoutDestination({ kind: 'upi', upiId: typedUpi.trim() });
        setDestination(dest);
      }
      await requestWithdrawal(amountMinor, dest.id, describeDestination(dest));
      const left = availableMinor - amountMinor;
      setAvailableMinor(left);
      setRupees(0);
      setMoney('balance', left);
      celebrate(`${formatINR(amountMinor)} requested`);
      // Stay put. The whole point of the queue below is that you can see the
      // request you just made — and change your mind about it.
      await refresh();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not start that withdrawal');
    } finally {
      setBusy(false);
    }
  };

  const doCancel = async (payout: Payout) => {
    if (cancellingId) return;
    setCancellingId(payout.id);
    try {
      await cancelWithdrawal(payout.id);
      const back = availableMinor + payout.amount_minor;
      setAvailableMinor(back);
      setMoney('balance', back);
      celebrate(`${formatINR(payout.amount_minor)} back in your wallet`);
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not cancel that withdrawal');
    } finally {
      setCancellingId(null);
      // Either way the server is the truth about what the queue looks like now.
      await refresh();
    }
  };

  // Money that has left the wallet but has not arrived anywhere yet. Without
  // this the two numbers do not add up and it looks like money went missing.
  const inFlightMinor = payouts
    .filter((p) => p.status === 'requested' || p.status === 'processing')
    .reduce((sum, p) => sum + p.amount_minor, 0);

  // Phone: the gaps set under each phone label. Desktop: the FormSections space themselves.
  const gap = (phone: number, desk = 0) => (desktop ? desk : phone);

  // The four summary lines: on the phone between the account and the queue, on a desktop in the card beside the form.
  const summary = rows.map((r) => (
    <View
      key={r.label}
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingVertical: 13,
        borderBottomWidth: 1,
        borderBottomColor: t.colors.line,
      }}
    >
      <RNText style={tx('400', 14, r.strong ? t.colors.ink : t.colors.muted)}>{r.label}</RNText>
      <RNText style={tx(r.strong ? '800' : '600', 14, t.colors.ink)}>{r.value}</RNText>
    </View>
  ));

  if (guest) {
    return (
      <GuestScreen
        title="Withdraw"
        reason="money"
        icon="wallet"
        heading="Withdrawing needs an account"
        body="Earn first, then withdraw to UPI or bank once your account is made."
      />
    );
  }

  return (
    <Screen padded={false}>
      {desktop ? <TopBar title="Withdraw" onBack={back} /> : null}
      <FormPage
        phoneActions="pinned"
        scrollProps={{
          hugContent: true,
          style: { flex: 1 },
          contentContainerStyle: { paddingHorizontal: 20, paddingTop: 8 },
          showsVerticalScrollIndicator: false,
        }}
        aside={
          <View
            style={{
              backgroundColor: t.colors.surface,
              borderWidth: 1,
              borderColor: t.colors.line,
              borderRadius: t.radius.lg,
              paddingHorizontal: 20,
              paddingVertical: 8,
            }}
          >
            {summary}
          </View>
        }
        actions={
          desktop ? (
            <ActionBar>
              <PrimaryButton
                label={busy ? 'Sending…' : `Withdraw ${formatINR(amountMinor)}`}
                onPress={() => void doWithdraw()}
                style={{ opacity: empty || overdrawn || belowMin ? 0.5 : 1 }}
              />
            </ActionBar>
          ) : (
            <KeyboardSafe style={{ paddingHorizontal: 20, paddingTop: 14, paddingBottom: 24 }}>
              <Pressy
                onPress={doWithdraw}
                style={{
                  backgroundColor: t.colors.btn,
                  borderRadius: 999,
                  paddingVertical: 16,
                  alignItems: 'center',
                  opacity: empty || overdrawn || belowMin ? 0.5 : 1,
                  shadowColor: t.colors.accent,
                  shadowOpacity: 0.35,
                  shadowRadius: 22,
                  shadowOffset: { width: 0, height: 8 },
                  elevation: 6,
                }}
              >
                <RNText style={tx('700', 16, t.colors.onAccent)}>
                  {busy ? 'Sending…' : `Withdraw ${formatINR(amountMinor)}`}
                </RNText>
              </Pressy>
            </KeyboardSafe>
          )
        }
      >
        {desktop ? null : (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <BackButton onBack={back} title="Withdraw" />
            {systemHeader ? null : <RNText style={tx('700', 17, t.colors.ink)}>Withdraw</RNText>}
          </View>
        )}

        <FormSection first title="Amount">
        {desktop ? null : <RNText style={tx('400', 13, t.colors.muted, { marginTop: 24 })}>Amount</RNText>}
        <AmountField
          rupees={rupees}
          onChangeRupees={(r) => setRupees(r ?? 0)}
          align="left"
          style={tx('800', 44, overdrawn ? t.colors.signalDeep : t.colors.ink, {
            letterSpacing: -1.76,
            lineHeight: 46.2,
            marginTop: gap(4),
          })}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 }}>
          <RNText style={tx('400', 12, overdrawn ? t.colors.signalDeep : t.colors.muted, { flex: 1 })}>
            {overdrawn
              ? `Only ${formatINR(availableMinor)} available.`
              : belowMin
                ? `Minimum ${formatINR(MIN_WITHDRAW_MINOR)}.`
                : `Minimum ${formatINR(MIN_WITHDRAW_MINOR)} · usually reaches your UPI within 1 working day.`}
          </RNText>
        </View>

        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
          {[50000, 100000, 250000].map((minor) => (
            <Pressable
              key={minor}
              onPress={() => setRupees(minor / 100)}
              disabled={minor > availableMinor}
              accessibilityRole="button"
              accessibilityLabel={`Withdraw ${formatINR(minor)}`}
              style={({ pressed }) => ({
                paddingHorizontal: 14,
                paddingVertical: 9,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: t.colors.line,
                backgroundColor: t.colors.surface,
                opacity: minor > availableMinor ? 0.35 : 1,
                transform: [{ scale: pressed ? 0.96 : 1 }],
              })}
            >
              <RNText style={tx('700', 12, t.colors.ink)}>{formatINR(minor)}</RNText>
            </Pressable>
          ))}
          <Pressable
            onPress={() => setRupees(Math.floor(availableMinor / 100))}
            disabled={availableMinor <= 0}
            accessibilityRole="button"
            accessibilityLabel="Withdraw the whole balance"
            style={({ pressed }) => ({
              paddingHorizontal: 14,
              paddingVertical: 9,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: t.colors.accent,
              backgroundColor: t.colors.accentSoft,
              opacity: availableMinor <= 0 ? 0.35 : 1,
              transform: [{ scale: pressed ? 0.96 : 1 }],
            })}
          >
            <RNText style={tx('700', 12, t.colors.accentDeep)}>All</RNText>
          </Pressable>
        </View>
        </FormSection>

        <FormSection title="Send to">
        {desktop ? null : <RNText style={tx('400', 11, t.colors.muted, { letterSpacing: 1.54, marginTop: 24 })}>TO</RNText>}
        {!destination ? (
          <>
            <TextInput
              value={typedUpi}
              onChangeText={(v) => setTypedUpi(v.replace(/\s/g, ''))}
              placeholder="UPI ID"
              placeholderTextColor={t.colors.muted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              accessibilityLabel="UPI ID to send the money to"
              style={tx('600', 15, t.colors.ink, {
                marginTop: gap(11),
                backgroundColor: t.colors.surface,
                borderWidth: 1,
                borderColor: typedUpi && !typedUpiValid ? t.colors.signal : typedUpiValid ? t.colors.accent : t.colors.line,
                borderRadius: 12,
                paddingHorizontal: 14,
                paddingVertical: 14,
              })}
            />
            <RNText style={tx('400', 12, t.colors.muted, { marginTop: 6 })}>
              e.g. name@okaxis, 9876543210@ybl, name@paytm ·{' '}
              <RNText onPress={() => setPickingDestination(true)} accessibilityRole="button" style={tx('600', 12, t.colors.accentDeep)}>
                or add a bank account
              </RNText>
            </RNText>
          </>
        ) : (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 13,
            marginTop: gap(11),
            ...cardSurface(t, 14),
            padding: 14,
          }}
        >
          <View
            style={{
              width: 38,
              height: 38,
              borderRadius: 10,
              backgroundColor: t.colors.accentSoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <RNText style={tx('800', destination?.kind === 'bank' ? 11 : 14, t.colors.accentDeep)}>
              {destination?.kind === 'bank' ? 'BANK' : 'UPI'}
            </RNText>
          </View>
          <View style={{ flex: 1 }}>
            <RNText style={tx('700', 15, upi ? t.colors.ink : t.colors.muted)} numberOfLines={1}>
              {upi ?? 'No bank or UPI account yet'}
            </RNText>
            <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })}>
              {destination
                ? destination.kind === 'upi'
                  ? 'UPI · within 1 working day'
                  : 'Bank transfer · 1 working day'
                : 'UPI or a bank account'}
            </RNText>
          </View>
          <Pressable
            onPress={() => setPickingDestination(true)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={upi ? 'Change where your money is sent' : 'Add a bank or UPI account'}
          >
            <RNText style={tx('600', 13, t.colors.accentDeep)}>
              {upi ? 'Change' : 'Add'}
            </RNText>
          </Pressable>
        </View>
        )}
        </FormSection>

        {desktop ? null : <View style={{ marginTop: 18 }}>{summary}</View>}

        <FormSection
          title="Your withdrawals"
          hint={inFlightMinor > 0 ? `${formatINR(inFlightMinor)} waiting to be sent` : undefined}
        >
        {desktop ? null : (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'baseline',
              justifyContent: 'space-between',
              marginTop: 26,
            }}
          >
            <RNText style={tx('400', 11, t.colors.muted, { letterSpacing: 1.54 })}>
              YOUR WITHDRAWALS
            </RNText>
            {inFlightMinor > 0 && (
              <RNText style={tx('600', 12, t.colors.muted)}>
                {formatINR(inFlightMinor)} waiting to be sent
              </RNText>
            )}
          </View>
        )}

        <PayoutList
          payouts={payouts}
          loading={loadingPayouts}
          cancellingId={cancellingId}
          onCancel={(p) => void doCancel(p)}
        />
        </FormSection>

        {desktop ? null : <View style={{ height: 20 }} />}
      </FormPage>

      <PayoutDestinationSheet
        visible={pickingDestination}
        onClose={() => setPickingDestination(false)}
        onChanged={setDestination}
      />
    </Screen>
  );
}
