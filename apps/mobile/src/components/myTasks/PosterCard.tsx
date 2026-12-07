import { Text as RNText } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { useNav } from '../../providers/NavProvider';
import { cardSurface } from '../ui';
import { rupees, timeAgo } from '../kit';
import { categoryLabel } from '../WorkCard';
import { FadeIn, Pressy, tx } from '../primitives';
import { presenceOf } from '../../lib/presence';
import {
  HUNT_STAGES,
  POSTER_STAGES,
  closedWho,
  hiredPersonLine,
  posterActions,
  posterDateBits,
  posterHint,
  posterPill,
  posterStage,
  posterTabOf,
  whereLine,
} from '../../lib/myTasksBoard';
import { newOffersLabel } from '../../lib/seenOffers';
import { canTopUp } from '../../lib/topUp';
import type { Profile, Task } from '../../data/api';
import type { PosterActKey } from '../../lib/myTasksBoard';
import { liveRound, payWait } from '../../lib/taskMoney';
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
import { areaOf } from './WorkerCard';

export type PosterCardProps = {
  task: Task;
  index: number;
  offers: number;
  /** Offers that came in since this device last opened them (lib/seenOffers). */
  newOffers?: number;
  /** The person hired: undefined while loading, null once looked up and their account is gone (lib myTaskPeople). */
  worker?: Profile | null;
  /** From the same look-up: false when no hire was found at all. */
  hired?: boolean;
  /** My own rating of this finished task (one per task); undefined = not known yet, null = not reviewed. */
  myRating?: number | null;
  /** "₹463.50": offer + service fee, what paying would cost. */
  payText: string;
  /** "₹1,545": what is held (or was paid) for it. */
  heldText: string;
  /** The money line of a closed post (lib/myTasksBoard closedLine). */
  closedText: string;
  onOpen: () => void;
  onMenu: () => void;
  /** Closing a task lives in the ⋯ menu now (same confirm dialog); kept so the screen's wiring stays the same. */
  onClose: () => void;
  /** Starts a new post from this one ("Create similar" / "Post again"). */
  onAgain: () => void;
  /**
   * A finished task: tell the person hired about one of your open tasks or a new one (NotifyHelperSheet,
   * owner 27 Nov 2026: it replaced "Book again"). Absent until the person is loaded.
   */
  onNotify?: () => void;
  /** The review screen for a finished task: to rate the worker, or (once rated) to read the review back. */
  onReview: () => void;
  onChat: () => void;
  /** Opens the Top up picker for an open post (D31; lib/topUp, migration 194). */
  onTopUp?: () => void;
  /** Opens the date picker for an open post whose date passed (plan 1.19 J): a new date, or keep no fixed date. */
  onNewDate?: () => void;
};

/**
 * One of my posted tasks on the phone (1.19 row G): the status pill, the title with Nearby or Remote, who and how
 * much, a thin 5-step track, the date, an optional hint and ONE main button (filled when the next step is mine,
 * outline when I am waiting). Every other action stays in the ⋯ menu.
 */
export function PosterCard(p: PosterCardProps) {
  const t = useTheme();
  const { go } = useNav();
  const { task, offers } = p;
  const now = Date.now();
  const tab = posterTabOf(task.status);
  const closed = tab === 3;
  const done = tab === 2;
  const hired = tab === 1 || done;
  const unpaid = task.status === 'LOCKED' && !task.funded_at;
  const pill = posterPill(task, offers, now);
  const name = p.worker?.display_name ?? null;
  const who = hiredPersonLine({ done, worker: p.worker, hired: p.hired, presence: presenceOf(p.worker?.last_seen_at).label });
  const fresh = newOffersLabel(p.newOffers);
  const hint = closed ? { tone: 'mut' as const, text: p.closedText } : posterHint(task, { offers, name, now });
  const stage = posterStage(task.status, offers);

  const person = closed ? (
    <PersonRow
      face={<QuietFace icon="tag" />}
      name={<PersonName>{closedWho(task, p.hired)}</PersonName>}
      money={<MoneyBlock price={rupees(task.benchmark_minor / 100)} sub="your price" />}
    />
  ) : hired ? (
    <PersonRow
      face={p.worker ? <Face name={p.worker.display_name} lastSeen={p.worker.last_seen_at} /> : <QuietFace icon="user" />}
      name={<PersonName>{who.name}</PersonName>}
      sub={who.sub ? <PersonSub>{who.sub}</PersonSub> : undefined}
      extra={!done && p.worker ? <ChatButton onPress={p.onChat} /> : null}
      money={
        done ? (
          <MoneyBlock price={p.heldText} sub="paid" />
        ) : unpaid ? (
          // "Payment being confirmed" is the pill's.
          <MoneyBlock price={p.payText} sub={payWait(task) === 'confirming' ? undefined : 'not paid yet'} />
        ) : (
          <MoneyBlock price={p.heldText} sub="held safely" held />
        )
      }
    />
  ) : (
    <PersonRow
      face={<QuietFace icon="users" />}
      name={<PersonName>{offers > 0 ? `${offers} ${offers === 1 ? 'offer' : 'offers'}` : 'No offers yet'}</PersonName>}
      // While invites are live they decide, so there is nothing to pick.
      sub={liveRound(task) ? undefined : <PersonSub>{offers > 0 ? (fresh ? `${fresh} · compare and pick one` : 'Compare and pick one') : 'Workers nearby and online can see it'}</PersonSub>}
      money={<MoneyBlock price={rupees(task.benchmark_minor / 100)} sub="your price" />}
    />
  );

  // The buttons come from one rule shared with the desktop row (lib/myTasksBoard posterActions).
  const acts = posterActions(task, {
    offers,
    now,
    myRating: p.myRating,
    canNotify: Boolean(p.onNotify),
    canNewDate: Boolean(p.onNewDate),
    canTopUp: Boolean(p.onTopUp) && tab === 0 && canTopUp(task),
  });
  const press: Record<PosterActKey, (() => void) | undefined> = {
    choose: p.onOpen,
    invites: () => go('invites', { taskId: task.id, title: task.title }),
    open: p.onOpen,
    pay: p.onOpen,
    reviewWork: p.onOpen,
    // Track work opens the task page, whose Work progress card leads (owner, 4 Dec 2026, V07).
    track: () => go('taskManage', { taskId: task.id }),
    newDate: p.onNewDate,
    topUp: p.onTopUp,
    again: p.onAgain,
    notify: p.onNotify,
    review: p.onReview,
    rated: p.onReview,
  };
  const act = (
    <>
      {acts.map((a) => (
        <ActionButton
          key={a.key}
          big
          kind={a.kind}
          label={a.label}
          onPress={press[a.key] ?? p.onOpen}
          a11y={a.key === 'rated' ? `${a.label}. Read your review: ${task.title}` : `${a.label}: ${task.title}`}
        />
      ))}
    </>
  );

  return (
    <FadeIn duration={340} delay={Math.min(p.index, 6) * 60} translateY={8} style={{ marginTop: 12 }}>
      <Pressy
        containsControls
        onPress={p.onOpen}
        scaleTo={0.985}
        style={[cardSurface(t, 20), { padding: 14, opacity: closed ? 0.82 : 1 }]}
      >
        <CardTop pill={<StatusPill label={pill.label} tone={pill.tone} />} meta={whereLine(categoryLabel(task), areaOf(task))} right={<DotsButton onPress={p.onMenu} />} />
        <RNText style={tx('800', 16, t.colors.ink, { marginTop: 9, letterSpacing: -0.2, lineHeight: 21 })} numberOfLines={2}>
          {task.title}
        </RNText>
        {person}
        {closed ? null : <ThinTrack stages={task.hunt_until ? HUNT_STAGES : POSTER_STAGES} stage={stage} />}
        <WhenLine bits={posterDateBits(task, now, timeAgo(task.created_at))} />
        {hint ? <HintLine hint={hint} /> : null}
        <CardAct>{act}</CardAct>
      </Pressy>
    </FadeIn>
  );
}
