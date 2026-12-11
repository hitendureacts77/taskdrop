import { formatINR } from '../../components/ui';
import { rupees, timeLeft } from '../../components/kit';
import { milestonesOf } from '../../components/TaskCard';
import { inviteIsLive, roundIsOpen } from '../../lib/inviteText';
import { cancelTask, isOfferChanged, offerChangedMessage, lockBid, inviteHelpers, setTaskDue } from '../../data/api';
import { openRow, posterRow } from '../../lib/taskRows';
import { statusBadge } from '../MyTasksScreen';
import { formatDeadline } from '../../components/DateTimeSheet';
import { ratedLabel } from '../../lib/myTasksBoard';
import { liveRound, settledMoney } from '../../lib/taskMoney';
import { claimCheckoutWindow, dropCheckoutWindow, handOffCheckoutWindow, newAutoPayToken } from '../../lib/checkoutWindow';
import { OFFER_CHOSEN_TOAST } from '../../lib/payStep';
import { reportError } from '../../lib/errors';
import { FEES, posterEscrowCharge } from '@taskdrop/rules';
import { cancelFineNow, closeTaskText } from '../../lib/closeTaskText';
import { hireRefusal } from '../../lib/moneyText';
import { moneyPausedNow } from '../../lib/useMoneyMode';
import { isHunt } from '../../lib/hunt';
import { orderTimeline, showsWorkTracker } from '../../lib/taskProgress';
import { Event, REPORT_STATUSES } from './shared';
import { useTaskManageState } from './useTaskManageState';

export function buildTaskManageFacts(s: ReturnType<typeof useTaskManageState>, detail: NonNullable<ReturnType<typeof useTaskManageState>['detail']>) {
  const { fees, go, flash, celebrate, setOpenTask, setDetail, myRating, bids, setClosing, setConfirmClose, promoted, setDateOpen, quoteFilter, selecting, setSelecting, locking, setLocking, setInviteMode, picked, setPicked, inviting, setInviting, invites, setInvites, load, report } = s;
  const { task } = detail;
  // A hire that ended while the task went back to offers is over: nobody is on an open task, and nothing is due.
  const ended = task.status === 'OPEN' && detail.assignment?.status === 'refunded';
  const assignment = ended ? null : detail.assignment;
  const worker = ended ? null : detail.worker;
  // While an invite round is live the server takes no other choice: the invites page is where it goes on.
  const roundLive = task.status === 'OPEN' && (invites?.mine === 'poster' ? roundIsOpen(invites.status) : liveRound(task) !== null);
  const invited = new Set(invites?.mine === 'poster' ? invites.invites.filter((i) => inviteIsLive(i.status)).map((i) => i.worker_id) : []);
  // The server keeps the offer of someone hired here before, and one with a live invite: no Decline on those.
  const keepsOffer = (b: (typeof bids)[number]) => Boolean(b.once_hired) || invited.has(b.worker_id);
  const badge = statusBadge(task);
  const row = posterRow(task, bids.length);
  const milestones = milestonesOf(task.milestones);
  const base = task.locked_minor ?? task.benchmark_minor;
  const escrow = assignment?.escrow_minor ?? posterEscrowCharge(base, fees.posterFee);
  const left = timeLeft(task.due_at);
  // City Hunt (D19): while it is open the page is the Hunt's finds, not offers.
  const hunting = isHunt(task) && task.status === 'OPEN';

  // Which card leads Overview (V07): the report card for a task that is or was reported, else the work tracker.
  const reportShown = task.status === 'DISPUTED' || Boolean(report && REPORT_STATUSES.includes(task.status));
  const trackShown = !reportShown && Boolean(assignment) && showsWorkTracker(task.status);

  // Oldest first, top to bottom, in life-cycle order (owner, 4 Dec 2026, V06): lib/taskProgress orderTimeline.
  // Said once a screen: with the work tracker on the page it is the one timeline (it starts at "Task created"), and
  // this card is left out; the report card is the only place that says a problem was reported and what is held.
  const events: Event[] = orderTimeline<Event>([
    { at: task.created_at, title: 'Task created', icon: 'plus', stage: 'created' },
    ...(isHunt(task) ? [] : bids).map((b): Event => ({
      at: b.created_at,
      title: `Offer received · ${rupees(b.price_minor / 100)}`,
      body: b.profiles?.display_name ? `from ${b.profiles.display_name}` : undefined,
      icon: 'tag',
      stage: 'offer',
    })),
    ...(assignment ? [{ at: assignment.created_at, title: isHunt(task) ? 'Find accepted' : 'Offer accepted', body: worker?.display_name ? `${worker.display_name} was picked` : undefined, icon: 'check', stage: 'accepted' } as Event] : []),
    ...(task.funded_at ? [{ at: task.funded_at, title: 'Payment held safely', body: reportShown ? undefined : formatINR(escrow), icon: 'lock', stage: 'paid' } as Event] : []),
    ...(task.started_at && !isHunt(task) ? [{ at: task.started_at, title: 'Work started', icon: 'play', stage: 'started' } as Event] : []),
    ...(task.work_done_at ? [{ at: task.work_done_at, title: isHunt(task) ? 'Find opened' : 'Work submitted', body: task.status === 'WORK_DONE' && !isHunt(task) ? 'Review it and release the payment' : undefined, icon: 'flag', stage: 'submitted' } as Event] : []),
    // A closed task also carries completed_at; only an approved one paid anybody.
    ...(task.completed_at && (task.status === 'COMPLETED' || task.status === 'AUTO_COMPLETED') ? [{ at: task.completed_at, title: 'Completed', body: reportShown || settledMoney(task.money)?.backMinor ? undefined : 'Payment released to the worker', icon: 'trophy', stage: 'end' } as Event] : []),
    ...(task.status === 'CANCELLED' ? [{ at: task.updated_at, title: 'Task closed', icon: 'close', stage: 'end' } as Event] : []),
  ]);
  // What happened before the hire, shown at the top of the work tracker.
  const firstOffer = events.find((e) => e.stage === 'offer');
  const beforeHire = [
    { label: 'Task created', at: task.created_at },
    ...(firstOffer ? [{ label: bids.length === 1 ? '1 offer received' : `${bids.length} offers received`, at: firstOffer.at }] : []),
  ];

  // The fine rate the server has now (the admin can change it), else the built-in one.
  const cancelPct = fees.cancelFine ?? FEES.POST_START_CANCEL_PENALTY_PCT;
  const fineOf = (lockedMinor: number) => Math.round(lockedMinor * cancelPct);

  // W2-3: once the worker has started, closing costs the fine; the menu and dialog say so.
  const closeWords = closeTaskText({
    title: task.title,
    status: task.status,
    funded: Boolean(task.funded_at),
    fineMinor: cancelFineNow(task, cancelPct),
    finePct: Math.round(cancelPct * 100),
    money: formatINR,
    promotionRunning: promoted.has(task.id),
    repeats: Boolean(task.repeat_every),
  });

  const primary: { label: string; onPress: () => void } | null =
    row.act === 'compare'
      ? // No offers: no button (the notice above says it is waiting). The count is on the tab, not repeated here.
        bids.length === 0
        ? null
        : roundLive
          ? { label: 'See invites', onPress: () => go('invites', { taskId: task.id, title: task.title }) }
        : { label: bids.length === 1 ? 'Review the offer' : 'Compare offers', onPress: () => openRow(row, { go, flash, setOpenTask }) }
      : row.act === 'pay'
        ? { label: `Pay ${formatINR(escrow)} now`, onPress: () => openRow(row, { go, flash, setOpenTask }) }
        : row.act === 'confirm'
          ? { label: 'Review the work and release', onPress: () => openRow(row, { go, flash, setOpenTask }) }
          : row.act === 'active'
            ? // The progress is on this page now (Work progress card); this opens the live work page with the proof.
              { label: isHunt(task) ? (task.status === 'LOCKED' ? 'Open the find' : 'See the find') : task.status === 'WORK_DONE' ? 'Review the work' : 'Open the work page', onPress: () => openRow(row, { go, flash, setOpenTask }) }
            : row.act === 'review'
              ? {
                  // Once rated, the button reads the review back (read-only); there is no second review.
                  label: myRating != null ? ratedLabel(myRating) : 'Rate the worker',
                  onPress: () => {
                    const price = formatINR(settledMoney(task.money)?.paidMinor ?? escrow);
                    setOpenTask({ title: task.title, price });
                    go('review', { title: task.title, taskId: task.id, price, side: 'hire' });
                  },
                }
              : null;

  // Choosing an offer opens its payment in the same step.
  const lockPick = async (pick: { bidId: string; name: string; priceMinor: number; dueAt?: string | null }) => {
    if (locking) return;
    setLocking(true);
    // One confirm (review A6): web claims the payment tab inside this tap, before any wait.
    // M1: no payment tab while payments are off (the payment screen shows the off card instead).
    const win = moneyPausedNow() ? null : claimCheckoutWindow();
    try {
      // The price and finish date shown are the ones hired on: a changed offer is refused (B53, 227).
      await lockBid(pick.bidId, 'one_time', pick.priceMinor, pick.dueAt);
      setSelecting(null);
      // The offer is chosen, and the payment opens straight away. Nobody is hired until it is held.
      handOffCheckoutWindow(win);
      celebrate(OFFER_CHOSEN_TOAST);
      go('escrow', { taskId: task.id, title: task.title, who: pick.name, priceMinor: pick.priceMinor, autoPay: newAutoPayToken() });
    } catch (e) {
      dropCheckoutWindow(win);
      if (isOfferChanged(e)) {
        setSelecting(null);
        flash(offerChangedMessage(e));
        await load().catch((err) => reportError(err, 'task-manage'));
      } else {
        flash(e instanceof Error ? hireRefusal(e.message) : 'Could not choose that offer');
      }
    } finally {
      setLocking(false);
    }
  };
  const lockSelected = () => (selecting ? lockPick(selecting) : undefined);

  // Invite the ticked offers; the poster pays on the Invites screen. The price sent is the one shown here.
  const sendInvites = async () => {
    if (inviting || picked.length === 0) return;
    const picks = bids.filter((b) => picked.includes(b.id)).map((b) => ({ bidId: b.id, priceMinor: b.price_minor }));
    setInviting(true);
    try {
      const out = await inviteHelpers(task.id, picks);
      setInvites(out);
      setInviteMode(false);
      setPicked([]);
      go('invites', { taskId: task.id, title: task.title });
    } catch (e) {
      if (isOfferChanged(e)) {
        flash(offerChangedMessage(e));
        await load().catch((err) => reportError(err, 'task-manage'));
      } else {
        flash(e instanceof Error ? hireRefusal(e.message) : 'Could not send the invites');
      }
    } finally {
      setInviting(false);
    }
  };

  const visibleBids = bids
    .filter((b) => (quoteFilter === 'budget' ? b.price_minor <= task.benchmark_minor : true))
    .sort((a, b) => {
      if (quoteFilter === 'cheapest' || quoteFilter === 'budget') return a.price_minor - b.price_minor;
      if (quoteFilter === 'rated') {
        return Number(b.profiles?.worker_rating_avg ?? 0) - Number(a.profiles?.worker_rating_avg ?? 0);
      }
      if (quoteFilter === 'fastest') return a.time_limit_minutes - b.time_limit_minutes;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

  const close = async () => {
    setClosing(true);
    try {
      await cancelTask(task.id);
      setConfirmClose(false);
      flash(task.funded_at ? 'Your refund has started. It goes back to the card or UPI you paid with.' : 'Task closed');
      // Show it closed now; cancel_task itself starts the refund at the payment company.
      setDetail((d) => (d ? { ...d, task: { ...d.task, status: 'CANCELLED' } } : d));
      // The task is closed; if the screen cannot refresh now, the next pull-down will.
      await load().catch((e) => reportError(e, 'task-manage'));
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not close that task');
    } finally {
      setClosing(false);
    }
  };

  // A new date on an open post, or none (open-ended): the date is just a plan, the task stays open (plan 1.19 J).
  const changeDate = async (at: Date | null) => {
    setDateOpen(false);
    try {
      const out = await setTaskDue(task.id, at ? at.toISOString() : null);
      const dueAt = out?.due_at ?? (at ? at.toISOString() : null);
      setDetail((d) => (d ? { ...d, task: { ...d.task, due_at: dueAt, due_lapsed_at: null } } : d));
      flash(at ? `New date set: ${formatDeadline(at)}.` : 'No fixed date now. It stays open until you pick someone.');
      void load().catch((e) => reportError(e, 'task-manage'));
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not change the date');
    }
  };

  return { ...s, detail, task, ended, assignment, worker, roundLive, invited, keepsOffer, badge, row, milestones, base, escrow, left, hunting, reportShown, trackShown, events, firstOffer, beforeHire, cancelPct, fineOf, closeWords, primary, lockPick, lockSelected, sendInvites, visibleBids, close, changeDate };
}
