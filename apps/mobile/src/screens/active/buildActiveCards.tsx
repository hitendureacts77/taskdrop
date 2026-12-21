import { View, Text as RNText, Pressable, Linking } from 'react-native';
import { Image } from 'expo-image';
import { formatINR, cardSurface } from '../../components/ui';
import { Icon, IconName } from '../../components/Icon';
import { BackButton, Field, systemHeader } from '../../components/kit';
import { canGiveMoreTime, canReportTask } from '../../lib/taskRights';
import { payWait } from '../../lib/taskMoney';
import { posterHint, statusBadge } from '../../lib/myTasksBoard';
import { LEAVE_LABEL } from '../../components/LeaveJobDialog';
import { AvatarPresence, PresenceLabel } from '../../components/PresenceDot';
import { Caption, PersonFace, StatusBanner, type BannerTone } from '../../components/JobPageParts';
import { imageSource, type ProofFile } from '../../lib/media';
import { pinInProof, pinLink } from '../../lib/hunt';
import { Pressy, tx } from '../../components/primitives';
import { proofsBefore } from '../../lib/proofNeeds';
import { Ticking } from '../../components/Ticking';
import { clockBig, clockSentence, whenText } from '../../lib/jobClock';
import { ReportCard } from '../../components/TaskProgressCards';
import { WORKER_REPORT_STATUSES, when } from './helpers';
import { PrimaryAction } from './PrimaryAction';
import { buildActiveFacts } from './buildActiveFacts';

export function buildActiveCards(s: ReturnType<typeof buildActiveFacts>) {
  const { t, back, go, proof, proofs, proofUrls, now, busy, setConfirmingRelease, setLeaving, setReporting, setMoreTime, setAsking, changing, setChanging, changeNote, setChangeNote, task, worker, status, doneAt, startedAt, running, report, detailsButton, desktopHeader, other, otherName, escrowMinor, finished, splitPaid, earnsMinor, offerMinor, cancelled, disputed, funded, onJob, late, clockAt, hunt, openFile, openFind } = s;
  const fileTile = (f: ProofFile, onRemove?: () => void) => (
    <Pressable
      key={f.path}
      onPress={() => void openFile(f)}
      accessibilityRole="button"
      accessibilityLabel={`Open ${f.name}`}
      style={{ width: 84, height: 84, borderRadius: 12, overflow: 'hidden', backgroundColor: t.colors.surface2, borderWidth: 1, borderColor: t.colors.line, alignItems: 'center', justifyContent: 'center', padding: 6 }}
    >
      {f.kind === 'image' && proofUrls[f.path] ? (
        <Image source={imageSource(proofUrls[f.path])} style={{ position: 'absolute', inset: 0 }} contentFit="cover" />
      ) : (
        <>
          <Icon name={f.kind === 'video' ? 'play' : 'list'} size={20} color={t.colors.accentDeep} />
          <RNText style={tx('600', 10, t.colors.text, { marginTop: 4, textAlign: 'center' })} numberOfLines={2}>
            {f.name}
          </RNText>
        </>
      )}
      {f.label ? (
        <View style={{ position: 'absolute', left: 4, bottom: 4, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2, backgroundColor: 'rgba(0,0,0,0.6)' }}>
          <RNText style={tx('700', 9, '#FFFFFF')}>{f.label === 'before' ? 'BEFORE' : 'AFTER'}</RNText>
        </View>
      ) : null}
      {onRemove ? (
        <Pressable accessibilityRole="button" onPress={onRemove} hitSlop={6} accessibilityLabel="Remove" style={{ position: 'absolute', top: 4, right: 4, width: 20, height: 20, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="close" size={11} color="#FFFFFF" />
        </Pressable>
      ) : null}
    </Pressable>
  );

  const card = { marginTop: 12, ...cardSurface(t, 18), padding: 15 } as const;

  // -------------------------------------------------------------- view -----

  // Where the job stands, one banner per state (the words the lists use, lib/taskRows.ts).
  const banner = ((): { tone: BannerTone; icon?: IconName; title: string; body?: React.ReactNode; timer?: React.ReactNode; timerLabel?: string } => {
    if (disputed)
      return { tone: 'signal', icon: 'flag', title: 'A problem was reported', body: 'TaskDrop is reviewing it and the payment stays on hold until it is decided.' };
    if (cancelled) return { tone: 'neutral', icon: 'close', title: 'This task was cancelled' };
    if (splitPaid) return { tone: 'accent', icon: 'check', title: 'Part paid, part refunded' };
    if (finished)
      return {
        tone: 'accent',
        icon: 'check',
        title: status === 'AUTO_COMPLETED' ? 'Released automatically' : 'Approved and paid',
        // Said once a screen: the title already says released automatically, and the hold line in the
        // money card says where the earnings went.
        body:
          [status === 'AUTO_COMPLETED' ? 'After the review window.' : '', worker ? '' : 'Thanks for using TaskDrop.']
            .filter(Boolean)
            .join(' ') || undefined,
      };
    if (status === 'WORK_DONE') {
      if (worker)
        return {
          tone: 'gold',
          icon: 'clock',
          title: 'Waiting for the customer to approve',
          body: task.auto_complete_at
            ? `If they don’t respond by ${when(task.auto_complete_at)}, the payment is released to you automatically.`
            : undefined,
        };
      if (hunt)
        return {
          tone: 'gold',
          icon: 'eye',
          title: 'Your find is open',
          body: task.auto_complete_at
            ? `Approve it, or report a problem, by ${when(task.auto_complete_at)}. If you don’t respond, ${other?.display_name ?? 'the finder'} is paid automatically.`
            : 'Approve it, or report a problem.',
        };
      return {
        tone: 'gold',
        icon: 'eye',
        title: 'Work sent for your review',
        body: task.auto_complete_at
          ? `Approve it, or ask for changes, by ${when(task.auto_complete_at)}. If you don’t respond, the payment is released to ${other?.display_name ?? 'the worker'} automatically.`
          : 'Approve it, or ask for changes.',
      };
    }
    if (running && startedAt) {
      // "1d 23h 4m left · submit by Sun, 6 Dec, 9:03 am" or "Was due … · 15d 23h 47m ago" (V10).
      const clock = <Ticking text={(at) => clockSentence(clockAt(at))} />;
      if (worker) {
        const c = clockAt(now);
        const changes = status === 'REVISION_REQUESTED' ? 'Changes asked for · ' : '';
        return {
          tone: late ? 'signal' : 'accent',
          timerLabel: c.kind === 'overdue' ? 'OVERDUE BY' : c.kind === 'working' ? 'WORKING FOR' : 'TIME LEFT',
          timer: <Ticking text={(at) => clockBig(clockAt(at))} />,
          title:
            c.kind === 'overdue' || c.kind === 'left'
              ? `${changes}${c.kind === 'overdue' ? 'Was due' : 'Submit by'} ${whenText(c.due)}`
              : `${changes}No fixed deadline`,
        };
      }
      if (status === 'REVISION_REQUESTED')
        return { tone: late ? 'signal' : 'accent', icon: 'repeat', title: 'Sent back for changes', body: <>The clock runs again: {clock}. You’ll be notified when they send the work.</> };
      return {
        tone: late ? 'signal' : 'accent',
        icon: 'clock',
        title: late ? 'Past the deadline' : 'Work is underway',
        body: <>{clock}. The worker is on it. You’ll be notified when they send the work.</>,
      };
    }
    if (!funded) {
      const wait = payWait(task);
      if (worker)
        return {
          tone: 'gold',
          icon: 'clock',
          title: wait === 'upi' ? 'Waiting for your UPI or bank' : wait === 'checking' ? 'Your UPI or bank is being checked' : wait === 'confirming' ? 'Payment being confirmed' : 'Waiting on payment',
        };
      // Not the customer's turn: the worker's UPI is missing, or an accepted invite is being collected.
      if (wait && wait !== 'pay') return { tone: 'gold', icon: 'clock', title: statusBadge(task).label, body: posterHint(task, { offers: 0, name: null, now })?.text };
      return { tone: 'signal', icon: 'card', title: 'Waiting for your payment', body: hunt ? 'Pay to open the find.' : 'Pay so the worker can start.' };
    }
    if (hunt) return { tone: 'accent', icon: 'lock', title: worker ? 'Your find is paid for' : 'Your find is ready to open' };
    // Paid, not started. Not "Payment held safely" (the Progress step says it), not the due date (the Deadline card
    // has it) and not that the name shows when the task starts (the person card says it).
    return { tone: 'accent', icon: 'lock', title: worker ? 'Ready to start' : 'Waiting for the worker to start' };
  })();

  // The page header row on phones and tablets (the system header carries it on the apps, the page header on a desktop).
  const headerRow =
    desktopHeader !== undefined ? (
      desktopHeader
    ) : (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <BackButton onBack={back} title={task.title} right={detailsButton} />
        {systemHeader ? null : (
          <>
            <RNText style={tx('700', 17, t.colors.ink, { flex: 1 })} numberOfLines={1}>{task.title}</RNText>
            {detailsButton}
          </>
        )}
      </View>
    );

  // The other person: named once work starts (the privacy rule), chat open from the hire on.
  const rating = other && startedAt ? (worker ? { avg: other.poster_rating_avg, n: other.poster_rating_count } : { avg: other.worker_rating_avg, n: other.worker_rating_count }) : null;
  const personCard = (
    <View style={{ ...card, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      {/* The other person in their own side's colour (V08a): the customer jade on the worker's page, the worker blue on the customer's. */}
      <View>
        <PersonFace role={worker ? 'poster' : 'worker'} name={startedAt ? (other?.display_name ?? '?') : '?'} />
        {other ? <AvatarPresence lastSeen={other.last_seen_at} ring={t.colors.surface} /> : null}
      </View>
      <View style={{ flex: 1 }}>
        <RNText style={tx('700', 15, t.colors.ink)} numberOfLines={1}>{otherName}</RNText>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 1 }}>
          {other ? <PresenceLabel lastSeen={other.last_seen_at} /> : null}
          {rating && rating.n > 0 ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }} accessibilityLabel={`Rated ${rating.avg.toFixed(1)} from ${rating.n} ${rating.n === 1 ? 'review' : 'reviews'}`}>
              <Icon name="star" size={11} color={t.colors.gold} />
              <RNText style={tx('600', 11, t.colors.muted)}>
                {rating.avg.toFixed(1)} ({rating.n})
              </RNText>
            </View>
          ) : null}
        </View>
      </View>
      <Pressy onPress={() => go('chat', { taskId: task.id })} label="Chat" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: t.colors.line, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14 }}>
        <Icon name="chat" size={14} color={t.colors.accentDeep} />
        <RNText style={tx('700', 13, t.colors.accentDeep)}>Chat</RNText>
      </Pressy>
    </View>
  );

  // The report card under the banner (V07, the same card the customer sees): open now, or decided with a report row.
  const reportCard =
    worker && (disputed || (report && WORKER_REPORT_STATUSES.includes(status ?? ''))) ? (
      <ReportCard
        role="worker"
        status={status ?? 'DISPUTED'}
        report={report}
        otherName={other?.display_name?.trim() || 'the customer'}
        // The money card below already shows what the worker earns and that it is on hold.
        heldText={null}
        // The full Proof of work card is further down once the work was sent: then the report card has no proof row.
        proof={proof && (doneAt || finished) ? undefined : proof ? { summary: proof.summary, files: Array.isArray(proof.files) ? proof.files.length : 0, at: proof.created_at } : null}
        onAddInfo={() => go('contact', { taskId: task.id, taskTitle: task.title, topic: 'task' })}
        style={{ marginTop: 12 }}
      />
    ) : null;
  // Paid and not started: the real swipe is on its own screen.
  const startButton =
    hunt ? (
      // The payment opens the find by itself; this is for the rare time it did not.
      !worker && status === 'LOCKED' && funded ? <PrimaryAction label="Open the find" busy={busy} onPress={() => void openFind()} /> : null
    ) : onJob && status === 'LOCKED' && funded ? (
      <PrimaryAction label="Swipe to start" onPress={() => go('swipe', { taskId: task.id, title: task.title, priceMinor: offerMinor, escrowMinor })} />
    ) : null;
  // An open report: the report card replaces the banner, which said the same (reported, TaskDrop reviewing, on hold).
  const bannerView = (
    <>
      {disputed && reportCard ? null : <StatusBanner {...banner} />}
      {startButton}
      {reportCard}
    </>
  );

  // Either side can raise a problem while the job is under way; it freezes the payment for the team to decide.
  // A job the poster's worker has only just started (no proof yet) is the poster's to cancel, not report (lib/taskRights).
  const canReport = canReportTask(worker ? 'worker' : 'poster', task, now);
  // Late work: the customer can move the agreed date (the late notice says so).
  const moreTimeLink =
    !worker && late && canGiveMoreTime(task) ? (
      <Pressable
        onPress={() => setMoreTime(true)}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel="Give more time"
        style={{ alignSelf: 'center', marginTop: 10, padding: 8 }}
      >
        <RNText style={tx('700', 13, t.colors.accentDeep)}>Give more time</RNText>
      </Pressable>
    ) : null;
  // Changes were asked, and the customer is happy with the work after all.
  const approveAsIs =
    !worker && status === 'REVISION_REQUESTED' ? (
      <Pressable onPress={() => setConfirmingRelease(true)} disabled={busy} accessibilityRole="button" style={{ alignSelf: 'center', marginTop: 10, padding: 8 }}>
        <RNText style={tx('700', 13, t.colors.accentDeep)}>Approve as it is</RNText>
      </Pressable>
    ) : null;
  // The worker's way out until the work is sent; after that a problem is reported instead.
  const leaveLink =
    onJob && (status === 'LOCKED' || status === 'TASK_STARTED' || status === 'OVERDUE') ? (
      <Pressable onPress={() => setLeaving(true)} disabled={busy} accessibilityRole="button" style={{ alignSelf: 'center', marginTop: 10, padding: 8 }}>
        <RNText style={tx('700', 13, t.colors.muted)}>{LEAVE_LABEL}</RNText>
      </Pressable>
    ) : null;

  const reportLink = (
    <Pressable
      onPress={() => setReporting(true)}
      accessibilityRole="button"
      accessibilityLabel="Report a problem"
      style={{ alignSelf: 'center', marginTop: 10, padding: 8 }}
    >
      <RNText style={tx('700', 13, t.colors.signalDeep)}>Report a problem</RNText>
    </Pressable>
  );

  // The poster's three answers to sent work.
  const reviewing = !worker && status === 'WORK_DONE';
  const reviewActions = reviewing ? (
    <>
      <PrimaryAction label="Approve and release payment" busy={busy} onPress={() => setConfirmingRelease(true)} />
      {changing ? (
        <View style={{ marginTop: 12, gap: 8 }}>
          <Field
            label="What should they change?"
            value={changeNote}
            onChangeText={setChangeNote}
            multiline
            maxLength={2000}
            placeholder="E.g. the left corner still has paint on it"
          />
          <PrimaryAction label="Send back for changes" busy={busy} onPress={() => setAsking('changes')} />
          <Pressable onPress={() => setChanging(false)} disabled={busy} accessibilityRole="button" style={{ alignSelf: 'center', padding: 4 }}>
            <RNText style={tx('700', 13, t.colors.muted)}>Not now</RNText>
          </Pressable>
        </View>
      ) : hunt ? null : (
        <Pressable onPress={() => setChanging(true)} disabled={busy} accessibilityRole="button" style={{ alignSelf: 'center', marginTop: 12, padding: 4 }}>
          <RNText style={tx('700', 13, t.colors.accentDeep)}>Ask for changes</RNText>
        </Pressable>
      )}
      {canReport ? reportLink : null}
    </>
  ) : worker && finished ? (
    // The worker rates the customer too (submit_review takes it); there was no way to reach it from here (sweep 2 Dec).
    <PrimaryAction
      label="Rate the customer"
      onPress={() => go('review', { title: task.title ?? '', taskId: task.id, price: formatINR(splitPaid ? earnsMinor : offerMinor), side: 'earn' })}
    />
  ) : null;

  // Proof of work, once sent: both sides see it; the poster answers it right under the files.
  const proofShown = Boolean(proof && (doneAt || finished));
  const findPin = hunt && proof ? pinInProof(proof.summary) : null;
  const proofCard =
    proof && proofShown ? (
      <View style={card}>
        <Caption>{hunt ? 'The find' : 'Proof of work'}</Caption>
        <RNText style={tx('400', 14, t.colors.ink, { marginTop: 8, lineHeight: 21 })}>{hunt ? proof.summary.replace('Hunt find: ', '') : proof.summary}</RNText>
        {findPin ? (
          <Pressable
            onPress={() => void Linking.openURL(pinLink(findPin.lat, findPin.lng))}
            accessibilityRole="link"
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, alignSelf: 'flex-start' }}
          >
            <Icon name="pin" size={14} color={t.colors.accentDeep} />
            <RNText style={tx('700', 13, t.colors.accentDeep)}>Open the pin in maps</RNText>
          </Pressable>
        ) : null}
        {proof.files.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>{proof.files.map((f) => fileTile(f))}</View>
        ) : null}
        <RNText style={tx('400', 11, t.colors.muted, { marginTop: 10 })}>Sent {when(proof.created_at)}</RNText>
        {reviewActions}
      </View>
    ) : reviewActions ? (
      <View style={card}>{reviewActions}</View>
    ) : null;

  // Proof sent before changes were asked: under the current proof once the work is in again, or all of it while
  // the changes are being made. Both sides keep it as the job's history. A job never sent back has none.
  const rr = task.revision_requested_at;
  const history = !rr ? [] : proofShown ? proofsBefore(proofs.slice(1), rr) : status === 'REVISION_REQUESTED' ? proofsBefore(proofs, rr) : [];
  const historyCard = history.length ? (
    <View style={card}>
      <Caption>{history.length === 1 ? 'Earlier proof' : `Earlier proof · ${history.length}`}</Caption>
      {history.slice(0, 5).map((p, i) => (
        <View key={p.id} style={i > 0 ? { marginTop: 14, paddingTop: 14, borderTopWidth: 1, borderTopColor: t.colors.line } : { marginTop: 10 }}>
          <RNText style={tx('400', 13, t.colors.ink, { lineHeight: 19 })} numberOfLines={6}>
            {p.summary}
          </RNText>
          {p.files.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>{p.files.map((f) => fileTile(f))}</View> : null}
          <RNText style={tx('400', 11, t.colors.muted, { marginTop: 8 })}>Sent {when(p.created_at)}</RNText>
        </View>
      ))}
    </View>
  ) : null;

  return { ...s, fileTile, card, banner, headerRow, rating, personCard, reportCard, startButton, bannerView, canReport, moreTimeLink, approveAsIs, leaveLink, reportLink, reviewing, reviewActions, proofShown, findPin, proofCard, rr, history, historyCard };
}
