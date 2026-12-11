import { useEffect, useRef, useState } from 'react';
import { type TextInputInstance } from 'react-native';
import { type PickedPlace } from '../../components/LocationSheet';
import { listDrafts } from '../../lib/drafts';
import { isCounted, type PriceUnit } from '../../lib/priceUnit';
import { listTemplates, type PostTemplate } from '../../lib/postTemplatesStore';
import { GUEST_DRAFTS_OWNER } from '../../lib/guest';
import { useTheme } from '../../providers/ThemeProvider';
import { useNav } from '../../providers/NavProvider';
import { useActions } from '../../providers/AppStateProvider';
import { useAuth } from '../../providers/AuthProvider';
import { useMode } from '../../providers/ModeProvider';
import { myRegulars, type Regular } from '../../data/api';
import { NO_OPTIONS, huntOn, type PosterOptions } from '../../components/PosterOptionsStep';
import { useAppConfig } from '../../components/AppGate';
import { type TaskMedia } from '../../lib/media';
import { useLayout } from '../../lib/layout';
import { WHEN_OPTIONS, type Answer, type Brief, type QuickQuestion, type WhenKey, type WritingStyle } from '../../lib/taskBrief';
import { type Phase, at, isTask } from './constants';

export function useAiPostState() {
  const t = useTheme();
  const { params, back, reset, go } = useNav();
  const { flash, celebrate } = useActions();
  const { userId, guest } = useAuth();
  const draftOwner = userId ?? (guest ? GUEST_DRAFTS_OWNER : null);
  const postRef = useRef<() => Promise<void>>(async () => {});
  const enhanceRef = useRef<() => void>(() => {});
  const { setMode } = useMode();
  // Desktop web (>= 1024): the steps sit on a FormPage card with a live preview beside it. Layout only.
  const { desktop } = useLayout();

  const similar = isTask(params.similar) ? params.similar : null;
  // Set when this request was picked up from Drafts, so posting it clears the draft.
  const paramDraftId = typeof params.draftId === 'string' ? params.draftId : null;
  const [draftId, setDraftId] = useState<string | null>(paramDraftId);
  const [phase, setPhase] = useState<Phase>(similar ? 'brief' : 'what');
  // The furthest step reached. Finished steps up to here can be reopened, and
  // a change to one of them comes back here afterwards.
  const [reached, setReached] = useState(at(similar ? 'brief' : 'what'));
  useEffect(() => setReached((r) => Math.max(r, at(phase))), [phase]);

  const [prompt, setPrompt] = useState(
    typeof params.prompt === 'string' ? params.prompt : similar ? similar.title : '',
  );

  // Details: the quick questions, and which request they were asked for.
  const [questions, setQuestions] = useState<QuickQuestion[]>([]);
  // A copy of an earlier post starts with its post already written and no
  // questions, as if they had been asked and there were none.
  const [askedFor, setAskedFor] = useState<string | null>(similar ? similar.title : null);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [otherOpen, setOtherOpen] = useState<Record<string, boolean>>({});

  // The post, and the request + answers + tone it was last written from, so
  // it is only rewritten when one of those actually changed.
  const [brief, setBrief] = useState<Brief | null>(null);
  const [writtenFrom, setWrittenFrom] = useState<string | null>(null);
  // The free AI helper (plan F.18): waiting for it, whether it wrote the text, whether this post has had
  // its one rewrite (owner, 30 Nov), and the one muted line once today's help is used up.
  const [aiBusy, setAiBusy] = useState(false);
  const [byAi, setByAi] = useState(false);
  // Only ever goes from false to true: kept with the saved steps and the draft, never given back.
  const [aiUsed, setAiUsed] = useState(false);
  const [aiUsedUp, setAiUsedUp] = useState(false);
  const [aiGone, setAiGone] = useState(false);
  // The post as the rules wrote it, kept for "Back to my text" once the AI has rewritten it.
  const [beforeAi, setBeforeAi] = useState<{ title: string; description: string } | null>(null);
  const aiReq = useRef(0);
  // Taken on the tap itself, so a second tap before the screen redraws sends nothing.
  const aiSending = useRef(false);
  // A reply that arrives after the screen has closed is dropped: nothing was enhanced, so nothing is used up.
  useEffect(
    () => () => {
      aiReq.current += 1;
    },
    [],
  );
  // A post picked up from Drafts brings its mark with it.
  useEffect(() => {
    if (!draftOwner || !draftId) return;
    let alive = true;
    void listDrafts(draftOwner).then((rows) => {
      if (alive && rows.some((d) => d.id === draftId && d.aiUsed)) setAiUsed(true);
    });
    return () => {
      alive = false;
    };
  }, [draftOwner, draftId]);
  const [title, setTitle] = useState(similar?.title ?? '');
  const [description, setDescription] = useState(similar?.description ?? '');
  // "Send <worker> a task" opens the writer with that person's category (params.category) and its own hint.
  const presetCategory = typeof params.category === 'string' && params.category.trim() ? params.category.trim().slice(0, 100) : null;
  const askPlaceholder =
    typeof params.placeholder === 'string' && params.placeholder.trim()
      ? params.placeholder.trim().slice(0, 160)
      : 'What do you need done? E.g. fix the side stand of my scooter at home';
  const [category, setCategory] = useState<string>(similar?.category ?? presetCategory ?? 'Other');
  const [style, setStyle] = useState<WritingStyle>('professional');
  const [media, setMedia] = useState<TaskMedia | null>(null);

  // When.
  // Home's day chips (plan D22, A6) open the composer with the day already picked.
  const [whenKey, setWhenKey] = useState<WhenKey | 'custom' | 'open'>(() =>
    // No day picked on Home: an open task, no fixed date (owner, 25 Nov, plan 1.19 K).
    WHEN_OPTIONS.some((o) => o.key === params.when) ? (params.when as WhenKey) : 'open',
  );
  const [customDue, setCustomDue] = useState<Date | null>(null);
  // The choice filled in from the words of the request ("From what you wrote"); null once the poster picks.
  const [whenAuto, setWhenAuto] = useState<WhenKey | null>(null);
  const [showDate, setShowDate] = useState(false);

  // Budget. A copy of a task priced per hour, day or month starts with the same rate and count.
  const similarQty = similar && isCounted(similar.price_unit) && similar.price_qty ? similar.price_qty : null;
  const [priceUnit, setPriceUnit] = useState<PriceUnit>(similarQty && similar && isCounted(similar.price_unit) ? similar.price_unit : 'task');
  // How many hours, days or months (owner, 2 Dec 2026); null until typed, and for a whole-task price.
  const [priceQty, setPriceQty] = useState<number | null>(similarQty);
  // The amount typed: the whole price, or the rate for one hour, day or month.
  const [budget, setBudget] = useState<number | null>(similar ? Math.round(similar.benchmark_minor / 100 / (similarQty ?? 1)) : null);
  // The top-up bar: an index into TOP_UP_STOPS. The posted price is the typed
  // amount plus that share, so workers see one figure.
  const [topUpStop, setTopUpStop] = useState(0);
  const [split, setSplit] = useState<0 | 2 | 3 | 4 | 5 | 6>(0);

  // Place and hiring.
  const [mode, setAssign] = useState<'bids' | 'auto'>('bids');
  const [place, setPlace] = useState<PickedPlace | null>(null);
  // Where the place was filled in from for the poster: 'home' shows a HOME label on the Place card.
  const [placeSource, setPlaceSource] = useState<'home' | 'profile' | null>(null);
  const [remote, setRemote] = useState(false);
  const [showLoc, setShowLoc] = useState(false);
  const [posting, setPosting] = useState(false);
  const postingRef = useRef(false);
  const amountRef = useRef<TextInputInstance>(null);
  // "Staying safe on a job", once before a person's first in-person post (plan 4.9).
  const [safetyOpen, setSafetyOpen] = useState(false);
  // Review A2: a guest's "Post my task" opens the sign-in sheet over Review; once the account is ready it posts.
  const [guestSheet, setGuestSheet] = useState(false);
  // What the sheet is for: posting, or "Enhance my post with AI" (needs an account; it runs once signed in).
  const [guestFor, setGuestFor] = useState<'post' | 'enhance'>('post');
  const postedFromGuest = useRef(false);

  // Options: all off until the poster switches one on. "Book again" from the
  // Regulars screen arrives with that person already chosen.
  const preferParam = params.preferWorker as { id?: unknown; name?: unknown } | undefined;
  // "Find it for me" on Home opens the writer with the Hunt already on (City Hunt, D19); nothing
  // else switches an option on without a tap.
  // Admin switches (Hunt, crew, repeat): an option whose feature is off is not offered, and is dropped from the post.
  const { features } = useAppConfig();
  const [opts, setOpts] = useState<PosterOptions>(() =>
    typeof preferParam?.id === 'string' && typeof preferParam.name === 'string'
      ? { ...NO_OPTIONS, preferWorker: { id: preferParam.id, name: preferParam.name } }
      : params.hunt === true && features.hunt
        ? huntOn(NO_OPTIONS, false)
        : NO_OPTIONS,
  );
  // People hired before, to pick from when "Book again" chose one.
  const [regulars, setRegulars] = useState<Regular[]>([]);
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void myRegulars().then((r) => alive && setRegulars(r));
    return () => {
      alive = false;
    };
  }, [userId]);
  // "Save as template" on a task's options keeps it here (on this device, for this account).
  const [templates, setTemplates] = useState<PostTemplate[]>([]);
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void listTemplates(userId).then((r) => alive && setTemplates(r));
    return () => {
      alive = false;
    };
  }, [userId]);
  // A template starts the post already written, like "Create similar": the poster checks it and goes on.
  const applyTemplate = (tpl: PostTemplate) => {
    setPrompt(tpl.title);
    setAskedFor(tpl.title);
    setQuestions([]);
    setAnswers([]);
    setTitle(tpl.title);
    setDescription(tpl.description);
    setCategory(tpl.category);
    setBudget(tpl.budget > 0 ? tpl.budget : null);
    setPriceUnit('task');
    setPriceQty(null);
    setPhase('brief');
  };
  // Asked once per request, on the Ask step; "Keep as a task" hides it.
  const [liveAnswerDismissed, setLiveAnswerDismissed] = useState<string | null>(null);

  return { t, params, back, reset, go, flash, celebrate, userId, guest, draftOwner, postRef, enhanceRef, setMode, desktop, similar, paramDraftId, draftId, setDraftId, phase, setPhase, reached, setReached, prompt, setPrompt, questions, setQuestions, askedFor, setAskedFor, answers, setAnswers, otherOpen, setOtherOpen, brief, setBrief, writtenFrom, setWrittenFrom, aiBusy, setAiBusy, byAi, setByAi, aiUsed, setAiUsed, aiUsedUp, setAiUsedUp, aiGone, setAiGone, beforeAi, setBeforeAi, aiReq, aiSending, title, setTitle, description, setDescription, presetCategory, askPlaceholder, category, setCategory, style, setStyle, media, setMedia, whenKey, setWhenKey, customDue, setCustomDue, whenAuto, setWhenAuto, showDate, setShowDate, similarQty, priceUnit, setPriceUnit, priceQty, setPriceQty, budget, setBudget, topUpStop, setTopUpStop, split, setSplit, mode, setAssign, place, setPlace, placeSource, setPlaceSource, remote, setRemote, showLoc, setShowLoc, posting, setPosting, postingRef, amountRef, safetyOpen, setSafetyOpen, guestSheet, setGuestSheet, guestFor, setGuestFor, postedFromGuest, preferParam, features, opts, setOpts, regulars, setRegulars, templates, setTemplates, applyTemplate, liveAnswerDismissed, setLiveAnswerDismissed };
}

export type CtxA = ReturnType<typeof useAiPostState>;
