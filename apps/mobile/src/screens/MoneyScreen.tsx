import React, { useEffect, useMemo, useState } from 'react';
import { View, Text as RNText, ScrollView, RefreshControl, Pressable, Modal, useWindowDimensions } from 'react-native';
import { Screen, formatINR, cardSurface } from '../components/ui';
import { AppHeader } from '../components/AppHeader';
import { TabTitle } from '../components/TabTitle';
import { WalletHero } from '../components/WalletHero';
import { CountUp } from '../components/CountUp';
import { SlideIn } from '../components/SlideIn';
import { Icon } from '../components/Icon';
import { ConfirmDialog, LoadFailed, SectionTitle, UnderlineTabs } from '../components/kit';
import { PaymentProblemLink } from '../components/HelpWithTask';
import { DataTable } from '../components/DataTable';
import { FEED_MAX, useLayout } from '../lib/layout';
import { fitMoneyPair, fitMoneySize } from '../lib/fitMoney';
import { walletLine } from '../lib/tabLines';
import { GetPaidSheet } from '../components/GetPaidSheet';
import { Pressy, tx } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { onHero } from '../theme';
import { useNav, useFocusTick } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useApp } from '../providers/AppStateProvider';
import { reportError } from '../lib/errors';
import { getMoneyLedger, listPayouts, type MoneyHeldTask, type MoneyLedger, type MoneyLedgerRow, type Payout } from '../data/api';
import { useMoneyMode } from '../lib/useMoneyMode';
import { useFees } from '../lib/useFees';
import { onWayLine, posterHeldLine, walletNow, workerHeldLine } from '../lib/walletNow';
import { CHANGE_PAYEE_LINE, ledgerIncoming, ledgerLabel, ledgerSide, payeeCard, withdrawalLine, type WithdrawalTone } from '../lib/moneyText';
import { ShowMore, useShowMore } from '../components/ShowMore';
import { useDesktopHeaderPortal } from '../components/pageHeader';
import { WeekEarningsChart } from '../components/WeekEarningsChart';

/** How many ledger rows the Wallet reads (the server caps at 300). */
const LEDGER_LIMIT = 100;
/** How many withdrawals the Wallet reads (old wallet payouts, newest first). */
const PAYOUT_LIMIT = 20;

const WALLET_LINE = 'Each task is paid for on its own and held by TaskDrop until the work is approved.';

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
 * There is no balance, no top-up and no withdraw: each task is paid for on its own and TaskDrop holds
 * it, so the card shows what was paid, held, sent and refunded (`my_money_ledger`), and the buttons
 * lead to the things that move money now (post a task, find work, bank or UPI). Palette follows the
 * mode: jade on Hire, royal blue on Earn (the theme swaps the accent and the card's gradient).
 */
export function MoneyScreen() {
  const t = useTheme();
  const { go } = useNav();
  const { mode } = useMode();
  const { flash } = useApp();
  const fees = useFees();
  const focusTick = useFocusTick();
  const { mode: money, refresh: refreshMode } = useMoneyMode();
  const worker = mode === 'worker';
  const { desktop, scale } = useLayout();

  const [data, setData] = useState<MoneyLedger | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [getPaid, setGetPaid] = useState(false);
  const [changePayee, setChangePayee] = useState(false);
  const [oldOpen, setOldOpen] = useState(false);
  const [txTab, setTxTab] = useState(0);
  const [txAll, setTxAll] = useState(false);
  // Phone "Held now": three tasks, then Show more (5 at a time) / Show less (task 1.31).
  const heldList = useShowMore(3, 5);
  // Hire (owner, 1 Dec, row H): the Wallet shows what is held now; past payments stay one tap away, folded.
  const [pastOpen, setPastOpen] = useState(false);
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

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([load(), refreshMode()]);
    setRefreshing(false);
  };

  const loaded = data !== null;
  const rows = data?.rows ?? [];
  const payee = money?.payee ?? null;
  const card = worker ? payeeCard(payee) : null;
  // What the card shows (owner, 1 Dec, rows H and I): only money held now, and the worker's money on its way to
  // the bank. Lifetime paid / sent / refunded totals stay in the transactions and "My earnings and jobs".
  const now = walletNow(data);
  const heldForMe = now.workerHeld;
  const myHeld = now.posterHeld;
  const onWay = now.onWay;
  const heldTasks = now.heldTasks ?? [];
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
  const underButtons = !worker ? 'Paid per task · held by TaskDrop until you approve' : desktop || card ? null : payeeLine;
  const canEditPayee = !payee || payee.status === 'rejected' || payee.status === 'active';
  // Details that work already: say what a change means before the form.
  const editPayee = () => (payee?.status === 'active' ? setChangePayee(true) : setGetPaid(true));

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

  const boxCard = {
    marginTop: desktop ? 0 : 12,
    ...cardSurface(t, 18),
    padding: 14,
  } as const;
  const heroLabel = tx('700', 13, onHero.textSoft);
  const heroNote = tx('500', 12, onHero.textSoft, { marginTop: 6, lineHeight: 18 });
  // Each figure starts counting once the card has risen in; a second figure follows a beat later.
  const heroNum = (value: number, size: number, after = 0) =>
    loaded ? (
      <CountUp
        value={value}
        delay={160 + after}
        duration={1300}
        ease="quint"
        // Whole rupees count up in whole rupees: passing paise made the figure wider than the one it is sized for.
        format={(n) => formatINR(value % 100 === 0 ? Math.round(n / 100) * 100 : n)}
        oneLine
        style={tx('800', size, onHero.text, { letterSpacing: size > 36 ? -1.6 : -1, marginTop: 4, fontVariant: ['tabular-nums'] })}
      />
    ) : (
      <RNText style={tx('800', size, onHero.text, { letterSpacing: -1, marginTop: 4 })}>—</RNText>
    );
  // The big figures are sized to fit their card on one line. The coloured card's inner width is measured once
  // drawn; before that, on a phone, it is the screen less the page's and the card's 20 px sides.
  const figureW = heroW || screenW - 80;
  const heldSize = fitMoneySize(formatINR(myHeld), figureW, 44, fontScale);
  const pair = fitMoneyPair(formatINR(heldForMe), formatINR(onWay), figureW, 30, fontScale);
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
        onPress: () => (canEditPayee ? editPayee() : flash(payeeLine)),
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
  const cardTap = worker
    ? { onPress: () => go('analytics'), label: 'Opens My earnings and tasks' }
    : { onPress: () => go('myTasks'), label: 'Opens My tasks' };
  const hero = (
    <WalletHero radius={24} padding={20} onPress={cardTap.onPress} label={cardTap.label}>
      <View onLayout={(e) => setHeroW(e.nativeEvent.layout.width)}>
        {worker ? (
          <>
            {/* Side by side while both fit at a readable size; large amounts get a row each. */}
            <View style={{ flexDirection: pair.stacked ? 'column' : 'row', gap: pair.stacked ? 12 : 16 }}>
              <View style={pair.stacked ? null : { flex: 1, minWidth: 0 }}>
                <RNText style={[heroLabel, pair.stacked ? null : { minHeight: 34 }]}>Held for you by TaskDrop</RNText>
                {heroNum(heldForMe, pair.size)}
                <RNText style={heroNote}>{workerHeldLine(now)}</RNText>
              </View>
              <View style={{ ...(pair.stacked ? { height: 1 } : { width: 1 }), backgroundColor: onHero.line }} />
              <View style={pair.stacked ? null : { flex: 1, minWidth: 0 }}>
                <RNText style={[heroLabel, pair.stacked ? null : { minHeight: 34 }]}>On its way to your bank</RNText>
                {heroNum(onWay, pair.size, 140)}
                <RNText style={heroNote}>{onWayLine(now)}</RNText>
              </View>
            </View>
            {monthEarned > 0 ? (
              <RNText style={tx('700', 12, onHero.text, { marginTop: 10 })}>+{formatINR(monthEarned)} earned this month</RNText>
            ) : null}
          </>
        ) : (
          <>
            <RNText style={heroLabel}>Held safely by TaskDrop</RNText>
            {heroNum(myHeld, heldSize)}
            <RNText style={heroNote}>{loaded ? posterHeldLine(now) : ' '}</RNText>
          </>
        )}
      </View>
    </WalletHero>
  );

  // The worker's "Get paid" card (set up, being checked, try again, paused), as before.
  const payeeBox = card ? (
    <View style={{ ...cardSurface(t), marginTop: 12, padding: 14, borderColor: t.colors.accentBorder, backgroundColor: t.colors.accentSoft }}>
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

  // One small line (the phone header already has the "How fees work" button; the computer page has no such button).
  const feesCard = (
    <View style={{ marginTop: desktop ? 0 : 14, flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
      <Icon name="tag" size={14} color={t.colors.goldInk} />
      <RNText style={tx('500', 12.5, t.colors.muted)}>
        {worker ? 'TaskDrop fee on each task' : 'Service fee on each task'}: {pct(worker ? fees.commission : fees.posterFee)}
      </RNText>
      {desktop ? (
        <Pressable onPress={() => go('pricing')} accessibilityRole="button">
          <RNText style={tx('600', 12.5, t.colors.accentDeep)}>How fees work ›</RNText>
        </Pressable>
      ) : null}
    </View>
  );

  const heldNote =
    !worker && myHeld > 0 ? (
      <View style={{ ...boxCard, flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <Icon name="shield" size={16} color={t.colors.accentDeep} />
        <RNText style={tx('400', 12, t.colors.muted, { flex: 1, lineHeight: 17 })}>
          TaskDrop holds what you paid until you approve the work. If the task is cancelled, it comes back to you. If
          something goes wrong, report a problem: the money stays held until it is sorted.
        </RNText>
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
              ? 'Finish a task and your earnings show up here.'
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

  // ---- Hire: what is held now (owner, 1 Dec, row H), then past payments folded under one link ----
  const heldDate = (iso: string | null) => (iso ? `Paid ${dateOf(iso)}` : 'Paid');
  const heldMore = (now.posterHeldCount ?? 0) - heldTasks.length;
  const heldEmpty =
    loaded && heldTasks.length === 0 && myHeld <= 0 ? (
      <RNText style={tx('400', 13, t.colors.muted, { marginTop: 10, lineHeight: 20 })}>
        Nothing is held right now. When you hire someone and pay, TaskDrop keeps the money until you approve the work.
      </RNText>
    ) : null;
  const heldMoreLine =
    heldMore > 0 ? (
      <RNText style={tx('500', 12, t.colors.muted, { marginTop: 10 })}>And {heldMore} more in My tasks.</RNText>
    ) : null;
  const heldIntro = (
    <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4, lineHeight: 17 })}>
      TaskDrop keeps this money for your tasks until you approve the work.
    </RNText>
  );
  const phoneHeld =
    now.heldTasks === null ? null : (
      <View nativeID="walletHeldNow">
        <SectionTitle title="Held now" icon="shield" style={{ marginTop: 32 }} />
        {heldEmpty}
        {heldTasks.slice(0, heldList.count).map((h, i) => (
          <SlideIn key={h.task_id} delay={Math.min(i, 8) * 50}>
            <Pressy
              onPress={() => go('taskManage', { taskId: h.task_id })}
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
              <View style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: t.colors.gold }} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <RNText style={tx('600', 15, t.colors.ink)} numberOfLines={1}>
                  {h.task_title || 'Your task'}
                </RNText>
                <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })} numberOfLines={1}>
                  {heldDate(h.paid_at)} · held until you approve
                </RNText>
              </View>
              <RNText style={tx('700', 15, t.colors.ink, { fontVariant: ['tabular-nums'] })}>{formatINR(h.amount_minor)}</RNText>
            </Pressy>
          </SlideIn>
        ))}
        {heldTasks.length > 3 ? (
          <ShowMore
            shown={Math.min(heldList.count, heldTasks.length)}
            total={heldTasks.length}
            step={5}
            onMore={heldList.more}
            onLess={heldList.count > 3 ? heldList.less : undefined}
          />
        ) : null}
        {heldMoreLine}
      </View>
    );
  const pastToggle = (
    <Pressable
      nativeID="walletPastToggle"
      onPress={() => setPastOpen((v) => !v)}
      accessibilityRole="button"
      accessibilityState={{ expanded: pastOpen }}
      hitSlop={6}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        alignSelf: 'flex-start',
        marginTop: desktop ? 24 : 28,
        paddingVertical: 8,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Icon name="clock" size={15} color={t.colors.accentDeep} />
      <RNText style={tx('700', 14, t.colors.accentDeep)}>Past payments</RNText>
      <View style={{ transform: [{ rotate: pastOpen ? '90deg' : '0deg' }] }}>
        <Icon name="chevronRight" size={15} color={t.colors.accentDeep} />
      </View>
    </Pressable>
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
  const waitingCount = payouts.filter((p) => withdrawalLine(p, dateOf).tone === 'waiting').length;
  const withdrawals =
    worker && payouts.length > 0 ? (
      <Pressy
        onPress={() => setOldOpen(true)}
        label="Old wallet withdrawals"
        style={{
          marginTop: desktop ? 20 : 18,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingVertical: 10,
        }}
      >
        <Icon name="send" size={15} color={t.colors.muted} />
        <RNText style={tx('600', 13, t.colors.muted, { flex: 1 })}>
          Old wallet withdrawals · {waitingCount > 0 ? `${waitingCount} waiting` : 'all done'}
        </RNText>
        <Icon name="chevronRight" size={15} color={t.colors.muted} />
      </Pressy>
    ) : null;
  const withdrawalsSheet =
    worker && payouts.length > 0 ? (
      <Modal visible={oldOpen} transparent animationType="slide" onRequestClose={() => setOldOpen(false)}>
        <View nativeID="walletWithdrawals" style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <Pressable accessibilityRole="button" style={{ flex: 1 }} onPress={() => setOldOpen(false)} accessibilityLabel="Close" />
          <View
            style={{
              backgroundColor: t.colors.bg,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              paddingHorizontal: 20,
              paddingTop: 18,
              paddingBottom: 28,
              maxHeight: '85%',
              width: '100%',
              maxWidth: 560,
              alignSelf: 'center',
            }}
          >
            <RNText style={tx('800', 20, t.colors.ink, { letterSpacing: -0.4 })}>Old wallet withdrawals</RNText>
            <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4, lineHeight: 17 })}>
              Money you asked to take out of your old TaskDrop wallet, and what our team did with it.
            </RNText>
            <ScrollView style={{ marginTop: 8 }} showsVerticalScrollIndicator={false}>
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
            </ScrollView>
            <Pressy
              onPress={() => setOldOpen(false)}
              label="Close"
              style={{ marginTop: 12, backgroundColor: t.colors.btn, borderRadius: 999, paddingVertical: 12, alignItems: 'center' }}
            >
              <RNText style={tx('700', 14, t.colors.onAccent)}>Close</RNText>
            </Pressy>
          </View>
        </View>
      </Modal>
    ) : null;

  // ---- Desktop page: three cards across, the buttons, the tabs as a list beside a table ----
  const dFigure = tx('800', 30, t.colors.ink, { letterSpacing: -1, marginTop: 4, fontVariant: ['tabular-nums'] });
  const dLabel = tx('700', 13, t.colors.muted);
  const dNote = tx('500', 12, t.colors.muted, { marginTop: 8, lineHeight: 18 });
  const dBox = { flex: 1, minWidth: 0, ...cardSurface(t, 18), padding: 20 } as const;
  const dNum = (value: number, after = 0) =>
    loaded ? (
      <CountUp
        value={value}
        delay={160 + after}
        duration={1300}
        ease="quint"
        format={(n) => formatINR(value % 100 === 0 ? Math.round(n / 100) * 100 : n)}
        oneLine
        style={[dFigure, { fontSize: deskSize(value, 30, 2) }]}
      />
    ) : (
      <RNText style={[dFigure, { fontSize: deskSize(value, 30, 2) }]} numberOfLines={1}>
        —
      </RNText>
    );
  const dCards = (
    <View nativeID="walletCards" style={{ flexDirection: 'row', gap: 16, alignItems: 'stretch' }}>
      {worker ? (
        <>
          <WalletHero radius={18} padding={20} style={{ flex: 1, minWidth: 0 }} onPress={cardTap.onPress} label={cardTap.label}>
            <View onLayout={(e) => setHeroW(e.nativeEvent.layout.width)}>
              <RNText style={heroLabel}>Held for you by TaskDrop</RNText>
              {heroNum(heldForMe, deskSize(heldForMe, 40))}
              <RNText style={heroNote}>{workerHeldLine(now)}</RNText>
              {monthEarned > 0 ? (
                <RNText style={tx('700', 12, onHero.text, { marginTop: 8 })}>+{formatINR(monthEarned)} earned this month</RNText>
              ) : null}
            </View>
          </WalletHero>
          <View nativeID="walletOnWay" style={dBox}>
            <RNText style={dLabel}>On its way to your bank</RNText>
            {dNum(onWay, 140)}
            <RNText style={dNote}>{onWayLine(now)}</RNText>
          </View>
          <View style={dBox}>
            <RNText style={dLabel}>Where your money goes</RNText>
            <RNText style={tx('800', 18, t.colors.ink, { marginTop: 6 })} numberOfLines={2}>
              {payeeLine}
            </RNText>
            {canEditPayee ? (
              <Pressable onPress={editPayee} accessibilityRole="button">
                <RNText style={tx('700', 12.5, t.colors.accentDeep, { marginTop: 8 })}>{payee?.status === 'active' ? 'Change' : (card?.action ?? 'Set up')} ›</RNText>
              </Pressable>
            ) : card ? (
              <RNText style={dNote}>{card.body}</RNText>
            ) : null}
          </View>
        </>
      ) : (
        <>
          <WalletHero radius={18} padding={20} style={{ flex: 2, minWidth: 0 }} onPress={cardTap.onPress} label={cardTap.label}>
            <View onLayout={(e) => setHeroW(e.nativeEvent.layout.width)}>
              <RNText style={heroLabel}>Held safely by TaskDrop</RNText>
              {heroNum(myHeld, deskSize(myHeld, 40))}
              <RNText style={heroNote}>{loaded ? posterHeldLine(now) : ' '}</RNText>
            </View>
          </WalletHero>
          <View style={dBox}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="shield" size={16} color={t.colors.accentDeep} />
              <RNText style={dLabel}>How it is kept safe</RNText>
            </View>
            <RNText style={tx('400', 13, t.colors.ink, { marginTop: 8, lineHeight: 19 })}>
              TaskDrop keeps what you pay for each task until you approve the work. If the task is cancelled, it comes back
              to you.
            </RNText>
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
  const dHeld =
    now.heldTasks === null ? null : (
      <View nativeID="walletHeldNow" style={{ marginTop: 28 }}>
        <SectionTitle title="Held now" icon="shield" />
        {heldIntro}
        {heldTasks.length > 0 ? (
          <View style={{ marginTop: 12 }}>
            <DataTable<MoneyHeldTask>
              rows={heldTasks}
              rowKey={(h) => h.task_id}
              wrapRow={(h, i, node) => (
                <SlideIn key={h.task_id} delay={Math.min(i, 8) * 50}>
                  <Pressy onPress={() => go('taskManage', { taskId: h.task_id })} scaleTo={0.995} style={{ minHeight: 52 / scale }}>
                    {node}
                  </Pressy>
                </SlideIn>
              )}
              columns={[
                {
                  key: 'paid',
                  title: 'Paid on',
                  width: 100,
                  render: (h) => (
                    <RNText style={tx('500', 13, t.colors.muted, { fontVariant: ['tabular-nums'] })}>
                      {h.paid_at ? dateOf(h.paid_at) : '–'}
                    </RNText>
                  ),
                },
                {
                  key: 'task',
                  title: 'Task',
                  flex: 2,
                  render: (h) => (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'stretch' }}>
                      <View style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: t.colors.gold }} />
                      <RNText style={tx('600', 15, t.colors.ink, { flex: 1 })} numberOfLines={1}>
                        {h.task_title || 'Your task'}
                      </RNText>
                    </View>
                  ),
                },
                {
                  key: 'amount',
                  title: 'Held',
                  width: 130,
                  align: 'right',
                  render: (h) => (
                    <RNText style={tx('700', 15, t.colors.ink, { fontVariant: ['tabular-nums'] })}>{formatINR(h.amount_minor)}</RNText>
                  ),
                },
              ]}
            />
          </View>
        ) : null}
        {heldEmpty}
        {heldMoreLine}
      </View>
    );
  const dTx = (
    <View style={{ flexDirection: 'row', gap: 24, alignItems: 'flex-start', marginTop: worker ? 28 : 12 }}>
      {dTabList}
      <View style={{ flex: 1, minWidth: 0 }}>
        <SectionTitle title="Transactions" icon="list" style={{ marginBottom: 12 }} />
        {txRows.length > 0 ? dTable : null}
        {txNotices}
        {txMore}
      </View>
    </View>
  );
  // The shield note says what the "How it is kept safe" card says, so on a computer it is left out.
  const dMore = [chart, feesCard].filter((x): x is React.JSX.Element => x !== null);
  const dPage = (
    <View style={{ width: '100%', maxWidth: FEED_MAX, alignSelf: 'center' }}>
      {dCards}
      {payeeBox}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 20 }}>
        {buttonPrimary(false)}
        {buttonSecondary(false)}
        {underButtons ? <RNText style={tx('400', 12, t.colors.muted, { flex: 1, lineHeight: 17 })}>{underButtons}</RNText> : null}
      </View>
      {worker ? (
        dTx
      ) : (
        <>
          {dHeld}
          {pastToggle}
          {pastOpen ? dTx : null}
        </>
      )}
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
            {worker ? (
              phoneTransactions
            ) : (
              <>
                {phoneHeld}
                {pastToggle}
                {pastOpen ? phoneTransactions : null}
              </>
            )}
            {withdrawals}
          </>
        )}
        <PaymentProblemLink />
      </ScrollView>

      {withdrawalsSheet}
      <ConfirmDialog
        visible={changePayee}
        title="Change where your money goes?"
        message={CHANGE_PAYEE_LINE}
        confirmLabel="Change details"
        onConfirm={() => {
          setChangePayee(false);
          setGetPaid(true);
        }}
        onCancel={() => setChangePayee(false)}
      />
      <GetPaidSheet visible={getPaid} onClose={() => setGetPaid(false)} onDone={() => void refreshMode()} />
    </Screen>
  );
}
