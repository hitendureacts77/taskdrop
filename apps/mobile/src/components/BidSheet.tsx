import { useEffect, useRef, useState } from 'react';
import { View, Text as RNText, ActivityIndicator } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { useActions } from '../providers/AppStateProvider';
import { useAuth } from '../providers/AuthProvider';
import { isNeedsAccount, needAccount, useAccountHold } from '../lib/guest';
import { noteFirstAction } from '../lib/appPrompt';
import { canQuoteOn, getMoneyMode, getMyBid, placeBid, updateBid, type Bid, type Task } from '../data/api';
import { MAX_PRICE_INR, MIN_PRICE_INR, maxPriceNote } from '../lib/limits';
import { maskContacts } from '../lib/mask';
import { reportError } from '../lib/errors';
import { DateTimeSheet } from './DateTimeSheet';
import { BottomSheet, Field, PointList, PrimaryButton, rupees } from './kit';
import { formatINR } from './ui';
import { EDIT_ENDS_INVITE, NO_PAYEE_POINT, offerPoints } from '../lib/consequences';
import { useFees } from '../lib/useFees';
import { offerSentWords, type AutoHire } from '../lib/offerWords';
import { Icon } from './Icon';
import { SafetyCardSheet } from './SafetyCardSheet';
import { markSafetyCardSeen, needsSafetyCard } from '../lib/safetyCard';
import { tx } from './primitives';
import { unitLine } from '../lib/priceUnit';
import { OFFER_COPY, isDuplicateOfferError } from '../lib/offerState';
import { noteMyOffer } from '../lib/useMyOffers';
import { wholeDigits, wholeText } from '../lib/rupeeInput';
import { needsPayoutAsk } from '../lib/payoutAsk';
import { NO_TIME_GIVEN_MINUTES } from '../lib/hoursLabel';
import { OfferTimingPicker } from './OfferTimingPicker';
import { REASON_LINE, initialTiming, timingFields, timingFromOffer, type OfferTiming } from '../lib/offerTiming';

const HOURS_LINE = /^Estimated time: ([\d.]+) hours?$/m;
const DATE_LINE = /^Can deliver by: (.+)$/m;

/** Split a stored quote message back into its parts, for editing. */
function parseMessage(message: string | null): { pitch: string; hours: string; dateLabel: string | null } {
  const text = message ?? '';
  const hours = HOURS_LINE.exec(text)?.[1] ?? '';
  const dateLabel = DATE_LINE.exec(text)?.[1] ?? null;
  const pitch = text.replace(HOURS_LINE, '').replace(DATE_LINE, '').replace(REASON_LINE, '').trim();
  return { pitch, hours, dateLabel };
}

/** A task with no fixed date, posted that way or its date passed (plan 1.19 J and K). */
function taskHasNoDate(task: Pick<Task, 'status' | 'due_at'>): boolean {
  return task.status === 'OPEN' && (!task.due_at || Date.parse(task.due_at) <= Date.now());
}

/**
 * Quoting on a request: your price (required), why you (required), and
 * optionally how long it takes and when you can deliver.
 *
 * A worker who already quoted gets their quote back to change -- a better
 * price, a clearer pitch -- until the poster accepts it. Phone numbers, emails
 * and handles are hidden as they are typed: contact happens in TaskDrop's
 * chat once someone is hired.
 */
export function BidSheet({
  task,
  visible,
  onClose,
  onPlaced,
  quietSent = false,
  inviteLive = false,
}: {
  task: Task | null;
  visible: boolean;
  onClose: () => void;
  /** Called after an offer is sent or edited; `created` is a new offer (not an edit), with what the server answered. */
  onPlaced?: (info?: { created: boolean; priceMinor: number; counter: boolean; autoHire?: AutoHire }) => void;
  /** The caller shows its own "Offer sent" sheet, so no toast for a new offer. */
  quietSent?: boolean;
  /** This worker has a live invite for the task: changing the price or the date ends it. */
  inviteLive?: boolean;
}) {
  const t = useTheme();
  const { commission } = useFees();
  const { flash, celebrate } = useActions();
  const { userId, guest } = useAuth();
  // A guest's half-written offer survives the sign-up: the effect below must not wipe it when the account appears.
  const keepFields = useRef(false);
  // Steps aside while the account pop-up, or the sign-in page it opened, is showing.
  const held = useAccountHold();
  const submitRef = useRef<() => Promise<void>>(async () => {});
  // Whether this sheet is still on screen when a guest's new account is ready to send the offer.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [pitch, setPitch] = useState('');
  const [masked, setMasked] = useState(false);
  const [price, setPrice] = useState('');
  const [hours, setHours] = useState('');
  // When the worker can finish (plan 1.19 J, 26 Nov): a date or hours on a no-date task, or more time on a dated one.
  const [timing, setTiming] = useState<OfferTiming>(() => initialTiming(true));
  const [savedDateLabel, setSavedDateLabel] = useState<string | null>(null);
  const [showDate, setShowDate] = useState(false);
  const [existing, setExisting] = useState<Bid | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const sendingRef = useRef(false);
  // No UPI or bank yet: the offer can still be sent, and the sheet says the customer can pay only after it is added.
  const [noPayee, setNoPayee] = useState(false);
  useEffect(() => {
    if (!visible || !userId) return;
    let live = true;
    void getMoneyMode()
      .then((mode) => live && setNoPayee(needsPayoutAsk(mode, false)))
      .catch(() => live && setNoPayee(false));
    return () => {
      live = false;
    };
  }, [visible, userId]);
  // "Staying safe on a job", once before a person's first offer on an in-person job (plan 4.9).
  const [safetyOpen, setSafetyOpen] = useState(false);

  useEffect(() => {
    if (!visible) keepFields.current = false;
    if (!visible || !task || !userId) return;
    if (keepFields.current) {
      keepFields.current = false;
      return;
    }
    setPitch('');
    setMasked(false);
    setPrice('');
    setHours('');
    setTiming(initialTiming(taskHasNoDate(task)));
    setSavedDateLabel(null);
    setExisting(null);
    setBlocked(null);
    setLoading(true);
    let alive = true;
    void (async () => {
      try {
        const mine = await getMyBid(task.id, userId);
        if (!alive) return;
        if (mine) {
          // Once the poster has locked a worker, this offer is final. Don't open
          // an edit form that can only refuse: say so and close.
          if (mine.is_locked || task.status !== 'OPEN') {
            flash(
              mine.is_locked
                ? 'The customer accepted this offer, so it can no longer be changed'
                : 'The customer has already chosen a worker for this task',
            );
            onClose();
            return;
          }
          setExisting(mine);
          const parsed = parseMessage(mine.message);
          setPitch(parsed.pitch);
          setHours(parsed.hours);
          // The finish date or hours the offer carries (migration 216); older offers only have a date in the message.
          setTiming(timingFromOffer(mine, taskHasNoDate(task)));
          if (!mine.proposed_due_at) setSavedDateLabel(parsed.dateLabel);
          setPrice(String(Math.round(mine.price_minor / 100)));
          return;
        }
        const verdict = await canQuoteOn(task.id, userId);
        if (alive && !verdict.allowed) setBlocked(verdict.reason);
      } catch (e) {
        // Could not check for an earlier offer: treat the job as open (the server still refuses a repeat), and say so.
        reportError(e, 'bid-sheet');
        if (alive) flash('Could not check your earlier offers. You can still send one.');
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [visible, task, userId]);

  if (!task) return null;
  const budget = Math.round(task.benchmark_minor / 100);
  const asked = Number(wholeDigits(price));
  const priceError =
    price.trim() && (!Number.isFinite(asked) || asked < MIN_PRICE_INR)
      ? `Enter at least ₹${MIN_PRICE_INR}`
      : asked > MAX_PRICE_INR
        ? maxPriceNote()
        : null;
  // No fixed date (posted that way, or its date passed, plan 1.19 J and K): ask when the worker can finish.
  // Optional; on acceptance the task takes this date (migration 216).
  const noDate = taskHasNoDate(task);
  const ready = !blocked && pitch.trim().length >= 10 && price.trim() !== '' && !priceError;
  const auto = !existing && task.assignment_mode === 'auto' && asked > 0 && asked <= budget;
  // A price other than the customer's budget is a counteroffer, and says so.
  const countering = !existing && price.trim() !== '' && asked > 0 && asked !== budget;

  const onPitch = (v: string) => {
    const out = maskContacts(v);
    if (out.masked) setMasked(true);
    setPitch(out.text);
  };

  const submit = async (safetySeen = false) => {
    if (guest) {
      if (!price.trim()) return flash('Enter your price');
      if (pitch.trim().length < 10) return flash('Tell the customer a little about why you are a good fit');
      keepFields.current = true;
      return needAccount('offer', () =>
        alive.current ? submitRef.current() : flash('Your account is ready. Open the task again to send your offer.'),
      );
    }
    if (!userId) return flash('Sign in to send an offer');
    if (!price.trim()) return flash('Enter your price');
    if (pitch.trim().length < 10) return flash('Tell the customer a little about why you are a good fit');
    const timed = timingFields(timing, noDate ? null : task.due_at, Date.now(), existing?.proposed_due_at);
    if ('error' in timed) return flash(timed.error);
    // A job with a place is in person; one without is remote.
    if (!existing && task.loc_lat !== null && !safetySeen) {
      let needsCard: boolean;
      try {
        needsCard = await needsSafetyCard(userId);
      } catch (e) {
        reportError(e, 'bid-sheet');
        return flash('Could not send your offer just now. Please try again.');
      }
      if (needsCard) {
        setSafetyOpen(true);
        return;
      }
    }
    // A ref, not only `busy`: a second tap before the next render sent a second offer, which came back as
    // "already sent" over the success message (sweep 2 Dec).
    if (sendingRef.current) return;
    sendingRef.current = true;
    setBusy(true);
    try {
      // A dated task keeps the optional hours estimate; a no-date task says hours through the picker.
      const h = noDate ? NaN : Number(hours);
      const lines = [maskContacts(pitch.trim()).text];
      if (Number.isFinite(h) && h > 0) lines.push(`Estimated time: ${h} hour${h === 1 ? '' : 's'}`);
      lines.push(...timed.lines);
      // An older offer's date that only lives in its message stays, unless a new date replaces it.
      if (!timed.proposedDueAt && savedDateLabel) lines.push(`Can deliver by: ${savedDateLabel}`);
      const fields = {
        priceMinor: Math.round(asked * 100),
        timeLimitMinutes:
          timed.timeLimitMinutes ?? (Number.isFinite(h) && h > 0 ? Math.round(h * 60) : (existing?.time_limit_minutes ?? NO_TIME_GIVEN_MINUTES)),
        message: lines.join('\n'),
        proposedDueAt: timed.proposedDueAt,
      };
      let created: { created: boolean; priceMinor: number; counter: boolean; autoHire?: AutoHire } | null = null;
      if (existing) {
        await updateBid(existing.id, fields);
        onClose();
        celebrate(`Offer updated · ${rupees(asked)}`);
      } else {
        const bid = await placeBid({ taskId: task.id, workerId: userId, ...fields, mayHire: auto });
        noteMyOffer(userId, task.id);
        // Web on Android: the one-time "get alerts when they reply" sheet comes right after the first offer.
        noteFirstAction();
        onClose();
        if (!quietSent) celebrate(offerSentWords(`${countering ? 'Counteroffer' : 'Offer'} sent · ${rupees(asked)}`, bid.autoHire));
        created = { created: true, priceMinor: fields.priceMinor, counter: Boolean(countering), autoHire: bid.autoHire };
      }
      onPlaced?.(created ?? { created: false, priceMinor: fields.priceMinor, counter: false });
    } catch (e) {
      if (isNeedsAccount(e)) return;
      if (isDuplicateOfferError(e) && !existing) {
        // One offer per task: this person already sent one (another phone, or before signing up). Open it as an edit.
        const mine = await getMyBid(task.id, userId).catch(() => null);
        if (mine && !mine.is_locked) {
          noteMyOffer(userId, task.id);
          setExisting(mine);
          flash('You already sent an offer for this task. We opened it as an edit. Tap Save changes.');
          return;
        }
      }
      flash(e instanceof Error ? e.message : 'Could not send your offer');
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  };
  submitRef.current = () => submit();

  return (
    <>
      <BottomSheet
        visible={visible && !showDate && !safetyOpen && !held}
        onClose={onClose}
        title={existing ? 'Edit your offer' : countering ? 'Send a counteroffer' : 'Send an offer'}
        subtitle={task.title}
        footer={
          <PrimaryButton
            label={existing ? 'Save changes' : auto ? 'Take this task' : countering ? 'Send a counteroffer' : 'Send offer'}
            onPress={() => void submit()}
            busy={busy}
            disabled={!ready}
            disabledReason={
              loading || ready
                ? undefined
                : price.trim() === '' || priceError
                  ? 'Add your price to send an offer'
                  : 'Add a short note, at least 10 letters'
            }
          />
        }
      >
        {loading ? (
          <ActivityIndicator color={t.colors.accent} style={{ marginVertical: 30 }} />
        ) : (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <RNText style={tx('600', 13, t.colors.muted)}>Customer’s budget</RNText>
              <RNText style={tx('800', 14, t.colors.accentDeep)}>{rupees(budget)}</RNText>
              {unitLine(task) ? <RNText style={tx('600', 12, t.colors.muted, { fontVariant: ['tabular-nums'] })}>{`(${unitLine(task)})`}</RNText> : null}
              {existing ? (
                <RNText style={tx('600', 12, t.colors.purpleDeep, { marginLeft: 'auto' })}>
                  Sent · {rupees(existing.price_minor / 100)}
                </RNText>
              ) : null}
            </View>

            {!blocked ? (
              <RNText style={tx('500', 12, t.colors.muted, { marginTop: 8, lineHeight: 17 })}>
                {existing ? OFFER_COPY.edit.note : OFFER_COPY.send.note}
              </RNText>
            ) : null}

            {blocked ? (
              <View style={{ marginTop: 12, backgroundColor: t.colors.signalSoft, borderRadius: 10, padding: 12 }}>
                <RNText style={tx('600', 13, t.colors.signalDeep)}>{blocked}</RNText>
              </View>
            ) : null}

            <Field
              label="Your price (₹)"
              style={{ marginTop: 16 }}
              value={price}
              onChangeText={(v) => setPrice(wholeText(v, 7))}
              keyboardType="number-pad"
              inputMode="numeric"
              placeholder={`E.g. ${budget}`}
              left={<RNText style={tx('700', 15, t.colors.muted)}>₹</RNText>}
              error={priceError}
              hint="Offer what the task is worth to you. A price different from the budget is sent as a counteroffer."
              editable={!blocked}
            />

            <Field
              label="Why you"
              style={{ marginTop: 14 }}
              value={pitch}
              onChangeText={onPitch}
              multiline
              maxLength={800}
              placeholder="Your experience with tasks like this, and how you’ll do it"
              editable={!blocked}
            />
            {/* Other workers see the offers on an open task (V08b, migration 324): never this note. */}
            <RNText style={tx('500', 12, t.colors.muted, { marginTop: 6, lineHeight: 17 })}>
              Other workers can see your name, rating and price. Your message goes only to the customer.
            </RNText>
            {masked ? (
              <View style={{ flexDirection: 'row', gap: 6, marginTop: 8, alignItems: 'flex-start' }}>
                <Icon name="shield" size={14} color={t.colors.goldInk} />
                <RNText style={tx('500', 12, t.colors.goldInk, { flex: 1, lineHeight: 17 })}>
                  Phone numbers and contact details are hidden. You can share them in chat once you’re hired.
                </RNText>
              </View>
            ) : null}

            {noDate ? null : (
              <Field
                label="Hours it takes (optional)"
                style={{ marginTop: 14 }}
                value={hours}
                onChangeText={(v) => setHours(v.replace(/[^0-9.]/g, '').slice(0, 5))}
                keyboardType="decimal-pad"
                placeholder="—"
                editable={!blocked}
              />
            )}
            <View style={{ marginTop: 16 }}>
              <OfferTimingPicker
                noDate={noDate}
                taskDueAt={noDate ? null : task.due_at}
                value={timing}
                onChange={(next) => {
                  if (next.finishBy !== timing.finishBy || next.mode !== timing.mode) setSavedDateLabel(null);
                  setTiming(next);
                }}
                onPickDate={() => setShowDate(true)}
                editable={!blocked}
              />
              {savedDateLabel && !timing.finishBy ? (
                <RNText style={tx('500', 12, t.colors.muted, { marginTop: 6 })}>Your earlier offer said: can deliver by {savedDateLabel}</RNText>
              ) : null}
            </View>

            {/* The sheet is the confirm step, so what sending means is said here (plan 1.40 A). */}
            {!blocked && asked > 0 ? (
              <PointList
                points={[
                  ...offerPoints({ net: formatINR(Math.round(asked * 100 * (1 - commission))), commission, auto }),
                  ...(noPayee ? [NO_PAYEE_POINT] : []),
                  ...(existing && inviteLive ? [EDIT_ENDS_INVITE] : []),
                ]}
                color={t.colors.accentDeep}
                style={{ marginTop: 14, backgroundColor: t.colors.accentSoft, borderRadius: 10, padding: 12 }}
              />
            ) : null}
          </>
        )}
      </BottomSheet>
      <SafetyCardSheet
        visible={visible && safetyOpen}
        doneLabel="Got it, send my offer"
        onClose={() => setSafetyOpen(false)}
        onDone={() => {
          setSafetyOpen(false);
          if (userId) void markSafetyCardSeen(userId);
          void submit(true);
        }}
      />
      <DateTimeSheet
        visible={visible && showDate}
        initial={timing.finishBy ?? undefined}
        title="When can you finish it?"
        subtitle={timing.mode === 'more' ? 'Pick a date after the customer’s date. They see it on your offer.' : 'The customer sees this on your offer.'}
        confirmLabel="Set finish date"
        onCancel={() => setShowDate(false)}
        onConfirm={(d) => {
          setTiming({ ...timing, finishBy: d });
          setSavedDateLabel(null);
          setShowDate(false);
        }}
      />
    </>
  );
}
