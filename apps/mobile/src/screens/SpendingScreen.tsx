import { useEffect, useMemo, useState } from 'react';
import { View, Text as RNText, ScrollView, RefreshControl, Pressable } from 'react-native';
import { Screen, formatINR, cardSurface } from '../components/ui';
import { GuestScreen } from '../components/GuestBits';
import { Icon } from '../components/Icon';
import { LoadFailed, Pill, TopBar } from '../components/kit';
import { MoneyBars, type MoneyBar } from '../components/MoneyBars';
import { tx } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useNav, useFocusTick } from '../providers/NavProvider';
import { useAuth } from '../providers/AuthProvider';
import { reportError } from '../lib/errors';
import { spentRows } from '../lib/spending';
import { getMoneyLedger, type MoneyLedgerRow } from '../data/api';
import { feesSince, platformFees } from '../data/extras';

const PERIODS = ['This month', 'Last 30 days', 'All time'] as const;
type Period = (typeof PERIODS)[number];
/** The most rows the server gives (my_money_ledger). */
const LEDGER_MAX = 300;

/**
 * The chart's bars, in rupees. Always a full range, so one payment never leaves the chart empty: five bars for a
 * month, the last six months (or more, back to the first payment, up to a year) for all time.
 */
function barsFor(rows: MoneyLedgerRow[], period: Period): MoneyBar[] {
  const now = new Date();
  const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-IN', o);
  const out: (MoneyBar & { from: number; to: number })[] = [];
  if (period === 'This month') {
    const y = now.getFullYear();
    const m = now.getMonth();
    const last = new Date(y, m + 1, 0).getDate();
    for (const [d0, d1] of [[1, 7], [8, 14], [15, 21], [22, 28], [29, last]] as const) {
      if (d0 > last) break;
      const from = new Date(y, m, d0);
      const to = new Date(y, m, d1, 23, 59, 59).getTime();
      out.push({ label: `${d0}–${d1}`, range: `${d0} – ${d1} ${fmt(from, { month: 'short' })}`, value: 0, from: from.getTime(), to });
    }
  } else if (period === 'Last 30 days') {
    for (let i = 4; i >= 0; i--) {
      const to = now.getTime() - i * 6 * 86400000;
      const from = to - 6 * 86400000 + 1;
      const day = (ms: number) => fmt(new Date(ms), { day: 'numeric', month: 'short' });
      out.push({ label: day(from), range: `${day(from)} – ${day(to)}`, value: 0, from, to });
    }
  } else {
    const oldest = rows.length ? new Date(rows[rows.length - 1]!.created_at) : now;
    const span = (now.getFullYear() - oldest.getFullYear()) * 12 + now.getMonth() - oldest.getMonth() + 1;
    for (let i = Math.min(12, Math.max(6, span)) - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const to = new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59).getTime();
      out.push({ label: fmt(d, { month: 'short' }), range: fmt(d, { month: 'long', year: 'numeric' }), value: 0, from: d.getTime(), to });
    }
  }
  for (const r of rows) {
    const at = new Date(r.created_at).getTime();
    const hit = out.find((x) => at >= x.from && at <= x.to);
    if (hit) hit.value += r.amount_minor / 100;
  }
  return out.map(({ label, range, value }) => ({ label, range, value: Math.round(value) }));
}

/** A customer's spending: what they paid for tasks less refunds, by period, with the fees in it. From Account. */
export function SpendingScreen() {
  const t = useTheme();
  const { go, back } = useNav();
  const { userId, guest } = useAuth();
  const focusTick = useFocusTick();
  const [rows, setRows] = useState<MoneyLedgerRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [period, setPeriod] = useState<Period>('This month');
  const [feeMinor, setFeeMinor] = useState<number | null>(null);

  const load = async () => {
    try {
      setRows(spentRows((await getMoneyLedger(LEDGER_MAX))?.rows ?? []));
      setFailed(false);
    } catch (e) {
      reportError(e, 'money');
      setFailed(true);
    }
  };
  useEffect(() => {
    if (!guest) void load();
  }, [focusTick, guest]);

  const since = useMemo(() => {
    const now = new Date();
    if (period === 'This month') return new Date(now.getFullYear(), now.getMonth(), 1);
    if (period === 'Last 30 days') return new Date(now.getTime() - 30 * 86400000);
    return null;
  }, [period]);
  useEffect(() => {
    if (!userId || guest) return;
    let alive = true;
    void platformFees()
      .then((f) => feesSince(since, f.commission))
      .then((r) => alive && setFeeMinor(r.serviceMinor))
      .catch((e) => reportError(e, 'money'));
    return () => {
      alive = false;
    };
  }, [userId, guest, since]);

  if (guest) {
    return (
      <GuestScreen
        title="Spending insights"
        reason="money"
        icon="wallet"
        heading="Your money needs an account"
        body="Money you pay and earn shows up here once your account is made."
      />
    );
  }

  const shown = (rows ?? []).filter((r) => !since || new Date(r.created_at).getTime() >= since.getTime());
  const total = shown.reduce((n, r) => n + r.amount_minor, 0);
  const card = { marginTop: 16, ...cardSurface(t, 18), padding: 14 } as const;

  return (
    <Screen padded={false}>
      <TopBar title="Spending insights" onBack={back} />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 6, paddingBottom: 16 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load().finally(() => setRefreshing(false));
            }}
            tintColor={t.colors.accent}
          />
        }
      >
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 4, marginHorizontal: -20 }}>
          <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 20 }}>
            {PERIODS.map((p) => (
              <Pill key={p} label={p} active={period === p} onPress={() => setPeriod(p)} />
            ))}
          </View>
        </ScrollView>
        {failed && !rows ? (
          <LoadFailed title="Couldn’t load your spending" onRetry={() => void load()} />
        ) : (
          <View style={card}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="trending" size={16} color={t.colors.accent} />
              <RNText style={tx('800', 14, t.colors.ink, { flex: 1 })}>Your spending</RNText>
              <RNText style={tx('800', 14, t.colors.accentDeep)}>{rows ? formatINR(total) : '–'}</RNText>
            </View>
            <View style={{ marginTop: 12 }}>
              {total > 0 ? (
                <MoneyBars bars={barsFor(rows ?? [], period)} color={t.colors.accent} verb="spent" />
              ) : (
                <RNText style={tx('400', 12, t.colors.muted, { paddingVertical: 18, textAlign: 'center' })}>
                  {rows ? 'Nothing spent in this period.' : 'Loading…'}
                </RNText>
              )}
            </View>
            <RNText style={tx('400', 12, t.colors.muted, { marginTop: 8, lineHeight: 17 })}>
              What you paid for tasks, less refunds. Each payment is listed in Money, under Past payments.
            </RNText>
          </View>
        )}
        <View style={{ ...card, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Icon name="tag" size={16} color={t.colors.goldInk} />
          <View style={{ flex: 1 }}>
            <RNText style={tx('700', 13, t.colors.ink)}>Service fee paid · {period.toLowerCase()}</RNText>
            <Pressable onPress={() => go('pricing')} accessibilityRole="button">
              <RNText style={tx('600', 12, t.colors.accentDeep, { marginTop: 2 })}>How fees work ›</RNText>
            </Pressable>
          </View>
          <RNText style={tx('800', 14, t.colors.ink)}>{feeMinor === null ? '–' : formatINR(feeMinor)}</RNText>
        </View>
      </ScrollView>
    </Screen>
  );
}
