import { useEffect, useState } from 'react';
import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { cardSurface, formatINR } from '../ui';
import { Icon } from '../Icon';
import { timeAgo } from '../kit';
import { categoryLabel } from '../WorkCard';
import { FadeIn, Pressy, tx } from '../primitives';
import { roughPlace } from '../../lib/place';
import { presenceOf } from '../../lib/presence';
import type { ViewRow } from '../../lib/taskRows';
import { workerEarnsMinor, type HeldRates } from '../../lib/heldWords';
import { shortDate } from '../../lib/walletClearing';
import {
  FINDER_STAGES,
  WORKER_STAGES,
  customerShown,
  dayDate,
  dayMonth,
  dueShort,
  whereLine,
  workerButton,
  workerNextStep,
  workerPill,
  workerStage,
  type Bit,
  type CardHint,
} from '../../lib/myTasksBoard';
import { settledMoney } from '../../lib/taskMoney';
import type { Profile, Task } from '../../data/api';
import { clockBits, jobClock, jobDeadline } from '../../lib/jobClock';
import {
  ActionButton,
  CardAct,
  CardTop,
  ChatButton,
  DotsButton,
  Face,
  HintLine,
  MoneyBlock,
  PersonName,
  PersonRow,
  PersonSub,
  QuietFace,
  StatusPill,
  ThinTrack,
  WhenLine,
} from './bits';

/** "Kondapur" for a task with a place, "Remote" for one without, null when neither is known. */
export function areaOf(task: Pick<Task, 'loc_lat' | 'loc_label'> | null): string | null {
  if (!task) return null;
  if (task.loc_lat === null) return 'Remote';
  return roughPlace(task.loc_label)?.split(',')[0] ?? null;
}

/**
 * What the worker is paid for a row: the agreed price less the commission (a preview; the server prices it). A
 * finished job is what was recorded, so a split decision shows the worker's part.
 */
export function earnOf(row: ViewRow, task: Task | null, rates: HeldRates): number {
  const paid = row.state === 'DONE · PAID' ? settledMoney(task?.money) : null;
  if (paid) return paid.workerMinor;
  return workerEarnsMinor(row.escrowMinor ?? 0, rates, task?.locked_minor ?? (row.escrowMinor ? null : row.priceMinor));
}

/** The money line under a closed DONE · PAID row: what was earned and when it can be withdrawn. */
export function earnedLine(earnMinor: number, task: Task | null, now: number): string {
  const clear = task?.clear_at ? new Date(task.clear_at) : null;
  if (clear && clear.getTime() > now) return `${formatINR(earnMinor)} earned · clears ${shortDate(clear)}, then withdraw`;
  return `${formatINR(earnMinor)} earned`;
}

/**
 * The time now, redrawn every half minute while `on`: a job under way says "1d 23h left" in its date line, which
 * moves by the minute (it used to tick "407:46:14" every second, V10).
 */
function useMinuteNow(on: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [on]);
  return now;
}

export type WorkerCardProps = {
  row: ViewRow;
  task: Task | null;
  /** The customer, loaded only for jobs that have started (they are named to the worker from then on). */
  customer?: Profile | null;
  /** When this offer was sent (Offers tab). */
  sentAt?: string;
  rates: HeldRates;
  index: number;
  /** The card tap: the row's live action (or Edit offer for an offer still out). */
  onOpen: () => void;
  onChat: () => void;
  /** Only on a job the worker can still leave. */
  onMenu?: () => void;
};

/** The date bits under a worker's card. */
export function workerDateBits(row: ViewRow, task: Task | null, now: number, sentAt?: string): Bit[] {
  const due: Bit[] = task?.due_at && !task.hunt_until ? [{ t: ' · due ' }, { t: dayDate(task.due_at), b: true }] : [];
  switch (row.state) {
    case 'PENDING':
      return [{ t: 'Sent ' }, { t: sentAt ? timeAgo(sentAt) : 'just now', b: true }, ...due];
    case 'ACCEPTED · SWIPE TO START':
    case 'WAITING ON PAYMENT':
      return task?.due_at ? [{ t: 'Due ' }, { t: dueShort(task.due_at, now), b: true }] : row.wait ? [] : [{ t: row.meta }];
    case 'ACTIVE · TIMER RUNNING': {
      // "Submit by Sun, 6 Dec, 9:03 am · 1d 23h left" or "Was due … · 3d ago": the same deadline and words
      // as the job page (lib/jobClock.ts, V10). Never a line that starts with a dot.
      const startedAt = task?.started_at ? new Date(task.started_at).getTime() : null;
      return clockBits(jobClock({ deadline: jobDeadline(task), startedAt, now }));
    }
    case 'WORK DONE · WAITING FOR CUSTOMER':
      // Changes asked: it is the worker's turn, and the hint says so.
      if (task?.status === 'REVISION_REQUESTED') return [];
      return task?.auto_complete_at
        ? [{ t: 'Completes by itself ' }, { t: dayDate(task.auto_complete_at), b: true }]
        : [{ t: 'Waiting for the customer' }];
    case 'IN REVIEW · TASKDROP TEAM':
      // The pill says TaskDrop's team is reviewing it; the line says only what happened.
      return [{ t: 'A problem was reported' }];
    case 'DONE · PAID':
      return task?.completed_at ? [{ t: 'Finished ' }, { t: dayMonth(task.completed_at), b: true }] : [{ t: row.meta }];
    default:
      return [{ t: row.meta || 'Closed' }];
  }
}

/**
 * One row of My work on the phone (1.19 row G): the status pill, the title with Nearby or Remote, the customer
 * (named only once the job starts) and what the worker earns, a thin 5-step track, the date, an optional hint and
 * ONE main button standing for the live action.
 */
export function WorkerCard({ row, task, customer, sentAt, rates, index, onOpen, onChat, onMenu }: WorkerCardProps) {
  const t = useTheme();
  const now = useMinuteNow(row.state === 'ACTIVE · TIMER RUNNING');
  const stage = workerStage(row.state);
  const button = workerButton(row.state, row.wait);
  const pending = row.state === 'PENDING';
  const active = row.bucket === 1;
  const closed = row.bucket === 3;
  const earn = earnOf(row, task, rates);
  const next = active ? workerNextStep(row, task, now) : null;
  const shown = customerShown(task);
  const area = areaOf(task);
  const pill = workerPill(row.state, task?.status, row.wait);

  // The money block already says what was earned, so the hint keeps only when it clears.
  const clears = row.state === 'DONE · PAID' ? earnedLine(earn, task, now).split(' · ')[1] : undefined;
  // Work sent: the date line says when it completes by itself, or that it waits for the customer.
  const sent = row.state === 'WORK DONE · WAITING FOR CUSTOMER' && task?.status !== 'REVISION_REQUESTED';

  const hint: CardHint | null = pending
    ? { tone: 'mut', text: 'Waiting for the customer' }
    : clears
      ? { tone: 'mut', text: clears.charAt(0).toUpperCase() + clears.slice(1) }
      : next && !next.timer && !sent
        ? { tone: next.tone === 'accent' ? 'acc' : next.tone === 'signal' && row.state !== 'WAITING ON PAYMENT' ? 'coral' : 'mut', text: next.text }
        : null;

  const money =
    row.state === 'DONE · PAID' ? (
      <MoneyBlock price={formatINR(earn)} sub="earned" />
    ) : pending ? (
      <MoneyBlock price={formatINR(earn)} sub="you earn" />
    ) : active ? (
      // Not paid yet is the pill's ("Waiting for payment"); the money says only what is held.
      <MoneyBlock price={formatINR(earn)} sub={task?.funded_at ? 'held until approval' : undefined} held={!!task?.funded_at} />
    ) : (
      <MoneyBlock price={row.priceLabel} sub="your offer" />
    );

  const customerName = shown && customer?.display_name ? customer.display_name : null;
  const person = customerName ? (
    <PersonRow
      face={<Face role="poster" name={customerName} lastSeen={customer?.last_seen_at} />}
      name={<PersonName>{customerName}</PersonName>}
      sub={<PersonSub>{[presenceOf(customer?.last_seen_at).label, area].filter(Boolean).join(' · ')}</PersonSub>}
      extra={active ? <ChatButton onPress={onChat} /> : null}
      money={money}
    />
  ) : (
    <PersonRow
      face={<QuietFace icon="user" />}
      name={<PersonName>{active || pending ? 'Customer shown when the task starts' : row.meta || 'Closed'}</PersonName>}
      money={money}
    />
  );

  return (
    <FadeIn duration={320} delay={Math.min(index, 6) * 60} translateY={8} style={{ marginTop: 12 }}>
      <Pressy containsControls onPress={onOpen} scaleTo={0.985} style={{ ...cardSurface(t, 20), padding: 14, opacity: closed ? 0.82 : 1 }}>
        <CardTop pill={<StatusPill label={pill.label} tone={pill.tone} />} meta={whereLine(task ? categoryLabel(task) : '', area)} right={onMenu ? <DotsButton onPress={onMenu} /> : undefined} />
        <RNText style={tx('800', 16, t.colors.ink, { marginTop: 9, letterSpacing: -0.2, lineHeight: 21 })} numberOfLines={2}>
          {row.title}
        </RNText>
        {person}
        {stage > 0 ? <ThinTrack stages={task?.hunt_until ? FINDER_STAGES : WORKER_STAGES} stage={stage} /> : null}
        {/* A closed row with no customer is named by what happened; the date line would say it again. */}
        <WhenLine bits={closed && !customerName && row.state !== 'DONE · PAID' ? [] : workerDateBits(row, task, now, sentAt)} />
        {hint ? <HintLine hint={hint} /> : null}
        <CardAct>
          {button?.kind === 'swipe' ? (
            <SwipePill label={button.label} onPress={onOpen} title={row.title} />
          ) : button ? (
            <ActionButton big kind={button.kind === 'quiet' ? 'outline' : 'primary'} label={button.label} onPress={onOpen} a11y={`${button.label}: ${row.title}`} />
          ) : (
            <ActionButton big kind="outline" label="Open task" onPress={onOpen} a11y={`Open task: ${row.title}`} />
          )}
        </CardAct>
      </Pressy>
    </FadeIn>
  );
}

/** "Swipe to start" drawn as the swipe pill (filled); it opens the swipe screen, where the real swipe happens. */
function SwipePill({ label, onPress, title }: { label: string; onPress: () => void; title: string }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${title}`}
      style={({ pressed }) => ({
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 5,
        paddingLeft: 5,
        paddingRight: 14,
        borderRadius: 12,
        backgroundColor: t.colors.btn,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      <View style={{ width: 34, height: 34, borderRadius: 9, backgroundColor: t.colors.onBtn, opacity: 0.22, position: 'absolute', left: 5 }} />
      <View style={{ width: 34, height: 34, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="chevronRight" size={18} color={t.colors.onBtn} strokeWidth={2.4} />
      </View>
      <RNText style={tx('800', 14, t.colors.onBtn)}>{label}</RNText>
    </Pressable>
  );
}
