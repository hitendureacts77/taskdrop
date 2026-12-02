import React, { useEffect, useMemo, useState } from 'react';
import { View, Text as RNText, ScrollView, RefreshControl, Pressable, Share, useWindowDimensions } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Screen, formatINR, cardSurface } from '../components/ui';
import { AppHeader } from '../components/AppHeader';
import { TabTitle } from '../components/TabTitle';
import { HeroCard } from '../components/Hero';
import { CountUp } from '../components/CountUp';
import { SlideIn } from '../components/SlideIn';
import { Icon } from '../components/Icon';
import { LoadFailed, SectionTitle, UnderlineTabs } from '../components/kit';
import { PaymentProblemLink } from '../components/HelpWithTask';
import { DataTable } from '../components/DataTable';
import { FEED_MAX, useLayout } from '../lib/layout';
import { fitMoneyPair, fitMoneySize } from '../lib/fitMoney';
import { walletLine } from '../lib/tabLines';
import { GetPaidSheet } from '../components/GetPaidSheet';
import { Pressy, tx } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useNav, useFocusTick } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useApp } from '../providers/AppStateProvider';
import { useAuth } from '../providers/AuthProvider';
import { reportError } from '../lib/errors';
import { getMoneyLedger, getProfile, listPayouts, type MoneyLedger, type MoneyLedgerRow, type Payout } from '../data/api';
import { countMyReferrals } from '../data/extras';
import { useMoneyMode } from '../lib/useMoneyMode';
import { useFees } from '../lib/useFees';
import { ledgerIncoming, ledgerLabel, ledgerSide, payeeCard, withdrawalLine, type WithdrawalTone } from '../lib/moneyText';
import { useDesktopHeaderPortal } from '../components/pageHeader';
import { WeekEarningsChart } from '../components/WeekEarningsChart';

/** How many ledger rows the Wallet reads (the server caps at 300). */
const LEDGER_LIMIT = 100;
/** How many withdrawals the Wallet reads (old wallet payouts, newest first). */
const PAYOUT_LIMIT = 20;

const WALLET_LINE = 'Each task is paid for on its own and held by Razorpay until the work is approved.';

/** The transaction tabs, as the old Wallet had them; Plan B has no withdrawals, so the last one is refunds. */
const TX_TABS = ['All', 'Earnings', 'Spending', 'Refunds'];
const TX_FIRST = 7;

/** A fee rate (0.1) as people read it ("10%"), the same way the Pricing page writes it. */
const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;

/** `side`: "All" lists the rows of the side the person is in now (Hire or Earn); the other tabs say which they show. */
function inTab(tab: number, kind: MoneyLedgerRow['kind'], side: 'poster' | 'worker'): boolean {
  if (tab === 1) return kind === 'released' || kind === 'fine_paid';
  if (tab === 2) return kind === 'paid';
  if (tab === 3) return kind === 'refunded';
  return ledgerSide(kind) === side;
}

/**
 * The Wallet tab under Plan B (pay per task), drawn in the old Wallet's design (owner, 28 Nov): the big
 * coloured card with the money that matters to this side, two buttons under it, the transactions with
 * their tabs, the fees card and the invite card; on a computer, three cards across and a table.
 * There is no balance, no top-up and no withdraw: each task is paid for on its own and Razorpay holds
 * it, so the card shows what was paid, held, sent and refunded (`my_money_ledger`), and the buttons
 * lead to the things that move money now (post a task, find work, bank or UPI). Palette follows the
 * mode: jade on Hire, royal blue on Earn (the theme swaps the accent and the card's gradient).
 */
export function MoneyScreen() {
  const t = useTheme();
  const { go } = useNav();
  const { mode } = useMode();
  const { flash } = useApp();
  const { userId } = useAuth();
  const fees = useFees();
  const focusTick = useFocusTick();
  const { mode: money, refresh: refreshMode } = useMoneyMode();
  const worker = mode === 'worker';
  const { desktop, scale } = useLayout();

  const [data, setData] = useState<MoneyLedger | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [getPaid, setGetPaid] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [joined, setJoined] = useState(0);
  const [txTab, setTxTab] = useState(0);
  const [txAll, setTxAll] = useState(false);
  // Withdrawals from the old wallet (B9): Plan B has no withdraw, but one asked for before the switch is still
  // paid or given back by the team, and the worker must see which. Only the signed-in person's own rows.
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const { width: screenW, fontScale } = useWindowDimensions();
  const [heroW, setHeroW] = useState(0);
  useEffect(() => setTxAll(false), [txTab, worker]);

  const load = async () => {
    try {
      const [l, p] = await Promise.all([getMoneyLedger(LEDGER_LIMIT), listPayouts(PAYOUT_LIMIT).catch(() => null)]);
      setData(l);
      if (p) setPayouts(p);
      setFailed(false);
    } catch (e) {
      reportError(e, 'money');
      setFailed(true);
    }
  };

  useEffect(() => {
    void load();
  }, [focusTick]);

  // The invite card, as the old Wallet had it.
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void getProfile(userId)
      .then((p) => alive && setCode(p?.referral_code ?? null))
      .catch(() => {});
    void countMyReferrals()
      .then((n) => alive && setJoined(n))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, focusTick]);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([load(), refreshMode()]);
    setRefreshing(false);
  };

  const loaded = data !== null;
  const rows = data?.rows ?? [];
  const payee = money?.payee ?? null;
  const card = worker ? payeeCard(payee) : null;
  const paid = data?.totals.paid_minor ?? 0;
  const sent = data?.totals.released_minor ?? 0;
  const refunded = data?.totals.refunded_minor ?? 0;
  const heldForMe = data?.on_hold_for_me_minor ?? 0;
  const myHeld = data?.my_money_held_minor ?? 0;
  const held = worker ? heldForMe : myHeld;
  const monthEarned = useMemo(() => {
    const now = new Date();
    const from = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    return rows
      .filter((r) => (r.kind === 'released' || r.kind === 'fine_paid') && new Date(r.created_at).getTime() >= from)
      .reduce((n, r) => n + r.amount_minor, 0);
  }, [rows]);
  const txRows = rows.filter((r) => inTab(txTab, r.kind, worker ? 'worker' : 'poster'));
  const shownRows = txAll ? txRows : txRows.slice(0, TX_FIRST);

  const payeeLine =
    payee?.status === 'active'
      ? `Get paid is set up${payee.hint ? `: ${payee.hint}` : ''}`
      : card
        ? card.title
        : 'Add your bank or UPI to be hired';
  // The worker's payee line is said once: on a computer the "Where your money goes" card says it, and while setup
  // is unfinished the "Get paid" card does. Only then is it left out from under the buttons.
  const underButtons = !worker ? 'Paid per task · held by Razorpay until you approve' : desktop || card ? null : payeeLine;
  const canEditPayee = !payee || payee.status === 'rejected';

  // Desktop: one title, "Wallet", with the sentence under it, in the page header (no second "Money" heading).
  const headerPortal = useDesktopHeaderPortal({ title: 'Wallet', subtitle: WALLET_LINE });

  const dotFor = (k: MoneyLedgerRow['kind']) =>
    k === 'on_hold' || k === 'hold_cancelled'
      ? t.colors.gold
      : k === 'released' || k === 'fine_paid'
        ? t.colors.blue
        : k === 'refunded'
          ? t.colors.purple
          : t.colors.accent;
  const dateOf = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  const taskOf = (r: MoneyLedgerRow) => (r.task_title && r.kind !== 'paid' ? r.task_title : '');

  const shareCode = async () => {
    if (!code) return;
    const message = `I use TaskDrop to get things done and earn. Sign up with my code ${code}.`;
    try {
      await Share.share({ message });
    } catch {
      await Clipboard.setStringAsync(message);
      flash('Invite copied');
    }
  };

  const boxCard = {
    marginTop: desktop ? 0 : 16,
    ...cardSurface(t, 18),
    padding: 14,
  } as const;
  const heroLabel = tx('700', 13, 'rgba(255,255,255,0.85)');
  const heroNote = tx('500', 12, 'rgba(255,255,255,0.85)', { marginTop: 6, lineHeight: 18 });
  const heroNum = (value: number, size: number) =>
    loaded ? (
      <CountUp
        value={value}
        // Whole rupees count up in whole rupees: passing paise made the figure wider than the one it is sized for.
        format={(n) => formatINR(value % 100 === 0 ? Math.round(n / 100) * 100 : n)}
        oneLine
        style={tx('800', size, '#FFFFFF', { letterSpacing: size > 36 ? -1.6 : -1, marginTop: 4, fontVariant: ['tabular-nums'] })}
      />
    ) : (
      <RNText style={tx('800', size, '#FFFFFF', { letterSpacing: -1, marginTop: 4 })}>—</RNText>
    );
  // The big figures are sized to fit their card on one line. The coloured card's inner width is measured once
  // drawn; before that, on a phone, it is the screen less the page's and the card's 20 px sides.
  const figureW = heroW || screenW - 80;
  const sentSize = fitMoneySize(formatINR(sent), figureW, 44, fontScale);
  const pair = fitMoneyPair(formatINR(paid), formatINR(myHeld), figureW, 30, fontScale);
  // Computer: three cards of one width; the two plain ones lose 2 px to their border.
  const deskSize = (value: number, max: number, border = 0) =>
    heroW ? fitMoneySize(formatINR(value), heroW - border, max, fontScale) : max;

  // ---- The two buttons under the card: the old Add money / Withdraw look, with today's actions ----
  const primary = worker
    ? { label: 'Find work', onPress: () => go('explore') }
    : { label: '+ Post a task', onPress: () => go('aiPost') };
  const secondary = worker
    ? {
        label: 'Bank or UPI',
        on: canEditPayee,
        onPress: () => (canEditPayee ? setGetPaid(true) : flash(payeeLine)),
      }
    : { label: 'My tasks', on: true, onPress: () => go('myTasks') };
  const buttonPrimary = (wide: boolean) => (
    <Pressy
      onPress={primary.onPress}
      style={{
        ...(wide ? { flex: 1 } : { minWidth: 160, paddingHorizontal: 24 }),
        backgroundColor: t.colors.btn,
        borderRadius: 999,
        minHeight: 52,
        justifyContent: 'center',
        alignItems: 'center',
        shadowColor: t.colors.btn,
        shadowOpacity: t.isDark ? 0 : 0.3,
        shadowRadius: 14,
        shadowOffset: { width: 0, height: 8 },
      }}
    >
      <RNText style={tx('700', 15, t.colors.onBtn)}>{primary.label}</RNText>
    </Pressy>
  );
  const buttonSecondary = (wide: boolean) => (
    <Pressy
      onPress={secondary.onPress}
      style={{
        ...(wide ? { flex: 1 } : { minWidth: 160, paddingHorizontal: 24 }),
        borderWidth: 1.5,
        borderColor: secondary.on ? t.colors.accent : t.colors.line,
        backgroundColor: t.colors.surface,
        borderRadius: 999,
        minHeight: 52,
        justifyContent: 'center',
        alignItems: 'center',
      }}
    >
      <RNText style={tx('700', 15, secondary.on ? t.colors.accentDeep : t.colors.muted)}>{secondary.label}</RNText>
    </Pressy>
  );

  // ---- Phone: the big card ----
  const hero = (
    <HeroCard radius={24} padding={20}>
      <View onLayout={(e) => setHeroW(e.nativeEvent.layout.width)}>
        {worker ? (
          <>
            <RNText style={heroLabel}>Sent to your bank or UPI</RNText>
            {heroNum(sent, sentSize)}
            <RNText style={heroNote}>Held for you in ongoing tasks {formatINR(heldForMe)}</RNText>
            {monthEarned > 0 ? (
              <RNText style={tx('700', 12, '#FFFFFF', { marginTop: 4 })}>+{formatINR(monthEarned)} earned this month</RNText>
            ) : null}
          </>
        ) : (
          <>
            {/* Side by side while both fit at a readable size; large amounts get a row each. */}
            <View style={{ flexDirection: pair.stacked ? 'column' : 'row', gap: pair.stacked ? 12 : 16 }}>
              <View style={pair.stacked ? null : { flex: 1, minWidth: 0 }}>
                <RNText style={heroLabel}>Paid for tasks</RNText>
                {heroNum(paid, pair.size)}
              </View>
              <View style={{ ...(pair.stacked ? { height: 1 } : { width: 1 }), backgroundColor: 'rgba(255,255,255,0.3)' }} />
              <View style={pair.stacked ? null : { flex: 1, minWidth: 0 }}>
                <RNText style={heroLabel}>Held safely</RNText>
                {heroNum(myHeld, pair.size)}
              </View>
            </View>
            {refunded > 0 || heldForMe > 0 ? (
              <RNText style={tx('500', 12, 'rgba(255,255,255,0.85)', { marginTop: 10, lineHeight: 18 })}>
                {refunded > 0 ? `Refunded to you ${formatINR(refunded)}` : ''}
                {refunded > 0 && heldForMe > 0 ? '\n' : ''}
                {heldForMe > 0 ? `Coming to you from work you are doing ${formatINR(heldForMe)}` : ''}
              </RNText>
            ) : null}
          </>
        )}
      </View>
    </HeroCard>
  );

  // The worker's "Get paid" card (set up, being checked, try again, paused), as before.
  const payeeBox = card ? (
    <View style={{ ...cardSurface(t), marginTop: 16, padding: 16, borderColor: t.colors.accentBorder, backgroundColor: t.colors.accentSoft }}>
      <RNText style={tx('800', 15, t.colors.accentDeep)}>{card.title}</RNText>
      <RNText style={tx('400', 13, t.colors.ink, { marginTop: 5, lineHeight: 19 })}>{card.body}</RNText>
      {card.action ? (
        <Pressy
          onPress={() => setGetPaid(true)}
          style={{ marginTop: 12, backgroundColor: t.colors.btn, borderRadius: 999, paddingVertical: 12, alignItems: 'center' }}
        >
          <RNText style={tx('700', 14, t.colors.onAccent)}>{card.action}</RNText>
        </Pressy>
      ) : null}
    </View>
  ) : null;

  const chart = worker && data ? <WeekEarningsChart rows={rows} full={rows.length >= LEDGER_LIMIT} /> : null;

  const feesCard = (
    <View style={{ ...boxCard, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Icon name="tag" size={16} color={t.colors.goldInk} />
      <View style={{ flex: 1 }}>
        <RNText style={tx('700', 13, t.colors.ink)}>{worker ? 'TaskDrop share of each task' : 'TaskDrop service fee on each task'}</RNText>
        <Pressable onPress={() => go('pricing')} accessibilityRole="button">
          <RNText style={tx('600', 12, t.colors.accentDeep, { marginTop: 2 })}>How fees work ›</RNText>
        </Pressable>
      </View>
      <RNText style={tx('800', 14, t.colors.ink)}>{pct(worker ? fees.commission : fees.posterFee)}</RNText>
    </View>
  );

  const heldNote =
    !worker && myHeld > 0 ? (
      <View style={{ ...boxCard, flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <Icon name="shield" size={16} color={t.colors.accentDeep} />
        <RNText style={tx('400', 12, t.colors.muted, { flex: 1, lineHeight: 17 })}>
          Razorpay holds what you paid until you approve the work. If the task is cancelled, it comes back to you. If
          something goes wrong, report a problem: the money stays held until it is sorted.
        </RNText>
      </View>
    ) : null;

  const referral = code ? (
    <View style={{ ...boxCard, marginTop: desktop ? 0 : 32, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Icon name="gift" size={20} color={t.colors.accentDeep} />
      <View style={{ flex: 1 }}>
        <RNText style={tx('700', 13, t.colors.ink)}>Bring a friend to TaskDrop</RNText>
        <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })}>
          Your code {code} · {joined} joined so far
        </RNText>
      </View>
      <Pressable
        onPress={() => void Clipboard.setStringAsync(code).then(() => flash('Code copied'))}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Copy referral code"
      >
        <Icon name="copy" size={19} color={t.colors.accentDeep} />
      </Pressable>
      <Pressable onPress={() => void shareCode()} hitSlop={8} accessibilityRole="button" accessibilityLabel="Share invite">
        <Icon name="share" size={19} color={t.colors.accentDeep} />
      </Pressable>
    </View>
  ) : null;

  // ---- Transactions: the old tabs and rows, read from the money record ----
  const txNotices = (
    <>
      {failed && !data ? (
        desktop ? (
          <LoadFailed title="Couldn’t load your transactions" onRetry={() => void load()} />
        ) : (
          <RNText style={tx('400', 13, t.colors.muted, { marginTop: 14, lineHeight: 20 })}>
            Couldn’t load your transactions. Check your connection and pull down to try again.
          </RNText>
        )
      ) : null}
      {data && txRows.length === 0 ? (
        <RNText style={tx('400', 13, t.colors.muted, { marginTop: 14, lineHeight: 20 })}>
          {rows.length === 0
            ? worker
              ? 'Finish a job and your earnings show up here.'
              : 'Hire someone and what you pay shows up here.'
            : 'Nothing of this kind yet.'}
        </RNText>
      ) : null}
    </>
  );
  const txMore =
    txRows.length > TX_FIRST ? (
      <Pressable
        onPress={() => setTxAll((v) => !v)}
        accessibilityRole="button"
        style={({ pressed }) => ({
          alignSelf: 'center',
          marginTop: 12,
          paddingVertical: 8,
          paddingHorizontal: 16,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: t.colors.line,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <RNText style={tx('700', 12, t.colors.accentDeep)}>{txAll ? 'Show less' : `Show ${txRows.length - TX_FIRST} more`}</RNText>
      </Pressable>
    ) : null;
  const amountText = (r: MoneyLedgerRow) => (
    <RNText style={tx('700', 15, ledgerIncoming(r.kind) ? t.colors.accentDeep : t.colors.ink, { fontVariant: ['tabular-nums'] })}>
      {ledgerIncoming(r.kind) ? '+' : ''}
      {formatINR(r.amount_minor)}
    </RNText>
  );
  // A worker's row opens their job, not the poster's page for a task they do not own.
  const openRow = (r: MoneyLedgerRow) => {
    const taskId = r.task_id;
    if (!taskId) return undefined;
    return ledgerSide(r.kind) === 'worker' ? () => go('active', { taskId }) : () => go('taskManage', { taskId });
  };

  const phoneTransactions = (
    <>
      <SectionTitle title="Transactions" icon="list" style={{ marginTop: 32 }} />
      <View style={{ marginTop: 8, marginHorizontal: -20 }}>
        <UnderlineTabs tabs={TX_TABS} active={txTab} onPick={setTxTab} />
      </View>
      {txNotices}
      {shownRows.map((r, i) => (
        <SlideIn key={`${r.created_at}-${r.kind}-${i}`} delay={Math.min(i, 8) * 50}>
          <Pressy
            onPress={openRow(r)}
            scaleTo={0.99}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              paddingVertical: 15,
              borderBottomWidth: 1,
              borderBottomColor: t.colors.line,
            }}
          >
            <View style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: dotFor(r.kind) }} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <RNText style={tx('600', 15, t.colors.ink)} numberOfLines={1}>
                {ledgerLabel(r)}
              </RNText>
              <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })} numberOfLines={1}>
                {dateOf(r.created_at)}
                {taskOf(r) ? ` · ${taskOf(r)}` : ''}
              </RNText>
            </View>
            {amountText(r)}
          </Pressy>
        </SlideIn>
      ))}
      {txMore}
    </>
  );

  // ---- Withdrawals (B9): old wallet payouts and what the team did with them. Earn side only, and only when
  // there is one, so a worker who never withdrew sees no empty section. ----
  const chipTone = (k: WithdrawalTone) =>
    k === 'paid'
      ? { ink: t.colors.accentDeep, bg: t.colors.accentSoft }
      : k === 'returned'
        ? { ink: t.colors.signalDeep, bg: t.colors.signalSoft }
        : k === 'waiting'
          ? { ink: t.colors.goldInk, bg: t.colors.goldSoft }
          : { ink: t.colors.muted, bg: t.colors.surface2 };
  const withdrawals =
    worker && payouts.length > 0 ? (
      <View nativeID="walletWithdrawals" style={{ marginTop: desktop ? 28 : 32 }}>
        <SectionTitle title="Withdrawals" icon="send" />
        <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4, lineHeight: 17 })}>
          Money you asked to take out of your old TaskDrop wallet, and what our team did with it.
        </RNText>
        <View style={desktop ? { ...cardSurface(t, 18), marginTop: 12, paddingHorizontal: 16 } : { marginTop: 4 }}>
          {payouts.map((p, i) => {
            const w = withdrawalLine(p, dateOf);
            const c = chipTone(w.tone);
            return (
              <View
                key={p.id}
                style={{
                  paddingVertical: 14,
                  borderBottomWidth: i === payouts.length - 1 ? 0 : 1,
                  borderBottomColor: t.colors.line,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <RNText style={tx('800', 15, t.colors.ink, { flex: 1, fontVariant: ['tabular-nums'] })}>
                    {formatINR(p.amount_minor)}
                  </RNText>
                  <RNText
                    style={tx('700', 11, c.ink, {
                      backgroundColor: c.bg,
                      paddingHorizontal: 9,
                      paddingVertical: 4,
                      borderRadius: 999,
                      overflow: 'hidden',
                    })}
                  >
                    {w.label}
                  </RNText>
                </View>
                <RNText style={tx('400', 12, w.tone === 'returned' ? t.colors.signalDeep : t.colors.muted, { marginTop: 4, lineHeight: 17 })}>
                  {w.detail}
                </RNText>
              </View>
            );
          })}
        </View>
      </View>
    ) : null;

  // ---- Desktop page: three cards across, the buttons, the tabs as a list beside a table ----
  const dFigure = tx('800', 30, t.colors.ink, { letterSpacing: -1, marginTop: 4, fontVariant: ['tabular-nums'] });
  const dLabel = tx('700', 13, t.colors.muted);
  const dNote = tx('500', 12, t.colors.muted, { marginTop: 8, lineHeight: 18 });
  const dBox = { flex: 1, minWidth: 0, ...cardSurface(t, 18), padding: 20 } as const;
  const dNum = (value: number) => (
    <RNText style={[dFigure, { fontSize: deskSize(value, 30, 2) }]} numberOfLines={1}>
      {loaded ? formatINR(value) : '—'}
    </RNText>
  );
  const dCards = (
    <View nativeID="walletCards" style={{ flexDirection: 'row', gap: 16, alignItems: 'stretch' }}>
      {worker ? (
        <>
          <HeroCard radius={18} padding={20} style={{ flex: 1, minWidth: 0 }}>
            <View onLayout={(e) => setHeroW(e.nativeEvent.layout.width)}>
              <RNText style={heroLabel}>Sent to your bank or UPI</RNText>
              {heroNum(sent, deskSize(sent, 40))}
              {monthEarned > 0 ? (
                <RNText style={tx('700', 12, '#FFFFFF', { marginTop: 8 })}>+{formatINR(monthEarned)} earned this month</RNText>
              ) : null}
            </View>
          </HeroCard>
          <View style={dBox}>
            <RNText style={dLabel}>Held for you in ongoing tasks</RNText>
            {dNum(heldForMe)}
          </View>
          <View style={dBox}>
            <RNText style={dLabel}>Where your money goes</RNText>
            <RNText style={tx('800', 18, t.colors.ink, { marginTop: 6 })} numberOfLines={2}>
              {payeeLine}
            </RNText>
            {canEditPayee ? (
              <Pressable onPress={() => setGetPaid(true)} accessibilityRole="button">
                <RNText style={tx('700', 12.5, t.colors.accentDeep, { marginTop: 8 })}>{card?.action ?? 'Set up'} ›</RNText>
              </Pressable>
            ) : card ? (
              <RNText style={dNote}>{card.body}</RNText>
            ) : null}
          </View>
        </>
      ) : (
        <>
          <HeroCard radius={18} padding={20} style={{ flex: 1, minWidth: 0 }}>
            <View onLayout={(e) => setHeroW(e.nativeEvent.layout.width)}>
              <RNText style={heroLabel}>Paid for tasks</RNText>
              {heroNum(paid, deskSize(paid, 40))}
            </View>
          </HeroCard>
          <View style={dBox}>
            <RNText style={dLabel}>Held safely</RNText>
            {dNum(myHeld)}
            <RNText style={dNote}>Razorpay holds it until you approve the work.</RNText>
          </View>
          <View style={dBox}>
            <RNText style={dLabel}>Refunded to you</RNText>
            {dNum(refunded)}
            {heldForMe > 0 ? (
              <RNText style={dNote}>Coming to you from work you are doing {formatINR(heldForMe)}</RNText>
            ) : null}
          </View>
        </>
      )}
    </View>
  );
  const dTabList = (
    <View
      nativeID="walletTabs"
      accessibilityRole="tablist"
      style={{
        width: 240,
        flexShrink: 0,
        gap: 2,
        padding: 8,
        backgroundColor: t.colors.surface,
        borderWidth: 1,
        borderColor: t.colors.line,
        borderRadius: t.radius.lg,
      }}
    >
      {TX_TABS.map((label, i) => {
        const on = txTab === i;
        return (
          <Pressable
            key={label}
            onPress={() => setTxTab(i)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={{ paddingVertical: 11, paddingHorizontal: 14, borderRadius: 12, backgroundColor: on ? t.colors.accentSoft : 'transparent' }}
          >
            <RNText style={tx(on ? '700' : '600', 14, on ? t.colors.accentDeep : t.colors.muted)}>{label}</RNText>
          </Pressable>
        );
      })}
    </View>
  );
  const dTable = (
    <DataTable<MoneyLedgerRow & { i: number }>
      rows={shownRows.map((r, i) => ({ ...r, i }))}
      rowKey={(r) => `${r.created_at}-${r.kind}-${r.i}`}
      wrapRow={(r, i, node) => (
        <SlideIn key={`${r.created_at}-${r.kind}-${r.i}`} delay={Math.min(i, 8) * 50}>
          <Pressy onPress={openRow(r)} scaleTo={0.995} style={{ minHeight: 52 / scale }}>
            {node}
          </Pressy>
        </SlideIn>
      )}
      columns={[
        {
          key: 'date',
          title: 'Date',
          width: 84,
          render: (r) => <RNText style={tx('500', 13, t.colors.muted, { fontVariant: ['tabular-nums'] })}>{dateOf(r.created_at)}</RNText>,
        },
        {
          key: 'what',
          title: 'What happened',
          flex: 2,
          render: (r) => (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'stretch' }}>
              <View style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: dotFor(r.kind) }} />
              <RNText style={tx('600', 15, t.colors.ink, { flex: 1 })} numberOfLines={1}>
                {ledgerLabel(r)}
              </RNText>
            </View>
          ),
        },
        {
          key: 'task',
          title: 'Task',
          flex: 1.4,
          render: (r) => (
            <RNText style={tx('500', 13, t.colors.text)} numberOfLines={1}>
              {taskOf(r) || '–'}
            </RNText>
          ),
        },
        { key: 'amount', title: 'Amount', width: 130, align: 'right', render: amountText },
      ]}
    />
  );
  const dMore = [chart, feesCard, heldNote, referral].filter((x): x is React.JSX.Element => x !== null);
  const dPage = (
    <View style={{ width: '100%', maxWidth: FEED_MAX, alignSelf: 'center' }}>
      {dCards}
      {payeeBox}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 20 }}>
        {buttonPrimary(false)}
        {buttonSecondary(false)}
        {underButtons ? <RNText style={tx('400', 12, t.colors.muted, { flex: 1, lineHeight: 17 })}>{underButtons}</RNText> : null}
      </View>
      <View style={{ flexDirection: 'row', gap: 24, alignItems: 'flex-start', marginTop: 28 }}>
        {dTabList}
        <View style={{ flex: 1, minWidth: 0 }}>
          <SectionTitle title="Transactions" icon="list" style={{ marginBottom: 12 }} />
          {txRows.length > 0 ? dTable : null}
          {txNotices}
          {txMore}
        </View>
      </View>
      {withdrawals}
      {dMore.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginTop: 28, alignItems: 'flex-start' }}>
          {dMore.map((node, i) => (
            <View key={i} style={{ flexBasis: '48%', flexGrow: 1, minWidth: 320 }}>
              {node}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );

  return (
    <Screen padded={false}>
      {desktop ? headerPortal : null}
      <AppHeader />
      {desktop ? null : (
        <TabTitle
          title="Wallet"
          live={walletLine({ loaded, held: formatINR(held), heldMinor: held })}
          action={
            <Pressy
              onPress={() => go('pricing')}
              label="How fees work"
              style={{ borderWidth: 1.5, borderColor: t.colors.accentBorder, borderRadius: 12, paddingVertical: 8, paddingHorizontal: 14 }}
            >
              <RNText style={tx('800', 13.5, t.colors.accentDeep)}>How fees work</RNText>
            </Pressy>
          }
        />
      )}
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 6, paddingBottom: 24 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.colors.accent} />}
      >
        {desktop ? (
          dPage
        ) : (
          <>
            {hero}
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              {buttonPrimary(true)}
              {buttonSecondary(true)}
            </View>
            {underButtons ? <RNText style={tx('400', 12, t.colors.muted, { marginTop: 10, lineHeight: 17 })}>{underButtons}</RNText> : null}
            {payeeBox}
            {chart}
            {heldNote}
            {feesCard}
            {phoneTransactions}
            {withdrawals}
            {referral}
          </>
        )}
        <PaymentProblemLink />
      </ScrollView>

      <GetPaidSheet visible={getPaid} onClose={() => setGetPaid(false)} onDone={() => void refreshMode()} />
    </Screen>
  );
}
