import { useEffect, useRef, useState } from 'react';
import { saveDraft } from '../../lib/drafts';
import { keptAiCarries } from '../../lib/postAiOnce';
import { GUEST_DRAFTS_OWNER } from '../../lib/guest';
import { getProfile } from '../../data/api';
import { useExplainerOnce } from '../../components/ExplainerSheet';
import { useVoiceInput } from '../../lib/speech';
import { pickDefaultPlace } from '../../lib/homePlace';
import { readGuestArea } from '../../lib/guestAreaStore';
import { loadRecentPlaces } from '../../lib/recentPlaces';
import { WIZARD_VERSION, isStale, normalize, ownerMatches, resumable, type WizardSnapshot } from '../../lib/postWizard';
import { clearWizard, loadWizard, peekWizard, saveWizard, takeEnhanceAfterSignIn, takeResumeSubmit, useResumeSignal } from '../../lib/postWizardStore';
import { type Phase, at, TOP_UP_STOPS } from './constants';
import type { CtxA } from './useAiPostState';

/**
 * The route params of the last posting screen that restored or saved here. On the web a screen
 * opened on top unmounts this one; coming back to the same stack entry hands over the same params
 * object, which is how a return is told apart from a new post opened with a prompt.
 */
let lastParams: object | null = null;

export function useAiPostKeep(s: CtxA) {
  const { params, flash, userId, guest, postRef, enhanceRef, similar, paramDraftId, draftId, setDraftId, phase, setPhase, reached, setReached, prompt, setPrompt, questions, setQuestions, askedFor, setAskedFor, answers, setAnswers, setOtherOpen, brief, setBrief, writtenFrom, setWrittenFrom, aiUsed, setAiUsed, title, setTitle, description, setDescription, category, setCategory, style, setStyle, media, setMedia, whenKey, setWhenKey, customDue, setCustomDue, priceUnit, setPriceUnit, priceQty, setPriceQty, budget, setBudget, topUpStop, setTopUpStop, split, setSplit, mode, setAssign, place, setPlace, placeSource, setPlaceSource, remote, setRemote, guestSheet, opts, setOpts } = s;
  // ------------------------------------------------- keeping the post ---
  // Everything above is kept on the device as it changes (lib/postWizardStore), so the post
  // survives this screen closing under it: signing in from the guest pop-up, Google's round
  // trip (a full reload on the web), a reload by hand. Close is the one way to drop it.

  const viewer = userId ?? (guest ? GUEST_DRAFTS_OWNER : null);
  // Nothing is saved until the kept post, if any, has been put back.
  const [hydrated, setHydrated] = useState(false);
  // "What is a Hunt?": opens by itself the first time this person (or guest) starts a Hunt on this
  // device, never for a resumed post, and any "How a Hunt works" link opens it again.
  const huntHelp = useExplainerOnce('hunt', viewer ?? GUEST_DRAFTS_OWNER, hydrated && params.hunt === true && params.resume !== true);
  // "Post my request" was pressed as a guest in this page session: post it when the sign-in signal comes.
  const resumeArmed = useRef(false);
  // Posted or closed: nothing more is saved.
  const doneRef = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSave = useRef<WizardSnapshot | null>(null);

  const snapshot = (): WizardSnapshot | null =>
    viewer
      ? {
          v: WIZARD_VERSION,
          owner: viewer,
          savedAt: Date.now(),
          phase,
          reached,
          prompt,
          questions,
          askedFor,
          answers,
          brief,
          writtenFrom,
          title,
          description,
          category,
          style,
          media,
          whenKey,
          customDue: customDue ? customDue.toISOString() : null,
          budget,
          priceUnit,
          priceQty: priceUnit === 'task' ? null : priceQty,
          topUpStop,
          split,
          mode,
          place,
          placeSource,
          remote,
          opts,
          draftId,
          aiUsed,
          submitAfterAuth: false,
        }
      : null;

  const applySnapshot = (s: WizardSnapshot, showAt: Phase) => {
    setPhase(showAt);
    setReached(Math.max(s.reached, at(showAt)));
    setPrompt(s.prompt);
    setQuestions(s.questions);
    setAskedFor(s.askedFor);
    setAnswers(s.answers);
    setOtherOpen({});
    setBrief(s.brief);
    setWrittenFrom(s.writtenFrom);
    setTitle(s.title);
    setDescription(s.description);
    setCategory(s.category);
    setStyle(s.style);
    setMedia(s.media);
    setWhenKey(s.whenKey);
    setCustomDue(s.customDue ? new Date(s.customDue) : null);
    setBudget(s.budget);
    setPriceUnit(s.priceUnit);
    setPriceQty(s.priceQty);
    setTopUpStop(Math.min(s.topUpStop, TOP_UP_STOPS.length - 1));
    setSplit(s.split);
    setAssign(s.mode);
    setPlace(s.place);
    setPlaceSource(s.placeSource);
    setRemote(s.remote);
    setOpts(s.opts);
    setDraftId(s.draftId);
    setAiUsed((used) => used || s.aiUsed);
  };

  /** Stops any save still waiting: the post is about to be saved by hand, posted or dropped. */
  const cancelSave = () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    pendingSave.current = null;
  };
  const forget = () => {
    doneRef.current = true;
    cancelSave();
    void clearWizard();
  };

  // Once, on opening: put back the kept post, unless this is a new one opened with words already in it.
  useEffect(() => {
    let alive = true;
    const resumeParam = params.resume === true;
    const seeded = typeof params.prompt === 'string' || similar !== null || paramDraftId !== null || params.preferWorker !== undefined;
    // The same stack entry again (web: a screen opened on top has closed), not a new post.
    const sameEntry = lastParams === params;
    lastParams = params;
    const usable = (s: WizardSnapshot | null) => (s && ownerMatches(s, viewer) && !isStale(s) ? normalize(s) : null);

    const restore = (s: WizardSnapshot, fromMemory: boolean) => {
      if (userId && resumable(s)) {
        applySnapshot(s, 'review');
        // Same page session (phone sign-in): posted when the sign-in signal arrives. After a
        // reload or Google's round trip the signal is gone, so it waits on Review for the tap.
        if (fromMemory) resumeArmed.current = true;
        else flash('Signed in. Your task is ready to post.');
      } else {
        applySnapshot(s, s.phase);
        if (!sameEntry) flash('Picked up where you left off');
      }
      setHydrated(true);
    };

    if (seeded && !sameEntry && !resumeParam) {
      // A new post replaces the kept one; an older one with words in it goes to Drafts rather than being lost.
      void loadWizard().then((old) => {
        const o = usable(old);
        if (keptAiCarries(o, { prompt, draftId: paramDraftId })) setAiUsed(true);
        if (!o || !viewer || o.prompt.trim().length < 3 || o.prompt.trim() === prompt.trim()) return;
        if (o.draftId && o.draftId === paramDraftId) return;
        void saveDraft(viewer, o.prompt, o.draftId, o.aiUsed);
      });
      setHydrated(true);
      return;
    }
    const mem = usable(peekWizard());
    if (mem) {
      restore(mem, true);
      return;
    }
    void loadWizard().then((s) => {
      if (!alive) return;
      const u = usable(s);
      if (u) restore(u, false);
      else setHydrated(true);
    });
    return () => {
      alive = false;
    };
    // Once, on opening: later changes are this screen's own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Saved 400 ms after the last change. The posting state is never kept.
  useEffect(() => {
    if (!hydrated || doneRef.current) return;
    if (prompt.trim().length < 3) {
      cancelSave();
      // Emptied by hand: the kept post goes too, so it does not come back.
      const kept = peekWizard();
      if (kept && viewer && kept.owner === viewer) void clearWizard();
      return;
    }
    const s = snapshot();
    if (!s) return;
    pendingSave.current = s;
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      pendingSave.current = null;
      void saveWizard(s);
    }, 400);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = null;
    };
    // `snapshot` reads exactly these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, viewer, phase, reached, prompt, questions, askedFor, answers, brief, writtenFrom, title, description, category, style, media, whenKey, customDue, budget, priceUnit, priceQty, topUpStop, split, mode, place, placeSource, remote, opts, draftId, aiUsed]);

  // Closing under a save still waiting (a tab tapped, a screen opened on top): save it now.
  useEffect(
    () => () => {
      if (pendingSave.current && !doneRef.current) void saveWizard(pendingSave.current);
    },
    [],
  );

  // Back from signing in, in the same page session: post it, once. The safety card
  // still shows if it applies.
  const resumeSignal = useResumeSignal();
  useEffect(() => {
    if (!hydrated || !userId || !resumeArmed.current) return;
    if (!takeResumeSubmit()) return;
    resumeArmed.current = false;
    setPhase('review');
    void postRef.current();
  }, [hydrated, userId, resumeSignal, postRef, setPhase]);

  // Signed in from "Enhance my post with AI" on the guest sheet: run the rewrite once, now the account is here and
  // the kept post is back in place (this screen may be a new copy of the one the guest tapped on).
  useEffect(() => {
    if (!hydrated || !userId || guestSheet) return;
    if (!takeEnhanceAfterSignIn()) return;
    enhanceRef.current();
  }, [hydrated, userId, guestSheet, enhanceRef]);

  // Start from where the poster lives: most jobs are near home. The address saved as Home
  // first, then the profile's area. Never over a place already chosen or put back.
  const placeRef = useRef(place);
  placeRef.current = place;
  useEffect(() => {
    if (!hydrated || (!userId && !guest)) return;
    let alive = true;
    void (async () => {
      const [recents, profile, guestArea] = await Promise.all([
        loadRecentPlaces().catch(() => []),
        userId ? getProfile(userId).catch(() => null) : Promise.resolve(null),
        // A guest's area sits on the device, not on a profile (B87).
        userId ? Promise.resolve(null) : readGuestArea(),
      ]);
      const d = pickDefaultPlace(recents, profile, guestArea);
      if (!alive || !d || placeRef.current) return;
      setPlace({ label: d.label, area: d.area, lat: d.lat, lng: d.lng });
      setPlaceSource(d.source);
    })();
    return () => {
      alive = false;
    };
  }, [hydrated, userId, guest, setPlace, setPlaceSource]);

  // Spoken words show in the box while the person talks: each partial result
  // replaces the last one after whatever was typed before they tapped Speak.
  const promptNow = useRef(prompt);
  promptNow.current = prompt;
  const voiceBase = useRef<string | null>(null);
  const voice = useVoiceInput(
    (text, partial) => {
      if (voiceBase.current === null) voiceBase.current = promptNow.current.trim();
      const base = voiceBase.current;
      if (!partial) voiceBase.current = null;
      setPrompt(base ? base + ' ' + text : text);
    },
    flash,
    { interim: true },
  );

  // Home's mic opens this screen already listening (plan item 2), once.
  const listenOnOpen = params.listen === true;
  const startedListening = useRef(false);
  useEffect(() => {
    if (!listenOnOpen || startedListening.current || !voice.supported) return;
    startedListening.current = true;
    voice.toggle();
  }, [listenOnOpen, voice]);

  return { ...s, viewer, hydrated, setHydrated, huntHelp, resumeArmed, doneRef, saveTimer, pendingSave, snapshot, applySnapshot, cancelSave, forget, resumeSignal, placeRef, promptNow, voiceBase, voice, listenOnOpen, startedListening };
}

export type CtxB = ReturnType<typeof useAiPostKeep>;
