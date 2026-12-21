import { markDraftAiUsed } from '../../lib/drafts';
import { enhanceOutcome } from '../../lib/postAiOnce';
import { clockFromText, dueAtClock, whenFromText } from '../../lib/whenFromText';
import { priceFromText } from '../../lib/priceFromText';
import { aiWritePost, withAllDetails } from '../../lib/aiHelper';
import { askBrief, answersSayOnline, askQuestions, briefToDescription, linkedQuestions, type Answer, type WritingStyle } from '../../lib/taskBrief';
import { looksLikeGibberish } from '../../lib/gibberish';
import { PROMPT_MAX, promptTooLong } from '../../lib/postWizard';
import { askEnhanceAfterSignIn, saveWizard } from '../../lib/postWizardStore';
import { type Phase, ORDER, at } from './constants';
import type { CtxB } from './useAiPostKeep';

export function useAiPostFlow(s: CtxB) {
  const { flash, userId, guest, draftOwner, draftId, phase, setPhase, reached, prompt, questions, setQuestions, askedFor, setAskedFor, answers, setAnswers, setOtherOpen, brief, setBrief, writtenFrom, setWrittenFrom, aiBusy, setAiBusy, setByAi, aiUsed, setAiUsed, setAiUsedUp, setAiGone, beforeAi, setBeforeAi, aiReq, aiSending, title, setTitle, description, setDescription, presetCategory, category, setCategory, style, setStyle, whenKey, setWhenKey, customDue, setCustomDue, whenAuto, setWhenAuto, budget, setBudget, setRemote, posting, setGuestSheet, setGuestFor, opts, snapshot, cancelSave } = s;
  const setAnswer = (question: string, value: string) =>
    setAnswers((cur) => [...cur.filter((a) => a.question !== question), { question, answer: value }]);
  const answerOf = (question: string) => answers.find((a) => a.question === question)?.answer ?? '';
  // The questions as the earlier answers leave them, and only the answers that still apply to them.
  const shownQuestions = linkedQuestions(questions, answers);
  const liveAnswers = () =>
    answers.filter((a) => {
      if (!a.answer.trim()) return false;
      const q = shownQuestions.find((x) => x.question === a.question);
      if (!q) return false;
      const original = questions.find((x) => x.question === a.question);
      // An option an earlier answer took away no longer counts; a typed answer always does.
      return q.options.includes(a.answer) || !original?.options.includes(a.answer);
    });

  // ---------------------------------------------------------------- flow ---

  /** Forward from `from` -- or, when an earlier step was being changed, straight back to where they were. */
  const advance = (from: Phase) => {
    // Place and Extras are steps of their own again (owner, 28 Nov: keep all eight steps).
    // Going on from "Your post" while the AI still writes keeps the text as it is: nothing changes behind them.
    cancelEnhance();
    setPhase(ORDER[Math.max(at(from) + 1, reached)] ?? 'review');
  };

  /** "Review and post" (Price, Where, Options): straight to Review; the steps passed over keep what they hold. */
  const toReview = () => {
    if (posting) return;
    cancelEnhance();
    setPhase('review');
  };

  /** Reopen a finished step. Only ever backwards, and never while posting. */
  const reopen = (p: Phase) => {
    if (posting || at(p) > reached) return;
    cancelEnhance();
    setPhase(p);
  };

  /** One step back; Details is passed over when the request had no questions. */
  const stepBack = () => {
    cancelEnhance();
    let i = at(phase) - 1;
    if (ORDER[i] === 'picks' && questions.length === 0) i -= 1;
    const p = ORDER[i];
    if (p) setPhase(p);
  };

  const writeBrief = (with_: Answer[], nextStyle: WritingStyle = style) => {
    aiReq.current += 1;
    aiSending.current = false;
    setAiBusy(false);
    setByAi(false);
    setBeforeAi(null);
    const b = askBrief(prompt.trim(), with_, nextStyle, opts.hunt !== null);
    setBrief(b);
    setWrittenFrom(JSON.stringify([prompt.trim(), with_, nextStyle]));
    setTitle(b.title);
    setDescription(briefToDescription(b));
    // The rules' category, unless they found none and the post was opened with one (Send <worker> a task).
    setCategory(b.category === 'Other' && presetCategory ? presetCategory : b.category);
  };

  /**
   * "Enhance my post with AI": only when the person taps it, after the rules wrote the post, and once per post.
   * The AI gets the current text and the answers; every answer it leaves out is added back. Any "no" leaves the
   * text as it is and does not use up the one rewrite.
   */
  const enhance = () => {
    if (aiSending.current || aiBusy || aiUsed) return;
    if (!userId) {
      // A guest signs in on the sheet first (WhatsApp or Google); the rewrite then runs by itself. The steps are
      // kept first, so Google's round trip on the web brings the post back (one more tap there).
      if (!guest) return;
      cancelSave();
      const s = snapshot();
      if (s) void saveWizard(s);
      askEnhanceAfterSignIn();
      setGuestFor('enhance');
      setGuestSheet(true);
      return;
    }
    aiSending.current = true;
    // What "Back to my text" returns to: the text as it stood before the rewrite.
    const before = { title, description, category };
    const id = ++aiReq.current;
    setAiBusy(true);
    // On step 3, "Your post" (owner video, 4 Dec 2026; it was on Review before), in place: no scroll and no
    // skeleton, so nothing moves under a finger. The title and description show as they are, dimmed, until the
    // answer comes and lands in those same fields.
    const answers = liveAnswers();
    void aiWritePost({ prompt: prompt.trim() || title.trim(), answers, style, draft: { title, description } }).then((r) => {
      // Posted, an Edit tapped, or the screen closed meanwhile: the answer is dropped and nothing is used up.
      if (id !== aiReq.current) return;
      aiSending.current = false;
      setAiBusy(false);
      const out = enhanceOutcome(before, r, (newTitle, newText) => withAllDetails(newTitle, newText, answers));
      if (!out.applied) {
        if (out.usedUp) setAiUsedUp(true);
        if (out.gone) setAiGone(true);
        flash(out.message);
        return;
      }
      // Title and description only: the category the poster left is never touched by the AI.
      setBeforeAi({ title: before.title, description: before.description });
      setTitle(out.next.title);
      setDescription(out.next.description);
      setByAi(true);
      setAiUsed(true);
      if (draftOwner && draftId) void markDraftAiUsed(draftOwner, draftId);
    });
  };

  /** Stops waiting for the AI (Post, or an Edit, was tapped): the post stays as it is and nothing is used up. */
  const cancelEnhance = () => {
    if (!aiBusy && !aiSending.current) return;
    aiReq.current += 1;
    aiSending.current = false;
    setAiBusy(false);
  };

  /** "Back to my text": the post as it was before the AI touched it. Does not give the rewrite back. */
  const backToMyText = () => {
    if (!beforeAi) return;
    setTitle(beforeAi.title);
    setDescription(beforeAi.description);
    setByAi(false);
    setBeforeAi(null);
  };

  /** Ask -> Details. The questions are only asked again if the request changed. */
  const fromAsk = () => {
    const req = prompt.trim();
    if (req.length < 5) return flash('Tell us a bit more about what you need');
    if (promptTooLong(prompt)) return flash(`That is too long. Keep it under ${PROMPT_MAX} characters.`);
    if (looksLikeGibberish(req)) return flash('That doesn’t read like a task yet. Say what you need in a few real words.');
    // A day named in the request pre-picks the closest choice, unless the poster already chose one.
    const named = whenFromText(req);
    if (named && (whenKey === 'open' || (whenAuto !== null && whenKey === whenAuto))) {
      setWhenKey(named);
      setWhenAuto(named);
    } else if (!named && whenAuto !== null && whenKey === whenAuto) {
      setWhenKey('open');
      setWhenAuto(null);
    }
    // A clock time in the request ("at 6 pm") becomes the due time, never in the past; only while the poster has not picked a date.
    const clock = clockFromText(req);
    if (clock && (whenKey === 'open' || (whenAuto !== null && whenKey === whenAuto) || (whenKey === 'custom' && customDue === null))) {
      setCustomDue(dueAtClock(named, clock));
      setWhenKey('custom');
      setWhenAuto(null);
    }
    // A price in the request fills the budget, but only while it is still empty and inside the allowed range.
    if (budget === null || budget === 0) {
      const typed = priceFromText(req);
      if (typed !== null) setBudget(typed);
    }
    if (askedFor !== req) {
      const qs = askQuestions(req);
      setQuestions(qs);
      setAskedFor(req);
      setAnswers([]);
      setOtherOpen({});
      if (qs.length === 0) {
        writeBrief([]);
        setPhase('brief');
        return;
      }
      setPhase('picks');
      return;
    }
    setPhase(questions.length === 0 ? 'brief' : 'picks');
  };

  /** Details -> Post. The post is only rewritten if the request or an answer changed. */
  const fromDetails = () => {
    const given = liveAnswers();
    if (!brief || writtenFrom !== JSON.stringify([prompt.trim(), given, style])) writeBrief(given);
    // Work the answers place online starts as Remote on the Place step; hands-on work as At a place.
    const online = answersSayOnline(given);
    if (online !== null) setRemote(online);
    // A rewritten post is worth a look, even when coming back from Review.
    setPhase('brief');
  };
  const restyle = (s: WritingStyle) => {
    setStyle(s);
    writeBrief(liveAnswers(), s);
  };

  return { ...s, setAnswer, answerOf, shownQuestions, liveAnswers, advance, toReview, reopen, stepBack, writeBrief, enhance, cancelEnhance, backToMyText, fromAsk, fromDetails, restyle };
}

export type CtxC = ReturnType<typeof useAiPostFlow>;
