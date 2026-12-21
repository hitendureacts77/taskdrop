import { useEffect, useMemo, useState } from 'react';
import { completeByDate } from '../lib/taskStatusText';
import { BackButton, LoadFailed } from '../components/kit';
import { Icon } from '../components/Icon';
import {
  View,
  Text as RNText,
  Pressable,
  ScrollView,
} from 'react-native';
import { Screen, formatINR } from '../components/ui';
import { useTheme } from '../providers/ThemeProvider';
import { useNav, useFocusTick } from '../providers/NavProvider';
import { useActions } from '../providers/AppStateProvider';
import { listBidsForTask, lockBid, getTaskDetail, isOfferChanged, offerChangedMessage, type Task } from '../data/api';
import { publicProfileStats } from '../data/extras';
import { leftTasksLine } from '../lib/leftTasks';
import { reportError } from '../lib/errors';
import { hireRefusal } from '../lib/moneyText';
import { moneyPausedNow } from '../lib/useMoneyMode';
import { formatDeadline } from '../components/DateTimeSheet';
import { FEES } from '@taskdrop/rules';
import { HireConfirm } from '../components/HireMoneyFlow';
import { hireFineNote } from '../lib/closeTaskText';
import { useFees } from '../lib/useFees';
import { offerTimingLine } from '../lib/offerTiming';
import { FadeIn, Pressy, tx } from '../components/primitives';
import { TaskDescription } from '../components/TaskDescription';
import { TaskMediaThumb } from '../components/TaskMediaThumb';
import { AvatarPresence, PresenceLabel } from '../components/PresenceDot';
import { KeyboardSafe } from '../components/KeyboardSafe';
import { offerTimeLabel } from '../lib/hoursLabel';
import { countOf } from '../lib/plural';
import { offerKey, pickOffer } from '../lib/pickOffer';
import { claimCheckoutWindow, dropCheckoutWindow, handOffCheckoutWindow, newAutoPayToken } from '../lib/checkoutWindow';
import { listView, OFFER_CHOSEN_TOAST } from '../lib/payStep';
import { liveRound } from '../lib/taskMoney';

type Quote = {
  bidId?: string;
  workerId?: string;
  who: string;
  rating: number;
  pro: boolean;
  meta: string;
  priceMinor: number;
  eta: string | null;
  /** The date the worker says they can finish by (nullable). */
  canFinishBy?: string | null;
  /** The offer's message, for its hours or the reason it asks for more time (plan 1.19 J). */
  message?: string | null;
  lastSeen?: string | null;
  /** True for the offer the poster chose. */
  chosen?: boolean;
};

/** "No tasks done yet" / "1 task done" / "12 tasks done"; nothing when the count did not load. */
function jobsLabel(n: number | null | undefined): string {
  if (n == null) return '';
  return n === 0 ? 'No tasks done yet' : `${countOf(n, 'task')} done`;
}

/** The pillar as a poster would name it, not as the column spells it. */
/** Plain words for the task's state, instead of the raw database code. */
const STATUS_LABEL: Record<string, string> = {
  OPEN: 'OPEN',
  LOCKED: 'OFFER CHOSEN',
  TASK_STARTED: 'IN PROGRESS',
  OVERDUE: 'RUNNING LATE',
  WORK_DONE: 'READY TO CHECK',
  REVISION_REQUESTED: 'CHANGES ASKED',
  COMPLETED: 'DONE',
  AUTO_COMPLETED: 'DONE',
  CANCELLED: 'CANCELLED',
  DISPUTED: 'PROBLEM REPORTED',
};

const PILLAR_LABEL: Record<string, string> = {
  services: 'SERVICES',
  procurement: 'GOODS & PRODUCTS',
  local_intel: 'LOCAL HELP',
};

/** Poster flow: incoming bids on a posted task, sortable, each lockable into escrow.
 * Pixel parity with docs/design/_design_markup.html lines 752-801. Data/handlers
 * mirror docs/design/_design_source.jsx lines 696-716. */
export function CompareScreen() {
  const t = useTheme();
  const { params, go, back } = useNav();
  const { flash, celebrate } = useActions();
  const [sortLow, setSortLow] = useState(true);
  const [picked, setPicked] = useState<string | null>(null);
  const [rows, setRows] = useState<Quote[] | null>(null);
  // The offer list failed to load: say so with Retry, never "No offers yet" (review A8).
  const [rowsFailed, setRowsFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [task, setTask] = useState<Task | null>(null);
  // Set the moment an offer is chosen here, so Back from the task screen never
  // shows this one as still open while the fresh copy is on its way.
  const [lockedBidId, setLockedBidId] = useState<string | null>(null);
  // Goes up each time this screen comes back into view, so what it shows is
  // what the server says now, not what it knew before the offer was chosen.
  const focusTick = useFocusTick();
  // Back in view: the server's copy decides again (the task row keeps its local LOCKED until the read lands).
  // A Plan B hire left unpaid (dropped, or its time ran out) puts the task back to OPEN with no offer chosen,
  // and the remembered pick kept this screen on "chosen" with no button until it was opened afresh.
  useEffect(() => setLockedBidId(null), [focusTick]);
  // Goes up when the server says an offer changed, so the new prices are fetched.
  const [reloadTick, setReloadTick] = useState(0);

  const taskId = typeof params.taskId === 'string' ? params.taskId : null;
  // The params paint the screen on the first frame; the fetched row replaces
  // them the moment it lands. Neither falls back to an invented request.
  const title = task?.title ?? (typeof params.title === 'string' ? params.title : '');
  const benchMinor =
    task?.benchmark_minor ?? (typeof params.priceMinor === 'number' ? params.priceMinor : 0);

  useEffect(() => {
    if (!taskId) return;
    let alive = true;
    // The task with its recorded money: a live invite round decides the button below.
    getTaskDetail(taskId)
      .then((d) => alive && setTask(d?.task ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [taskId, focusTick, reloadTick]);

  // Real offers on this task.
  useEffect(() => {
    let alive = true;
    if (!taskId) {
      setRows(null);
      return;
    }
    listBidsForTask(taskId)
      .then((bids) => {
        if (!alive) return;
        setRows(
          bids.map((b) => ({
            bidId: b.id,
            workerId: b.worker_id,
            who: b.profiles?.display_name ?? 'Worker',
            rating: Number(b.profiles?.worker_rating_avg ?? 0) || 0,
            pro: false,
            meta: jobsLabel(b.worker_jobs_done),
            priceMinor: b.price_minor,
            eta: offerTimeLabel(b.time_limit_minutes, b.message),
            canFinishBy: (b as { proposed_due_at?: string | null }).proposed_due_at ?? null,
            message: b.message ?? null,
            lastSeen: b.profiles?.last_seen_at ?? null,
            chosen: b.is_locked,
          })),
        );
        setRowsFailed(false);
      })
      .catch((e) => {
        if (!alive) return;
        reportError(e, 'compare');
        // Keep any rows already shown; an empty list here would read as "nobody offered".
        setRowsFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [taskId, focusTick, reloadTick]);

  // No invented quotes. An empty list is a true statement about a new
  // request; four imaginary taskers with ratings is not.
  const source: Quote[] = rows ?? [];
  const offersView = listView(rows, rowsFailed);

  const sorted = useMemo(() => {
    const list = source.slice();
    list.sort((a, b) => (sortLow ? a.priceMinor - b.priceMinor : b.rating - a.rating));
    return list;
  }, [sortLow, source]);

  // Once an offer is chosen the task is no longer OPEN: show that, not a live button.
  const decided = lockedBidId !== null || (task != null && task.status !== 'OPEN');
  const chosenRow = sorted.find((r) => r.chosen || (lockedBidId !== null && r.bidId === lockedBidId));
  const pickRow = decided ? chosenRow : pickOffer(sorted, picked);

  // Only for the selected offer: one small read, and the other rows stay short (plan 1.40 F).
  const pickWorker = pickRow?.workerId ?? null;
  const [left, setLeft] = useState<{ workerId: string; count: number } | null>(null);
  useEffect(() => {
    if (!pickWorker) return;
    let alive = true;
    void publicProfileStats(pickWorker)
      .then((s) => alive && setLeft({ workerId: pickWorker, count: s?.leftAfterStart ?? 0 }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [pickWorker]);
  const leftLine = left && left.workerId === pickWorker ? leftTasksLine(left.count) : null;

  const quoteCount = rows?.length ?? sorted.length;
  const headerLine = task
    ? (STATUS_LABEL[task.status] ?? 'OPEN') + ' · ' + quoteCount + (quoteCount === 1 ? ' OFFER' : ' OFFERS')
    : 'OPEN · ' + quoteCount + (quoteCount === 1 ? ' OFFER' : ' OFFERS');
  const due = task ? completeByDate(task) : null;
  // Same as the task page: no target date, no date (W2-6).
  const completeBy = due ? formatDeadline(due) : 'Any time';

  // The same hire question as the task page: what is paid, when it is released, what cancelling costs (plan 1.40 A).
  const [hireAsk, setHireAsk] = useState(false);
  const fees = useFees();
  const cancelPct = fees.cancelFine ?? FEES.POST_START_CANCEL_PENALTY_PCT;
  const askedDue = task?.due_at && Date.parse(task.due_at) > Date.now() ? task.due_at : null;
  const pickTiming = pickRow ? offerTimingLine({ proposed_due_at: pickRow.canFinishBy, message: pickRow.message }, askedDue, (d) => formatDeadline(d)) : null;

  const handleLock = async () => {
    if (!pickRow || busy || decided) return;
    // Real quote -> lock it server-side (creates the assignment + escrow).
    if (pickRow.bidId) {
      setBusy(true);
      // One confirm (review A6): web claims the payment tab inside this tap, before any wait.
      // M1: no payment tab while payments are off (the payment screen shows the off card instead).
      const win = taskId && !moneyPausedNow() ? claimCheckoutWindow() : null;
      try {
        // The price and finish date shown are the ones hired on: a changed offer is refused (B53, 227).
        await lockBid(pickRow.bidId, 'one_time', pickRow.priceMinor, pickRow.canFinishBy ?? null);
        setLockedBidId(pickRow.bidId);
        setTask((prev) => (prev ? { ...prev, status: 'LOCKED' } : prev));
        if (taskId) {
          // The offer is chosen, and the payment opens straight away. Nobody is hired until it is held.
          handOffCheckoutWindow(win);
          celebrate(OFFER_CHOSEN_TOAST);
          go('escrow', { taskId, title, who: pickRow.who, priceMinor: pickRow.priceMinor, autoPay: newAutoPayToken() });
        }
      } catch (e) {
        dropCheckoutWindow(win);
        if (isOfferChanged(e)) {
          flash(offerChangedMessage(e));
          setReloadTick((n) => n + 1);
        } else flash(e instanceof Error ? hireRefusal(e.message) : 'Could not choose that offer');
      } finally {
        setBusy(false);
      }
      return;
    }
  };

  return (
    <Screen padded={false}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 }}
        showsVerticalScrollIndicator={false}
      >
        <BackButton onBack={back} />

        <RNText style={tx('700', 10, t.colors.blue, { letterSpacing: 1.6, marginTop: 16 })}>
          {headerLine}
        </RNText>
        <RNText style={tx('800', 23, t.colors.ink, { letterSpacing: -0.69, marginTop: 9 })}>{title}</RNText>

        {/* The post, inside the screen that decides on it. A poster reading
            four quotes needs to see what he actually asked for — the words, the
            photo and the place — without going back to find them. */}
        {task?.pillar && (
          <RNText style={tx('700', 10, t.colors.muted, { letterSpacing: 1.6, marginTop: 10 })}>
            {PILLAR_LABEL[task.pillar] ?? String(task.pillar).toUpperCase()}
          </RNText>
        )}

        {task?.description ? (
          <View style={{ marginTop: 12 }}>
            <TaskDescription text={task.description} title={task.title} />
          </View>
        ) : null}

        {task?.media_path && (
          <View style={{ marginTop: 14, height: 200 }}>
            <TaskMediaThumb
              path={task.media_path}
              kind={task.media_kind === 'video' ? 'video' : 'image'}
              seconds={task.media_seconds ?? null}
              radius={14}
            />
          </View>
        )}

        {task?.loc_label ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12 }}>
            <Icon name="pin" size={14} color={t.colors.accentDeep} />
            <RNText style={tx('400', 12.5, t.colors.muted)}>{task.loc_label}</RNText>
          </View>
        ) : null}

        <View
          style={{
            flexDirection: 'row',
            gap: 22,
            marginTop: 16,
            paddingVertical: 13,
            borderTopWidth: 1,
            borderBottomWidth: 1,
            borderColor: t.colors.line,
          }}
        >
          <View>
            <RNText style={tx('400', 10, t.colors.muted, { letterSpacing: 1.4 })}>BUDGET</RNText>
            <RNText style={tx('800', 19, t.colors.accentDeep, { marginTop: 4 })}>{formatINR(benchMinor)}</RNText>
          </View>
          <View>
            <RNText style={tx('400', 10, t.colors.muted, { letterSpacing: 1.4 })}>COMPLETE BY</RNText>
            <RNText style={tx('700', 19, t.colors.ink, { marginTop: 4 })}>{completeBy}</RNText>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16 }}>
          <RNText style={tx('400', 11, t.colors.muted, { letterSpacing: 1.54 })}>INCOMING OFFERS</RNText>
          {sorted.length > 1 && (
            <Pressable accessibilityRole="button" accessibilityHint="Switches between lowest price and best rating" onPress={() => setSortLow((v) => !v)}>
              <RNText style={tx('700', 12, t.colors.accentDeep)}>
                Sort: {sortLow ? 'lowest' : 'rating'} ▾
              </RNText>
            </Pressable>
          )}
        </View>

        {sorted.map((row, i) => {
          const selected = pickRow !== undefined && offerKey(row) === offerKey(pickRow);
          const isChosen = decided && selected;
          return (
            <FadeIn key={offerKey(row)} duration={340} delay={i * 70} style={{ marginTop: 11 }}>
              <Pressy
                onPress={() => {
                  if (!decided) setPicked(offerKey(row));
                }}
                scaleTo={0.985}
                style={{
                  backgroundColor: selected ? t.colors.accentSoft : t.colors.surface,
                  borderWidth: 1,
                  borderColor: selected ? t.colors.accent : t.colors.line,
                  borderRadius: 14,
                  padding: 14,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
                  <View
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 999,
                      backgroundColor: t.colors.surface2,
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Icon name="user" size={15} color={t.colors.muted} />
                    {row.bidId ? <AvatarPresence lastSeen={row.lastSeen} ring={t.colors.surface} /> : null}
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                      <RNText style={tx('700', 15, t.colors.ink)}>{row.who}</RNText>
                      {row.rating > 0 ? (
                        <RNText style={tx('400', 12, t.colors.muted)}>★ {row.rating.toFixed(1)}</RNText>
                      ) : null}
                      {row.pro && (
                        <View style={{ backgroundColor: t.colors.accent, borderRadius: 4, paddingVertical: 2, paddingHorizontal: 5 }}>
                          <RNText style={tx('800', 9, t.colors.onAccent, { letterSpacing: 1.08 })}>PRO</RNText>
                        </View>
                      )}
                    </View>
                    {row.meta ? <RNText style={tx('400', 12, t.colors.muted, { marginTop: 3 })}>{row.meta}</RNText> : null}
                    {(() => {
                      // A date, hours, or more time than the customer's own date (plan 1.19 J, 26 Nov).
                      const due = task?.status === 'OPEN' && task.due_at && Date.parse(task.due_at) > Date.now() ? task.due_at : null;
                      const line = offerTimingLine({ proposed_due_at: row.canFinishBy, message: row.message }, due, (d) => formatDeadline(d));
                      if (!line) return null;
                      return (
                        <RNText style={tx('700', 12, t.colors.accentDeep, { marginTop: 3 })}>
                          {line.text}
                          {line.kind === 'more' ? <RNText style={tx('500', 11.5, t.colors.muted)}>{` · ${line.yours}`}</RNText> : null}
                        </RNText>
                      );
                    })()}
                    {row.bidId ? (
                      <View style={{ marginTop: 4 }}>
                        <PresenceLabel lastSeen={row.lastSeen} />
                      </View>
                    ) : null}
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <RNText style={tx('800', 17, t.colors.ink)}>{formatINR(row.priceMinor)}</RNText>
                    {row.eta ? <RNText style={tx('400', 11, t.colors.muted, { marginTop: 2 })}>{row.eta}</RNText> : null}
                  </View>
                </View>
                {selected && (
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 7,
                      marginTop: 11,
                      paddingTop: 11,
                      borderTopWidth: 1,
                      borderTopColor: t.colors.accentBorder,
                    }}
                  >
                    <View style={{ width: 5, height: 5, borderRadius: 999, backgroundColor: t.colors.accent }} />
                    <RNText style={tx('700', 11, t.colors.accentDeep, { letterSpacing: 1.54 })}>
                      {isChosen ? 'CHOSEN' : 'SELECTED'}
                    </RNText>
                    {leftLine ? (
                      <RNText style={tx('500', 12, t.colors.muted, { flex: 1, textAlign: 'right' })}>{leftLine}</RNText>
                    ) : null}
                  </View>
                )}
              </Pressy>
            </FadeIn>
          );
        })}

        {offersView === 'failed' && (
          <LoadFailed title="Couldn’t load the offers" onRetry={() => setReloadTick((n) => n + 1)} style={{ marginTop: 12 }} />
        )}

        {sorted.length === 0 && offersView !== 'failed' && (
          <View
            style={{
              marginTop: 12,
              borderWidth: 1,
              borderColor: t.colors.line,
              borderRadius: 14,
              backgroundColor: t.colors.surface,
              padding: 18,
            }}
          >
            <RNText style={tx('700', 15, t.colors.ink)}>No offers yet</RNText>
            <RNText style={tx('400', 13, t.colors.muted, { marginTop: 6, lineHeight: 20 })}>
              Your task is live and workers nearby can see it. Offers land here as
              they come in, and nothing is charged until you choose one.
            </RNText>
          </View>
        )}

        {/* What a quote will look like when one arrives. Marked as an example
            and not tappable, so it can never be mistaken for a real offer. */}
        {sorted.length === 0 && offersView !== 'failed' && (
          <View
            style={{
              marginTop: 12,
              borderWidth: 1,
              borderStyle: 'dashed',
              borderColor: t.colors.accentBorder,
              borderRadius: 14,
              padding: 15,
              opacity: 0.85,
            }}
            accessibilityLabel="Example of an offer"
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ backgroundColor: t.colors.goldSoft, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3 }}>
                <RNText style={tx('800', 10, t.colors.goldInk, { letterSpacing: 0.8 })}>EXAMPLE</RNText>
              </View>
              <RNText style={tx('400', 12, t.colors.muted)}>How an offer will appear</RNText>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11, marginTop: 12 }}>
              <View style={{ width: 38, height: 38, borderRadius: 999, backgroundColor: t.colors.purpleFill, alignItems: 'center', justifyContent: 'center' }}>
                <RNText style={tx('800', 15, '#FFFFFF')}>R</RNText>
              </View>
              <View style={{ flex: 1 }}>
                <RNText style={tx('700', 14, t.colors.ink)}>A worker near you</RNText>
                <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })}>★ 4.8 · 23 tasks done · 2.1 km away</RNText>
              </View>
              <RNText style={tx('800', 17, t.colors.accentDeep)}>
                {formatINR(Math.max(1000, Math.round((benchMinor * 0.9) / 1000) * 1000))}
              </RNText>
            </View>
            <RNText style={tx('400', 13, t.colors.text, { marginTop: 10, lineHeight: 19 })}>
              I’ve done tasks like this many times and can come by this evening. The price includes my tools; I’ll
              check with you before buying any parts.
            </RNText>
            <RNText style={tx('500', 12, t.colors.muted, { marginTop: 8 })}>
              Estimated time: 2 hours · Can deliver by tomorrow, 6 PM
            </RNText>
          </View>
        )}
      </ScrollView>

      <KeyboardSafe style={{ paddingHorizontal: 20, paddingTop: 14, paddingBottom: 24 }}>
        {decided ? (
        <>
        <Pressy
          onPress={() => taskId && go('taskManage', { taskId })}
          scaleTo={0.96}
          style={{ backgroundColor: t.colors.btn, borderRadius: 999, paddingVertical: 16, alignItems: 'center' }}
        >
          <RNText style={tx('700', 16, t.colors.onAccent)}>Offer chosen · View task</RNText>
        </Pressy>
        <RNText style={tx('400', 12, t.colors.muted, { textAlign: 'center', marginTop: 10, lineHeight: 18 })}>
          {pickRow ? `${pickRow.who}’s offer is chosen.` : 'An offer has been chosen.'} Phone numbers are shared once the work starts.
        </RNText>
        </>
        ) : !pickRow && offersView === 'failed' ? null : !pickRow ? (
          <RNText style={tx('400', 12, t.colors.muted, { textAlign: 'center', lineHeight: 18 })}>
            Nothing to choose yet. You will get a notification when the first offer arrives.
          </RNText>
        ) : liveRound(task) ? (
        // Invites are live: the server takes no other choice until they end.
        <Pressy
          onPress={() => go('invites', { taskId, title })}
          scaleTo={0.96}
          style={{ backgroundColor: t.colors.btn, borderRadius: 999, paddingVertical: 16, alignItems: 'center' }}
        >
          <RNText style={tx('700', 16, t.colors.onAccent)}>See invites</RNText>
        </Pressy>
        ) : (
        <>
        <Pressy
          onPress={() => (pickRow.bidId && !busy ? setHireAsk(true) : undefined)}
          scaleTo={0.96}
          style={{
            backgroundColor: t.colors.btn,
            borderRadius: 999,
            paddingVertical: 16,
            alignItems: 'center',
            shadowColor: t.colors.accent,
            shadowOpacity: 0.35,
            shadowRadius: 22,
            shadowOffset: { width: 0, height: 8 },
            elevation: 6,
          }}
        >
          <RNText style={tx('700', 16, t.colors.onAccent)}>Choose this offer · {formatINR(pickRow.priceMinor)}</RNText>
        </Pressy>
        <RNText style={tx('400', 12, t.colors.muted, { textAlign: 'center', marginTop: 10, lineHeight: 18 })}>
          Phone numbers are shared once the work starts.
        </RNText>
        </>
        )}
      </KeyboardSafe>
      <HireConfirm
        visible={hireAsk && !!pickRow && !decided}
        name={pickRow?.who ?? ''}
        priceMinor={pickRow?.priceMinor ?? 0}
        feeRate={fees.posterFee}
        fineNote={hireFineNote({ fineMinor: Math.round((pickRow?.priceMinor ?? 0) * cancelPct), finePct: Math.round(cancelPct * 100), money: formatINR })}
        newDate={pickTiming?.kind === 'more' ? pickTiming.text.replace('Asks for more time: ', '') : undefined}
        busy={busy}
        onCancel={() => setHireAsk(false)}
        onConfirm={() => {
          setHireAsk(false);
          void handleLock();
        }}
        onHelp={() => {
          setHireAsk(false);
          go('contact', { topic: 'task', taskId, taskTitle: title });
        }}
      />
    </Screen>
  );
}
