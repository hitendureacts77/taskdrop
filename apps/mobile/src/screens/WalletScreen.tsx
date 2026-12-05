import React, { useEffect, useMemo, useState } from 'react';
import { View, Text as RNText, ScrollView, RefreshControl, Pressable, Share } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Screen, formatINR, cardSurface } from '../components/ui';
import { HeroCard } from '../components/Hero';
import { FEED_MAX, useLayout } from '../lib/layout';
import { CountUp } from '../components/CountUp';
import { useTheme } from '../providers/ThemeProvider';
import { useNav, useFocusTick } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useApp } from '../providers/AppStateProvider';
import { reportError } from '../lib/errors';
import { useAuth } from '../providers/AuthProvider';
import { needAccount } from '../lib/guest';
import { PENDING_WITHDRAWAL_NOTE, isPendingWithdrawal, withdrawalRows } from '../lib/walletPending';
import { clearingLine } from '../lib/walletClearing';
import { useFees } from '../lib/useFees';
import { useMoneyMode } from '../lib/useMoneyMode';
import { MoneyScreen } from './MoneyScreen';
import { SlideIn } from '../components/SlideIn';
import { GuestNote, GuestScreen } from '../components/GuestBits';
import {
  getProfile,
  getWallet,
  getEscrowHeld,
  listPayouts,
  listMyTasks,
  listWalletActivity,
  settleClearedEarnings,
  type WalletEvent,
} from '../data/api';
import { Pressy, tx } from '../components/primitives';
import { AddFundsSheet } from '../components/AddFundsSheet';
import { AppHeader } from '../components/AppHeader';
import { TabTitle } from '../components/TabTitle';
import { ShowMore, useShowMore } from '../components/ShowMore';
import { walletHeldMinor, walletLine } from '../lib/tabLines';
import { Icon } from '../components/Icon';
import { LoadFailed, Pill, SectionTitle, TopBar, UnderlineTabs } from '../components/kit';
import { PaymentProblemLink } from '../components/HelpWithTask';
import { MoneyBars, type MoneyBar } from '../components/MoneyBars';
import { DataTable } from '../components/DataTable';
import { countMyReferrals, feesSince, platformFees } from '../data/extras';

/**
 * `insights` is the poster's spending view (chart, fees, periods), opened from
 * the profile menu. The Wallet tab itself shows a poster only what they have:
 * the balance and what is held in escrow, not a running total of spend.
 */
/** Mirrors the 'min_withdraw_minor' setting request_withdrawal enforces. */
export const MIN_WITHDRAW_MINOR = 10000;

/** "8074413313@ybl" -> "80••••3313@ybl": enough to recognise, not to read off a screen. */
function maskDigits(text: string): string {
  return text.replace(/\d{8,}/g, (d) => d.slice(0, 2) + '••••' + d.slice(-4));
}

/** In plain words, what lets a held amount go (or come back), by the task's status. */
function releaseLine(status: string | undefined): string {
  switch (status) {
    case 'LOCKED':
      return 'Waiting for the worker to start';
    case 'WORK_DONE':
      return 'Check the work, then release';
    case 'REVISION_REQUESTED':
      return 'Waiting for the worker to fix it';
    case 'DISPUTED':
      return 'Held until the problem is sorted';
    default:
      return 'Goes to the worker when you approve';
  }
}

function WalletBody({ insights = false }: { insights?: boolean } = {}) {
  const t = useTheme();
  const { desktop } = useLayout();
  const { go, back } = useNav();
  const { mode } = useMode();
  const { balance, escrow, clearing, flash, celebrate } = useApp();
  const { userId, guest } = useAuth();
  const liveFees = useFees();
  const focusTick = useFocusTick();
  // One wallet since migration 066: `balance` holds what was added, earned and
  // refunded, all withdrawable. `credits` is always 0 now and is only summed in
  // so a wallet read mid-migration never under-reports.
  type Live = {
    credits: number;
    balance: number;
    escrow: number;
    earningEscrow: number;
    pending: number;
    clearing: number;
  };
  const [live, setLive] = useState<Live | null>(null);

  const loadLive = async (): Promise<Live | null> => {
    const [w, held, owed, payouts] = await Promise.all([
      getWallet(),
      getEscrowHeld('poster'),
      getEscrowHeld('worker'),
      listPayouts(50).catch(() => []),
    ]);
    if (!w) return null;
    return {
      credits: w.credits_minor ?? 0,
      balance: w.balance_minor,
      clearing: w.clearing_minor,
      escrow: held,
      earningEscrow: owed,
      pending: payouts
        .filter((p) => p.status === 'requested' || p.status === 'processing')
        .reduce((n, p) => n + p.amount_minor, 0),
    };
  };

  // Real wallet for the signed-in user; the in-memory figures are the fallback
  // until it loads (or when signed out).
  useEffect(() => {
    if (guest) return;
    let alive = true;
    // Sweep first. Earnings that finished clearing are spendable, and reading
    // the wallet before moving them shows them as still clearing -- which on
    // this screen reads as "my money is stuck".
    settleClearedEarnings()
      .catch((e) => reportError(e, 'money'))
      .then(loadLive)
      .then((l) => {
        if (alive && l) setLive(l);
      })
      .catch((e) => {
        reportError(e, 'money');
        flash('Could not refresh your wallet');
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTick, guest]);

  // Adding money lives in its own sheet: it has to ask how much, and it has
  // to watch for the payment rather than asking whether it arrived.
  const [addingFunds, setAddingFunds] = useState(false);

  const onFunded = async (amountMinor: number) => {
    setAddingFunds(false);
    try {
      const l = await loadLive();
      if (l) setLive(l);
    } catch {
      /* the celebrate below is still true; the figure refreshes on next load */
    }
    celebrate(`${formatINR(amountMinor)} added`);
  };

  // Never substitute local state for the server's answer: this is the screen
  // that tells someone how much money they have, and a plausible wrong number
  // is worse here than an honest blank.
  const shown: Live = live ?? { credits: 0, balance, escrow, earningEscrow: 0, pending: 0, clearing };
  const loaded = live !== null;
  const worker = mode === 'worker';
  const showCharts = worker || insights;

  // Real money events for this account. Nothing here is illustrative: the
  // previous three rows showed a payout and an escrow hold that never existed.
  const [ledger, setLedger] = useState<WalletEvent[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(true);
  // The ledger could not be loaded (offline): say so instead of "nothing here yet".
  const [ledgerFailed, setLedgerFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // Task id -> status, only to say in words what releases each held amount.
  // Optional: without it the rows fall back to the plain "goes to the helper" line.
  const [taskStatus, setTaskStatus] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!userId || guest) return;
    let alive = true;
    Promise.all([listMyTasks(userId, 'request'), listMyTasks(userId, 'service')])
      .then(([a, b]) => {
        if (!alive) return;
        const m: Record<string, string> = {};
        for (const x of [...a, ...b]) m[x.id] = x.status;
        setTaskStatus(m);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, guest, focusTick]);

  const refresh = async () => {
    if (!userId) return;
    setRefreshing(true);
    try {
      await settleClearedEarnings().catch((e) => reportError(e, 'money'));
      const [l, rows] = await Promise.all([loadLive(), listWalletActivity(userId, 200)]);
      if (l) setLive(l);
      setLedger(rows);
      setLedgerFailed(false);
    } catch {
      /* keep what is on screen */
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!userId) {
      setLedgerLoading(false);
      return;
    }
    let alive = true;
    listWalletActivity(userId, 200)
      .then((rows) => {
        if (!alive) return;
        setLedger(rows);
        setLedgerFailed(false);
      })
      .catch(() => alive && setLedgerFailed(true))
      .finally(() => alive && setLedgerLoading(false));
    return () => {
      alive = false;
    };
  }, [userId, focusTick]);

  // ---- period, referral and fees -------------------------------------------
  const PERIODS = ['This month', 'Last 30 days', 'All time'] as const;
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>('This month');
  const since = useMemo(() => {
    const now = new Date();
    if (period === 'This month') return new Date(now.getFullYear(), now.getMonth(), 1);
    if (period === 'Last 30 days') return new Date(now.getTime() - 30 * 86400000);
    return null;
  }, [period]);

  const [code, setCode] = useState<string | null>(null);
  const [joined, setJoined] = useState(0);
  const [fees, setFees] = useState<{ serviceMinor: number; commissionMinor: number } | null>(null);
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void getProfile(userId).then((p) => alive && setCode(p?.referral_code ?? null)).catch(() => {});
    void countMyReferrals().then((n) => alive && setJoined(n));
    return () => {
      alive = false;
    };
  }, [userId]);
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void platformFees()
      .then((f) => feesSince(since, f.commission))
      .then((r) => alive && setFees(r))
      .catch((e) => reportError(e, 'money'));
    return () => {
      alive = false;
    };
  }, [userId, since]);

  // Each side sees its own money: a worker what they earned and withdrew, a
  // poster what they spent and added. Setting the two against each other
  // produced a "net" that read as a loss for anyone who only ever hires.
  // The transaction list is the whole wallet in both modes, as on Kardoh; only
  // the chart stays per side.
  const mine = ledger;
  const inPeriod = useMemo(
    () => mine.filter((l) => !since || new Date(l.at).getTime() >= since.getTime()),
    [mine, since],
  );

  // Bars for the chart, in rupees. Always a full range, so one entry never
  // leaves the chart empty: five weekly bars for a month, the last six months
  // (or more, back to the first entry, up to a year) for all time.
  const bars = useMemo<MoneyBar[]>(() => {
    const now = new Date();
    const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-IN', o);
    type B = MoneyBar & { from: number; to: number };
    const out: B[] = [];
    if (period === 'This month') {
      const y = now.getFullYear();
      const m = now.getMonth();
      const last = new Date(y, m + 1, 0).getDate();
      for (const [d0, d1] of [[1, 7], [8, 14], [15, 21], [22, 28], [29, last]] as const) {
        if (d0 > last) break;
        const from = new Date(y, m, d0).getTime();
        const to = new Date(y, m, d1, 23, 59, 59).getTime();
        const mon = fmt(new Date(y, m, d0), { month: 'short' });
        out.push({ label: `${d0}–${d1}`, range: `${d0} – ${d1} ${mon}`, value: 0, from, to });
      }
    } else if (period === 'Last 30 days') {
      const end = now.getTime();
      for (let i = 4; i >= 0; i--) {
        const to = end - i * 6 * 86400000;
        const from = to - 6 * 86400000 + 1;
        const fd = new Date(from);
        const td = new Date(to);
        out.push({
          label: fmt(fd, { day: 'numeric', month: 'short' }),
          range: `${fmt(fd, { day: 'numeric', month: 'short' })} – ${fmt(td, { day: 'numeric', month: 'short' })}`,
          value: 0,
          from,
          to,
        });
      }
    } else {
      const oldest = mine.length ? new Date(mine[mine.length - 1]!.at) : now;
      const span = (now.getFullYear() - oldest.getFullYear()) * 12 + now.getMonth() - oldest.getMonth() + 1;
      const months = Math.min(12, Math.max(6, span));
      for (let i = months - 1; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const from = d.getTime();
        const to = new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59).getTime();
        out.push({ label: fmt(d, { month: 'short' }), range: fmt(d, { month: 'long', year: 'numeric' }), value: 0, from, to });
      }
    }
    for (const l of mine) {
      // Earnings for a worker, spending for a poster. Money still held is not
      // spent yet -- it comes back if the job is cancelled -- so only released
      // payments count.
      if (worker ? l.kind !== 'clearing' : l.kind !== 'released') continue;
      const at = new Date(l.at).getTime();
      const hit = out.find((x) => at >= x.from && at <= x.to);
      if (hit) hit.value += l.amountMinor / 100;
    }
    return out.map(({ label, range, value }) => ({ label, range, value: Math.round(value) }));
  }, [mine, period, worker]);

  const periodTotal = inPeriod
    .filter((l) => (worker ? l.kind === 'clearing' : l.kind === 'released'))
    .reduce((n, l) => n + l.amountMinor, 0);
  const held = ledger.filter((l) => l.kind === 'escrow');
  // The "held" figure at the top is the sum of the held rows listed below it,
  // so the two can never disagree. Until the list loads, the server total.
  const heldMinor = ledgerLoading ? shown.escrow : held.reduce((n, l) => n + l.amountMinor, 0);
  const titleHeld = walletHeldMinor(worker, heldMinor, shown.earningEscrow);

  const available = shown.balance + shown.credits;
  // W3-3: earned money that is still clearing is said in words, with the day it joins Available.
  const clearNote = clearingLine({
    clearingMinor: shown.clearing,
    rows: ledger,
    days: liveFees.clearingDays,
    now: new Date(),
    money: formatINR,
  });
  // P1-16: below the minimum, say why Withdraw does nothing.
  const belowMin = available < MIN_WITHDRAW_MINOR;
  const belowMinNote = `You have ${formatINR(available)} available. You can withdraw once you have ${formatINR(MIN_WITHDRAW_MINOR)}${clearNote ? ' (money still clearing does not count yet)' : ''}.`;
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const periodEarned = ledger
    .filter((l) => l.kind === 'clearing' && new Date(l.at).getTime() >= monthStart)
    .reduce((n, l) => n + l.amountMinor, 0);

  const TX_TABS = ['All', 'Earnings', 'Spending', 'Withdrawals'];
  const [txTab, setTxTab] = useState(0);
  const TX_FIRST = 7;
  const [txAll, setTxAll] = useState(false);
  // "Where your held money is": three tasks, then Show more / Show less (task 1.31).
  const heldMore = useShowMore(3, 5);
  useEffect(() => setTxAll(false), [txTab, worker, period]);
  const txRows =
    // Withdrawals also lists requests still waiting from before the period, so one never disappears.
    txTab === 3
      ? withdrawalRows(mine, inPeriod)
      : inPeriod.filter((l) => {
          if (txTab === 0) return true;
          if (txTab === 1) return l.kind === 'clearing' || l.kind === 'incoming';
          return l.kind === 'escrow' || l.kind === 'released';
        });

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

  const card = {
    // The desktop page (below) spaces its cards with a gap, not a top margin.
    marginTop: desktop && !insights ? 0 : 16,
    ...cardSurface(t, 18),
    padding: 14,
  } as const;

  const dotFor = (k: WalletEvent['kind']) =>
    k === 'escrow' || k === 'incoming'
      ? t.colors.gold
      : k === 'clearing'
        ? t.colors.blue
        : k === 'payout'
          ? t.colors.purple
          : t.colors.accent;

  const chartColor = worker ? t.colors.purple : t.colors.accent;
  const feeMinor = fees ? (worker ? fees.commissionMinor : fees.serviceMinor) : null;

  // Desktop (W5): the balance and its cards on the left, transactions on the
  // right. A phone keeps the one column, in the same order as before.
  const twoCol = desktop && !insights;
  const summaryTop = (
    <>
          {!insights ? (
          <>
          {/* The money that matters to this side, big, with the part that is
              not spendable yet beside it. */}
          <HeroCard radius={24} padding={20}>
            {worker ? (
              <>
            {/* One wallet, the same in both modes: what was added, earned or
                refunded is all here, spendable on tasks and withdrawable. */}
            <RNText style={tx('700', 13, 'rgba(255,255,255,0.85)')}>Available</RNText>
            {loaded ? (
              <CountUp
                value={shown.balance + shown.credits}
                format={formatINR}
                style={tx('800', 44, '#FFFFFF', { letterSpacing: -1.6, marginTop: 4, fontVariant: ['tabular-nums'] })}
              />
            ) : (
              <RNText style={tx('800', 44, '#FFFFFF', { letterSpacing: -1.6, marginTop: 4 })}>—</RNText>
            )}
            <RNText style={tx('500', 12, 'rgba(255,255,255,0.85)', { marginTop: 6, lineHeight: 18 })}>
              Amount frozen in ongoing tasks {formatINR(heldMinor + shown.earningEscrow)}
              {'\n'}Withdrawals on their way to you {formatINR(shown.pending)}
            </RNText>
            {clearNote ? (
              <RNText style={tx('500', 12, 'rgba(255,255,255,0.85)', { marginTop: 6, lineHeight: 18 })}>{clearNote}</RNText>
            ) : null}
            {periodEarned > 0 ? (
              <RNText style={tx('700', 12, '#FFFFFF', { marginTop: 4 })}>
                +{formatINR(periodEarned)} earned this month
              </RNText>
            ) : null}
              </>
            ) : (
              <>
            {/* The poster's two numbers, side by side: what they can use now and
                what TaskDrop is holding until they approve the work. */}
            <View style={{ flexDirection: 'row', gap: 16 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <RNText style={tx('700', 13, 'rgba(255,255,255,0.85)')}>Yours to use</RNText>
                {loaded ? (
                  <CountUp
                    value={available}
                    format={formatINR}
                    style={tx('800', 30, '#FFFFFF', { letterSpacing: -1, marginTop: 4, fontVariant: ['tabular-nums'] })}
                  />
                ) : (
                  <RNText style={tx('800', 30, '#FFFFFF', { letterSpacing: -1, marginTop: 4 })}>—</RNText>
                )}
              </View>
              <View style={{ width: 1, backgroundColor: 'rgba(255,255,255,0.3)' }} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <RNText style={tx('700', 13, 'rgba(255,255,255,0.85)')}>
                  {ledgerLoading || held.length === 0
                    ? 'Held safely'
                    : `Held safely for ${held.length} task${held.length === 1 ? '' : 's'}`}
                </RNText>
                <RNText
                  style={tx('800', 30, '#FFFFFF', { letterSpacing: -1, marginTop: 4, fontVariant: ['tabular-nums'] })}
                >
                  {loaded ? formatINR(heldMinor) : '—'}
                </RNText>
              </View>
            </View>
            {shown.pending > 0 || shown.earningEscrow > 0 ? (
              <RNText style={tx('500', 12, 'rgba(255,255,255,0.85)', { marginTop: 10, lineHeight: 18 })}>
                {shown.earningEscrow > 0 ? `Coming to you from work you are doing ${formatINR(shown.earningEscrow)}` : ''}
                {shown.earningEscrow > 0 && shown.pending > 0 ? '\n' : ''}
                {shown.pending > 0 ? `Withdrawals on their way to you ${formatINR(shown.pending)}` : ''}
              </RNText>
            ) : null}
            {clearNote ? (
              <RNText style={tx('500', 12, 'rgba(255,255,255,0.85)', { marginTop: 8, lineHeight: 18 })}>{clearNote}</RNText>
            ) : null}
              </>
            )}
          </HeroCard>
  
          {guest ? <GuestNote /> : null}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
            <Pressy
              onPress={() => (guest ? needAccount('money') : setAddingFunds(true))}
              style={{
                flex: 1,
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
              <RNText style={tx('700', 15, t.colors.onBtn)}>+ Add money</RNText>
            </Pressy>
            <Pressy
              onPress={() =>
                guest
                  ? needAccount('money')
                  : available >= MIN_WITHDRAW_MINOR
                  ? go('withdraw')
                  : flash(belowMinNote)
              }
              style={{
                flex: 1,
                borderWidth: 1.5,
                borderColor: available >= MIN_WITHDRAW_MINOR ? t.colors.accent : t.colors.line,
                backgroundColor: t.colors.surface,
                borderRadius: 999,
                minHeight: 52,
                justifyContent: 'center',
                alignItems: 'center',
              }}
            >
              <RNText style={tx('700', 15, available >= MIN_WITHDRAW_MINOR ? t.colors.accentDeep : t.colors.muted)}>
                Withdraw
              </RNText>
            </Pressy>
          </View>
          <RNText style={tx('400', 12, t.colors.muted, { marginTop: 10, lineHeight: 17 })}>
            {guest || !loaded || !belowMin ? `Min. withdraw ${formatINR(MIN_WITHDRAW_MINOR)} · UPI` : belowMinNote}
          </RNText>
          </>
          ) : null}
    </>
  );
  const periodPills = showCharts ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: insights ? 4 : twoCol ? 0 : 20, marginHorizontal: -20 }}>
            <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 20 }}>
              {PERIODS.map((p) => (
                <Pill key={p} label={p} active={period === p} onPress={() => setPeriod(p)} />
              ))}
            </View>
          </ScrollView>
  ) : null;
  const chartCard = showCharts ? (
          <View style={card}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="trending" size={16} color={chartColor} />
              <RNText style={tx('800', 14, t.colors.ink, { flex: 1 })}>{worker ? 'Your earnings' : 'Your spending'}</RNText>
              <RNText style={tx('800', 14, chartColor)}>{formatINR(periodTotal)}</RNText>
            </View>
            <View style={{ marginTop: 12 }}>
              {periodTotal > 0 ? (
                <MoneyBars bars={bars} color={chartColor} verb={worker ? 'earned' : 'spent'} />
              ) : (
                <RNText style={tx('400', 12, t.colors.muted, { paddingVertical: 18, textAlign: 'center' })}>
                  {worker ? 'Nothing earned in this period yet.' : 'Nothing spent in this period.'}
                </RNText>
              )}
            </View>
          </View>
  ) : null;
  // Pending money is a poster's concern: it is theirs, held until they
  // approve the work.
  const heldCard = !worker && !insights && held.length > 0 ? (
            <View style={card}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name="lock" size={16} color={t.colors.gold} />
                <RNText style={tx('800', 14, t.colors.ink, { flex: 1 })}>Where your held money is</RNText>
              </View>
              {held.slice(0, heldMore.count).map((h) => (
                <View key={h.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 }}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <RNText style={tx('600', 13, t.colors.ink)} numberOfLines={1}>
                      {h.meta.split(' · ')[0]}
                    </RNText>
                    <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2, lineHeight: 17 })}>
                      {releaseLine(taskStatus[h.id.replace(/^p-/, '')])}
                    </RNText>
                  </View>
                  <RNText style={tx('700', 13, t.colors.goldInk, { fontVariant: ['tabular-nums'] })}>
                    {formatINR(h.amountMinor)}
                  </RNText>
                </View>
              ))}
              {held.length > 3 ? (
                <ShowMore
                  shown={Math.min(heldMore.count, held.length)}
                  total={held.length}
                  step={5}
                  onMore={heldMore.more}
                  onLess={heldMore.count > 3 ? heldMore.less : undefined}
                />
              ) : null}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'flex-start',
                  gap: 8,
                  marginTop: 14,
                  paddingTop: 12,
                  borderTopWidth: 1,
                  borderTopColor: t.colors.line,
                }}
              >
                <Icon name="shield" size={16} color={t.colors.accentDeep} />
                <RNText style={tx('400', 12, t.colors.muted, { flex: 1, lineHeight: 17 })}>
                  If the task is cancelled, it comes back to you. If something goes wrong, report a problem: the money stays held until it is sorted.
                </RNText>
              </View>
            </View>
  ) : null;
  const feesCard = showCharts ? (
          <View style={{ ...card, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Icon name="tag" size={16} color={t.colors.goldInk} />
            <View style={{ flex: 1 }}>
              <RNText style={tx('700', 13, t.colors.ink)}>
                {worker ? 'TaskDrop fee paid' : 'Service fee paid'} · {period.toLowerCase()}
              </RNText>
              <Pressable onPress={() => go('pricing')} accessibilityRole="button">
                <RNText style={tx('600', 12, t.colors.accentDeep, { marginTop: 2 })}>How fees work ›</RNText>
              </Pressable>
            </View>
            <RNText style={tx('800', 14, t.colors.ink)}>{feeMinor === null ? '–' : formatINR(feeMinor)}</RNText>
          </View>
  ) : null;
  const summary = (
    <>
      {summaryTop}
      {periodPills}
      {chartCard}
      {heldCard}
      {feesCard}
    </>
  );
  // The "could not load" and "nothing here" lines, and the Show more button: shared by the phone list and the desktop table.
  const txNotices = (
    <>
          {!ledgerLoading && ledgerFailed && mine.length === 0 && (
            // A desktop has no pull-down: it gets the same retry card the other lists show.
            desktop ? (
              <LoadFailed title="Couldn’t load your transactions" onRetry={() => void refresh()} />
            ) : (
              <RNText style={tx('400', 13, t.colors.muted, { marginTop: 14, lineHeight: 20 })}>
                Couldn’t load your transactions. Check your connection and pull down to try again.
              </RNText>
            )
          )}
  
          {!ledgerLoading && !(ledgerFailed && mine.length === 0) && txRows.length === 0 && (
            <RNText style={tx('400', 13, t.colors.muted, { marginTop: 14, lineHeight: 20 })}>
              {mine.length === 0
                ? worker
                  ? 'Finish a task and your earnings show up here.'
                  : 'Hire someone and what you pay shows up here.'
                : 'Nothing of this kind in this period.'}
            </RNText>
          )}
    </>
  );
  const txMore = (
    <>
          {txRows.length > TX_FIRST ? (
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
              <RNText style={tx('700', 12, t.colors.accentDeep)}>
                {txAll ? 'Show less' : `Show ${txRows.length - TX_FIRST} more`}
              </RNText>
            </Pressable>
          ) : null}
    </>
  );
  const transactions = (
    <>
          <SectionTitle title="Transactions" icon="list" style={{ marginTop: twoCol ? 4 : 32 }} />
          <View style={{ marginTop: 8, marginHorizontal: -20 }}>
            <UnderlineTabs tabs={TX_TABS} active={txTab} onPick={setTxTab} />
          </View>
  
          {txNotices}

  
          {(txAll ? txRows : txRows.slice(0, TX_FIRST)).map((l, i) => (
            <SlideIn key={l.id} delay={Math.min(i, 8) * 50}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  paddingVertical: 15,
                  borderBottomWidth: 1,
                  borderBottomColor: t.colors.line,
                }}
              >
                <View style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: dotFor(l.kind) }} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <RNText style={tx('600', 15, t.colors.ink)} numberOfLines={1}>
                    {l.title}
                  </RNText>
                  <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })} numberOfLines={1}>
                    {new Date(l.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} · {maskDigits(l.meta)}
                  </RNText>
                  {isPendingWithdrawal(l) ? (
                    <RNText style={tx('600', 12, t.colors.muted, { marginTop: 2 })}>{PENDING_WITHDRAWAL_NOTE}</RNText>
                  ) : null}
                </View>
                <RNText style={tx('700', 15, l.incoming ? t.colors.accentDeep : t.colors.ink)}>
                  {l.incoming ? '+' : ''}
                  {formatINR(l.amountMinor)}
                </RNText>
              </View>
            </SlideIn>
          ))}
  
          {txMore}
    </>
  );
  const referral = (
    <>
          {code && !insights ? (
            <View style={{ ...card, marginTop: twoCol ? 0 : 32, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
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
          ) : null}
    </>
  );

  // ---- Desktop page (docs/design/desktop-web/PLAN.md, package 11) ----------------
  // Same figures, words, formatINR calls and handlers as the phone column above;
  // only where they sit changes: three cards across the top, the activity as a
  // table, the activity filters as a list on the left. A phone never reaches this.
  const dFigure = tx('800', 30, t.colors.ink, { letterSpacing: -1, marginTop: 4, fontVariant: ['tabular-nums'] });
  const dLabel = tx('700', 13, t.colors.muted);
  const dNote = tx('500', 12, t.colors.muted, { marginTop: 8, lineHeight: 18 });
  const dBox = { flex: 1, minWidth: 0, ...cardSurface(t, 18), padding: 20 } as const;
  const dMoneyOnWay = (label: string, minor: number, first: boolean) => (
    <View key={label} style={{ marginTop: first ? 0 : 12 }}>
      <RNText style={dLabel}>{label}</RNText>
      <RNText style={tx('800', 22, t.colors.ink, { letterSpacing: -0.6, marginTop: 2, fontVariant: ['tabular-nums'] })}>
        {formatINR(minor)}
      </RNText>
    </View>
  );
  const dHeroNum = (value: number) =>
    loaded ? (
      <CountUp
        value={value}
        format={formatINR}
        style={tx('800', 40, '#FFFFFF', { letterSpacing: -1.6, marginTop: 4, fontVariant: ['tabular-nums'] })}
      />
    ) : (
      <RNText style={tx('800', 40, '#FFFFFF', { letterSpacing: -1.6, marginTop: 4 })}>—</RNText>
    );
  const dHireOnWay = shown.pending > 0 || shown.earningEscrow > 0 || !!clearNote;
  const dCards = (
    <View nativeID="walletCards" style={{ flexDirection: 'row', gap: 16, alignItems: 'stretch' }}>
      {worker ? (
        <>
          <HeroCard radius={18} padding={20} style={{ flex: 1, minWidth: 0 }}>
            <RNText style={tx('700', 13, 'rgba(255,255,255,0.85)')}>Available</RNText>
            {dHeroNum(shown.balance + shown.credits)}
            {periodEarned > 0 ? (
              <RNText style={tx('700', 12, '#FFFFFF', { marginTop: 8 })}>+{formatINR(periodEarned)} earned this month</RNText>
            ) : null}
          </HeroCard>
          <View style={dBox}>
            <RNText style={dLabel}>Amount frozen in ongoing tasks</RNText>
            <RNText style={dFigure}>{formatINR(heldMinor + shown.earningEscrow)}</RNText>
          </View>
          <View style={dBox}>
            <RNText style={dLabel}>Withdrawals on their way to you</RNText>
            <RNText style={dFigure}>{formatINR(shown.pending)}</RNText>
            {clearNote ? <RNText style={dNote}>{clearNote}</RNText> : null}
          </View>
        </>
      ) : (
        <>
          <HeroCard radius={18} padding={20} style={{ flex: 1, minWidth: 0 }}>
            <RNText style={tx('700', 13, 'rgba(255,255,255,0.85)')}>Yours to use</RNText>
            {dHeroNum(available)}
          </HeroCard>
          <View style={dBox}>
            <RNText style={dLabel}>
              {ledgerLoading || held.length === 0
                ? 'Held safely'
                : `Held safely for ${held.length} task${held.length === 1 ? '' : 's'}`}
            </RNText>
            <RNText style={dFigure}>{loaded ? formatINR(heldMinor) : '—'}</RNText>
          </View>
          {dHireOnWay ? (
            <View style={dBox}>
              {shown.earningEscrow > 0
                ? dMoneyOnWay('Coming to you from work you are doing', shown.earningEscrow, true)
                : null}
              {shown.pending > 0
                ? dMoneyOnWay('Withdrawals on their way to you', shown.pending, shown.earningEscrow <= 0)
                : null}
              {clearNote ? <RNText style={dNote}>{clearNote}</RNText> : null}
            </View>
          ) : null}
        </>
      )}
    </View>
  );
  // Add money / Withdraw: the same two buttons and handlers, at their natural width (min 160).
  const dActions = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 20 }}>
      <Pressy
        onPress={() => (guest ? needAccount('money') : setAddingFunds(true))}
        style={{
          minWidth: 160,
          paddingHorizontal: 24,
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
        <RNText style={tx('700', 15, t.colors.onBtn)}>+ Add money</RNText>
      </Pressy>
      <Pressy
        onPress={() =>
          guest ? needAccount('money') : available >= MIN_WITHDRAW_MINOR ? go('withdraw') : flash(belowMinNote)
        }
        style={{
          minWidth: 160,
          paddingHorizontal: 24,
          borderWidth: 1.5,
          borderColor: available >= MIN_WITHDRAW_MINOR ? t.colors.accent : t.colors.line,
          backgroundColor: t.colors.surface,
          borderRadius: 999,
          minHeight: 52,
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <RNText style={tx('700', 15, available >= MIN_WITHDRAW_MINOR ? t.colors.accentDeep : t.colors.muted)}>
          Withdraw
        </RNText>
      </Pressy>
      <RNText style={tx('400', 12, t.colors.muted, { flex: 1, lineHeight: 17 })}>
        {guest || !loaded || !belowMin ? `Min. withdraw ${formatINR(MIN_WITHDRAW_MINOR)} · UPI` : belowMinNote}
      </RNText>
    </View>
  );
  // The list on the left: the screen's own Transactions tabs (All, Earnings, ...), the same state as the phone's tabs.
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
            style={{
              paddingVertical: 11,
              paddingHorizontal: 14,
              borderRadius: 12,
              backgroundColor: on ? t.colors.accentSoft : 'transparent',
            }}
          >
            <RNText style={tx(on ? '700' : '600', 14, on ? t.colors.accentDeep : t.colors.muted)}>{label}</RNText>
          </Pressable>
        );
      })}
    </View>
  );
  // The same row data and formatting as a phone row, one column each. The wallet feed has no
  // status field: the status column is the part of the row's own meta line after the last " · "
  // ("completed", "in progress", ...), and a waiting withdrawal keeps its note.
  const dSplitMeta = (meta: string) => {
    const m = maskDigits(meta);
    const i = m.lastIndexOf(' · ');
    return i < 0 ? { head: m, status: '' } : { head: m.slice(0, i), status: m.slice(i + 3) };
  };
  const dTable = (
    <DataTable<WalletEvent>
      rows={txAll ? txRows : txRows.slice(0, TX_FIRST)}
      rowKey={(l) => l.id}
      wrapRow={(l, i, node) => (
        <SlideIn key={l.id} delay={Math.min(i, 8) * 50}>
          {node}
        </SlideIn>
      )}
      columns={[
        {
          key: 'date',
          title: 'Date',
          width: 84,
          render: (l) => (
            <RNText style={tx('500', 13, t.colors.muted, { fontVariant: ['tabular-nums'] })}>
              {new Date(l.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
            </RNText>
          ),
        },
        {
          key: 'what',
          title: 'What',
          flex: 2.2,
          render: (l) => {
            const { head } = dSplitMeta(l.meta);
            return (
              <View style={{ alignSelf: 'stretch' }}>
                <RNText style={tx('600', 15, t.colors.ink)} numberOfLines={1}>
                  {l.title}
                </RNText>
                {head ? (
                  <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })} numberOfLines={1}>
                    {head}
                  </RNText>
                ) : null}
              </View>
            );
          },
        },
        {
          key: 'amount',
          title: 'Amount',
          width: 130,
          align: 'right',
          render: (l) => (
            <RNText style={tx('700', 15, l.incoming ? t.colors.accentDeep : t.colors.ink, { fontVariant: ['tabular-nums'] })}>
              {l.incoming ? '+' : ''}
              {formatINR(l.amountMinor)}
            </RNText>
          ),
        },
        {
          key: 'status',
          title: 'Status',
          flex: 1.4,
          render: (l) => {
            const { status } = dSplitMeta(l.meta);
            return (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'stretch' }}>
                <View style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: dotFor(l.kind) }} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  {status ? (
                    <RNText style={tx('500', 13, t.colors.ink)} numberOfLines={2}>
                      {status}
                    </RNText>
                  ) : null}
                  {isPendingWithdrawal(l) ? (
                    <RNText style={tx('600', 12, t.colors.muted, { marginTop: status ? 2 : 0 })}>
                      {PENDING_WITHDRAWAL_NOTE}
                    </RNText>
                  ) : null}
                </View>
              </View>
            );
          },
        },
      ]}
    />
  );
  const dPeriodRow = showCharts ? (
    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 28 }}>
      {PERIODS.map((p) => (
        <Pill key={p} label={p} active={period === p} onPress={() => setPeriod(p)} />
      ))}
    </View>
  ) : null;
  // Chart, held money, fees and the invite sit two across under the table.
  const dMore = [
    chartCard,
    heldCard,
    feesCard,
    code && !insights ? referral : null,
  ].filter((x): x is React.JSX.Element => x !== null);
  const dPage = (
    <View style={{ width: '100%', maxWidth: FEED_MAX, alignSelf: 'center' }}>
      {dCards}
      {dActions}
      <View style={{ flexDirection: 'row', gap: 24, alignItems: 'flex-start', marginTop: 28 }}>
        {dTabList}
        <View style={{ flex: 1, minWidth: 0 }}>
          <SectionTitle title="Transactions" icon="list" style={{ marginBottom: 12 }} />
          {txRows.length > 0 ? dTable : null}
          {txNotices}
          {txMore}
        </View>
      </View>
      {dPeriodRow}
      {dMore.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginTop: showCharts ? 16 : 28, alignItems: 'flex-start' }}>
          {dMore.map((node, i) => (
            <View key={i} style={{ flexBasis: '48%', flexGrow: 1, minWidth: 320 }}>
              {node}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );

  // A guest has no wallet: zero balances and Add money / Withdraw read as a real empty account (B175).
  if (guest) {
    return (
      <GuestScreen
        title={insights ? 'Spending insights' : 'Wallet'}
        reason="money"
        icon="wallet"
        heading="Your money needs an account"
        body="Money you pay and earn shows up here once your account is made."
      />
    );
  }

  return (
    <Screen padded={false}>
      {insights ? <TopBar title="Spending insights" onBack={back} /> : <AppHeader />}
      {insights || desktop ? null : (
        <TabTitle
          title="Wallet"
          live={walletLine({ loaded, held: formatINR(titleHeld), heldMinor: titleHeld, available: formatINR(available) })}
          action={
            <Pressable
              onPress={() => go('pricing')}
              accessibilityRole="button"
              accessibilityLabel="How fees work"
              style={({ pressed }) => ({ borderWidth: 1.5, borderColor: t.colors.accentBorder, borderRadius: 12, paddingVertical: 8, paddingHorizontal: 14, opacity: pressed ? 0.7 : 1 })}
            >
              <RNText style={tx('800', 13.5, t.colors.accentDeep)}>How fees work</RNText>
            </Pressable>
          }
        />
      )}
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 6, paddingBottom: 16 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}
      >
        {twoCol ? (
          dPage
        ) : (
          <>
            {summary}
            {transactions}
            {referral}
          </>
        )}
        {insights ? null : <PaymentProblemLink />}
      </ScrollView>

      <AddFundsSheet
        visible={addingFunds}
        onClose={() => setAddingFunds(false)}
        onFunded={(minor: number) => void onFunded(minor)}
        flash={flash}
      />
    </Screen>
  );
}

/**
 * The Wallet tab. Under Plan B (pay per task) it is the Money record instead; under the wallet flow it is
 * exactly the wallet below. Until the server has said which, a short wait, never a guess.
 */
export function WalletScreen() {
  const { loaded, planB } = useMoneyMode();
  if (!loaded) {
    return (
      <Screen padded={false}>
        <AppHeader />
      </Screen>
    );
  }
  return planB ? <MoneyScreen /> : <WalletBody />;
}

/** The poster's spending chart, fees and periods, kept out of the Wallet tab. */
export function SpendingScreen() {
  return <WalletBody insights />;
}
