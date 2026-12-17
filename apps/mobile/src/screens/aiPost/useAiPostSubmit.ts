import { useEffect, useRef, useState } from 'react';
import { type ScrollViewInstance } from 'react-native';
import { removeDraft, saveDraft } from '../../lib/drafts';
import { isCounted } from '../../lib/priceUnit';
import { markBigDayPosted } from '../../lib/bigDayStore';
import { bigDayParam } from '../../lib/bigDays';
import { ideaKindOf } from '../../lib/onlyOnTaskDrop';
import { isNeedsAccount } from '../../lib/guest';
import { createTask  } from '../../data/api';
import { needsFor } from '../../lib/hunt';
import { areaOfPlace } from '../../lib/place';
import { needsSafetyCard } from '../../lib/safetyCard';
import { pickedHasPassed, postingDue, pillarFor, type Brief } from '../../lib/taskBrief';
import { dropEnhanceAfterSignIn, saveWizard } from '../../lib/postWizardStore';
import type { CtxD } from './useAiPostPrice';

export function useAiPostSubmit(s: CtxD) {
  const { params, back, reset, go, flash, celebrate, userId, guest, draftOwner, postRef, enhanceRef, setMode, similar, draftId, phase, prompt, brief, aiUsed, title, description, category, media, whenKey, customDue, priceUnit, priceQty, mode, place, placeSource, remote, posting, setPosting, postingRef, setSafetyOpen, setGuestSheet, setGuestFor, postedFromGuest, opts, resumeArmed, snapshot, cancelSave, forget, enhance, cancelEnhance, topUpPct, postedRate, price, milestones } = s;
  const post = async (safetySeen = false) => {
    if (guest) {
      // Kept with "post when back" before the sign-in page opens: on the web that page replaces this
      // screen, and Google's round trip reloads the app. The pop-up's follow-up is only a signal,
      // which this screen (or the copy of it that opens again) answers.
      cancelSave();
      const s = snapshot();
      if (s) await saveWizard({ ...s, submitAfterAuth: true });
      resumeArmed.current = true;
      dropEnhanceAfterSignIn();
      setGuestFor('post');
      setGuestSheet(true);
      return;
    }
    if (!userId) return flash('Sign in to post a task');
    if (posting || postingRef.current) return;
    // Taken on the tap itself: a second tap before the screen redraws posts nothing (one task, not two).
    postingRef.current = true;
    // Posting while the AI is still writing posts the text as it stands; a late answer is dropped.
    cancelEnhance();
    if (!remote && !safetySeen && (await needsSafetyCard(userId).catch(() => false))) {
      postingRef.current = false;
      setSafetyOpen(true);
      return;
    }
    setPosting(true);
    try {
      // The date as of this tap: "Right now" or "Today" counted from when it was picked could already be past.
      // A Hunt has its own time (the server sets it), so a date picked before it was switched on does not count.
      const dueNow = opts.hunt ? null : postingDue(whenKey, customDue);
      if (!opts.hunt && whenKey === 'custom' && pickedHasPassed(dueNow)) {
        flash('The date you picked has passed. Pick a new one.');
        return;
      }
      // An open task has no date; a week stands in as the rough time a job takes (the column needs one).
      const minutes = dueNow === null ? 7 * 24 * 60 : Math.max(60, Math.round((dueNow.getTime() - Date.now()) / 60000));
      const task = await createTask({
        posterId: userId,
        // The group (services, products, local help) follows the category the poster left selected.
        pillar: pillarFor(category),
        title: title.trim(),
        description: description.trim(),
        benchmarkMinor: price * 100,
        topUpPct,
        // Per hour, day or month: the total above is exactly the rate times the count (the server checks).
        ...(isCounted(priceUnit) && priceQty ? { priceUnit, priceQty, priceRateMinor: postedRate * 100 } : {}),
        timeLimitMinutes: minutes,
        flag: whenKey === 'now' && !opts.hunt ? 'urgent' : 'none',
        media,
        locLabel: remote ? 'Remote' : (place?.label ?? null),
        // A post kept from before carried the Home address without its area: '' lets the server work it out.
        locArea: remote ? null : placeSource === 'home' ? (place?.area ?? '') : (areaOfPlace(place) ?? null),
        locLat: remote ? null : (place?.lat ?? null),
        locLng: remote ? null : (place?.lng ?? null),
        category,
        skills: brief?.skills ?? similar?.skills ?? [],
        difficulty: brief?.difficulty ?? (similar?.difficulty as Brief['difficulty'] | null) ?? 'medium',
        assignmentMode: mode,
        dueAt: dueNow === null ? null : dueNow.toISOString(),
        milestones,
        flash: opts.flash || undefined,
        liveAnswer: opts.liveAnswer || undefined,
        crewSize: opts.crewSize >= 2 ? opts.crewSize : undefined,
        repeatEvery: opts.repeat ?? undefined,
        preferWorkerId: opts.preferWorker?.id,
        wantPhotos: opts.wantPhotos || undefined,
        photosPublic: (opts.wantPhotos && opts.photosPublic) || undefined,
        huntWindow: opts.hunt?.window,
        huntNeeds: opts.hunt ? needsFor(opts.hunt.needs, remote) : undefined,
        // The Only on TaskDrop kind it started from (Unique, option 2): a big-day line, or the Home tile or idea that
        // opened the composer. The server marks the badge from it (a City Hunt is marked from the Hunt itself).
        idea: bigDayParam(params.bigDay) ? 'big_day' : ideaKindOf(params.idea),
      });
      if (draftId && draftOwner) void removeDraft(draftOwner, draftId);
      // Posted from a big-day plan (screens/BigDayScreen): the plan's line remembers this task.
      const bigDay = bigDayParam(params.bigDay);
      if (bigDay) void markBigDayPosted(userId, bigDay.planId, bigDay.itemId, task.id);
      forget();
      setMode('poster');
      celebrate(postedFromGuest.current ? 'Posted. Offers usually start within minutes.' : 'Task posted');
      postedFromGuest.current = false;
      reset('myTasks');
      go('taskManage', { taskId: task.id, posted: true });
    } catch (e) {
      if (isNeedsAccount(e)) return;
      flash(e instanceof Error ? e.message : 'Could not post your task');
    } finally {
      postingRef.current = false;
      setPosting(false);
    }
  };
  postRef.current = () => post();
  enhanceRef.current = () => enhance();

  // Each step opens at its top.
  const scrollRef = useRef<ScrollViewInstance>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [phase]);
  // An off Continue still answers a tap: scroll to the missing field and shake it (A12).
  const [placePulse, setPlacePulse] = useState(0);
  const [budgetPulse, setBudgetPulse] = useState(0);
  const fieldY = useRef<{ place?: number; budget?: number }>({});
  const showMissing = (which: 'place' | 'budget') => {
    scrollRef.current?.scrollTo({ y: Math.max(0, (fieldY.current[which] ?? 0) - 24), animated: true });
    if (which === 'place') setPlacePulse((n) => n + 1);
    else setBudgetPulse((n) => n + 1);
  };

  // Leaving with words typed keeps them as a draft, listed under Drafts in My Tasks. Close is
  // the one way to drop the kept steps: the next post starts fresh.
  const leave = () => {
    forget();
    if (draftOwner && prompt.trim().length >= 3) {
      void saveDraft(draftOwner, prompt, draftId, aiUsed);
      flash('Draft saved. Find it under Drafts in My Tasks.');
    }
    back();
  };

  return { ...s, post, scrollRef, placePulse, setPlacePulse, budgetPulse, setBudgetPulse, fieldY, showMissing, leave };
}

export type CtxE = ReturnType<typeof useAiPostSubmit>;
