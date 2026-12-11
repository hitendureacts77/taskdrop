import { useEffect, useMemo, useRef } from 'react';
import { rupees } from '../../components/kit';
import { countShort, isCounted, perShort, postedPrice } from '../../lib/priceUnit';
import { MIN_PRICE_INR, priceState } from '../../lib/limits';
import { posterServiceFee } from '@taskdrop/rules';
import { type PosterOptions } from '../../components/PosterOptionsStep';
import { needsFor } from '../../lib/hunt';
import { looksLikePlaceQuestion, optionAllowed, suggestOptions, withoutSwitchedOff } from '../../lib/posterOptions';
import { findContactIssue } from '../../lib/mask';
import { useFees } from '../../lib/useFees';
import { askBrief, briefToDescription, dueFor } from '../../lib/taskBrief';
import { placeMissing } from '../../lib/postWizard';
import { MILESTONE_PLANS, TOP_UP_STOPS } from './constants';
import type { CtxC } from './useAiPostFlow';

export function useAiPostPrice(s: CtxC) {
  const { flash, phase, prompt, brief, setBrief, title, description, setDescription, category, style, whenKey, setWhenKey, customDue, priceUnit, priceQty, budget, topUpStop, split, mode, setAssign, place, remote, setRemote, features, opts, setOpts, regulars, liveAnswerDismissed, liveAnswers, fromAsk } = s;
  // An open task (plan 1.19 K) posts with no date; `due` stays a date so the date sheet has a start.
  const openEnded = whenKey === 'open';
  const due = useMemo(
    () => (whenKey === 'custom' ? (customDue ?? dueFor('week')) : whenKey === 'open' ? dueFor('week') : dueFor(whenKey)),
    [whenKey, customDue],
  );

  const promptIssue = findContactIssue(prompt);
  const titleIssue = findContactIssue(title);
  const descIssue = findContactIssue(description);
  const canLeaveBrief = title.trim().length >= 4 && description.trim().length >= 10 && !titleIssue && !descIssue;
  const topUpPct = TOP_UP_STOPS[topUpStop] ?? 0;
  // Priced per hour, day or month (owner, 2 Dec 2026): `budget` is then the rate and the price is the rate
  // times the count. What is posted is the poster's own amount plus the top-up; offers, the held money and
  // auto-hire all use that total.
  const counted = isCounted(priceUnit);
  const qtyNeeded = counted && priceQty === null;
  const { rate: postedRate, total: price } = postedPrice({ unit: priceUnit, rate: budget, qty: priceQty, topUpPct });
  // The poster's own total, before the top-up.
  const baseTotal = (budget ?? 0) * (counted ? (priceQty ?? 0) : 1);
  // The own total must reach the smallest price, and what is posted (top-up included) must stay under the most (B90).
  // At a place, with no place set: Continue and Post stay off (B91).
  const noPlace = placeMissing(remote, place);
  const budgetLow = !qtyNeeded && priceState(baseTotal) === 'low';
  const budgetHigh = priceState(price) === 'high';
  const budgetOk = (budget ?? 0) > 0 && !qtyNeeded && baseTotal >= MIN_PRICE_INR && !budgetHigh;
  /** "₹600 · ₹200/hr × 3 hrs" for a counted price; the total alone for a whole task. */
  const priceWords = isCounted(priceUnit) && priceQty ?`${rupees(price)} · ${rupees(postedRate)}${perShort(priceUnit)} × ${countShort(priceUnit, priceQty)}` : rupees(price);
  const fees = useFees();
  // Fee and held total are worked out in paise, the way the server does it.
  const feeMinor = posterServiceFee(price * 100, fees.posterFee);

  const milestones = useMemo(() => MILESTONE_PLANS[split] ?? [], [split]);

  // What an auto-hire must have ready: the budget plus the service fee, since
  // an offer at the full budget is accepted and paid for at once. A crew is
  // that for every helper's share.
  const crewSize = opts.crewSize >= 2 ? opts.crewSize : 1;

  // The people hired before, the one who did this kind of job first.
  const orderedRegulars = useMemo(
    () => [...regulars].sort((x, y) => Number(y.categories.includes(category)) - Number(x.categories.includes(category))),
    [regulars, category],
  );
  const suggestions = useMemo(
    () => suggestOptions({ text: `${prompt} ${title}`, whenNow: whenKey === 'now', remote }).filter((s) => optionAllowed(s.key, features)),
    [prompt, title, whenKey, remote, features],
  );
  // A switch turned off while the post is half filled (or in a restored draft): just drop that option.
  useEffect(() => {
    setOpts((o) => withoutSwitchedOff(o, features));
  }, [features, setOpts]);

  /**
   * Flash Drop rides on Auto-hire, so switching it on switches that on too,
   * and switching it off puts back how the poster had chosen to hire.
   */
  const modeBeforeFlash = useRef<'bids' | 'auto' | null>(null);
  const undoFlashMode = () => {
    if (modeBeforeFlash.current) setAssign(modeBeforeFlash.current);
    modeBeforeFlash.current = null;
  };
  /** A Hunt switched on or off after the post was written: text the poster has not touched follows it. */
  const huntText = (hunt: boolean) => {
    if (!brief || hunt === (opts.hunt !== null) || description !== briefToDescription(brief)) return;
    const b = askBrief(prompt.trim(), liveAnswers(), style, hunt);
    setBrief({ ...brief, summary: b.summary, bullets: b.bullets });
    setDescription(briefToDescription(b));
  };
  const changeOptions = (next: PosterOptions) => {
    huntText(next.hunt !== null);
    // A Hunt takes finds, not offers, so it never uses Auto-hire.
    if (next.hunt && !opts.hunt && mode === 'auto') {
      modeBeforeFlash.current = null;
      setAssign('bids');
    }
    if (next.flash && !opts.flash) {
      modeBeforeFlash.current = mode;
      setAssign('auto');
    }
    if (!next.flash && opts.flash) undoFlashMode();
    setOpts(next);
  };
  /** Choosing See offers ends Flash Drop, which needs Auto-hire. */
  const chooseMode = (next: 'bids' | 'auto') => {
    modeBeforeFlash.current = null;
    setAssign(next);
    if (next === 'bids' && opts.flash) {
      setOpts((o) => ({ ...o, flash: false }));
      flash('Flash Drop is off: it needs Auto-hire');
    }
    if (next === 'auto' && opts.hunt) {
      huntText(false);
      setOpts((o) => ({ ...o, hunt: null }));
      flash('Hunt is off: a Hunt takes finds, not offers');
    }
  };

  // Work done remotely cannot use the options tied to a place.
  useEffect(() => {
    if (!remote) return;
    undoFlashMode();
    // A Hunt works online too; only its pin goes.
    setOpts((o) => ({
      ...o,
      flash: false,
      liveAnswer: false,
      crewSize: 0,
      wantPhotos: false,
      photosPublic: false,
      hunt: o.hunt ? { ...o.hunt, needs: needsFor(o.hunt.needs, true) } : null,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- undoFlashMode only reads a ref and a state setter
  }, [remote]);

  const offerLiveAnswer = phase === 'what' && liveAnswerDismissed !== prompt.trim() && !opts.liveAnswer && !opts.hunt && looksLikePlaceQuestion(prompt);
  const useLiveAnswer = () => {
    setOpts((o) => ({ ...o, liveAnswer: true, crewSize: 0 }));
    setRemote(false);
    setWhenKey('now');
    fromAsk();
  };

  return { ...s, openEnded, due, promptIssue, titleIssue, descIssue, canLeaveBrief, topUpPct, counted, qtyNeeded, postedRate, price, baseTotal, noPlace, budgetLow, budgetHigh, budgetOk, priceWords, fees, feeMinor, milestones, crewSize, orderedRegulars, suggestions, modeBeforeFlash, undoFlashMode, huntText, changeOptions, chooseMode, offerLiveAnswer, useLiveAnswer };
}

export type CtxD = ReturnType<typeof useAiPostPrice>;
