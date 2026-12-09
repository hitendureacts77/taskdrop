import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text as RNText, Pressable, Animated, Easing, Platform } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { onHero, desktopUi } from '../theme';
import { useFocusTick, useNav } from '../providers/NavProvider';
import { useAppConfig } from './AppGate';
import { openPostedTask } from '../lib/taskRows';
import { groupPosts } from '../lib/crewCards';
import { useMode } from '../providers/ModeProvider';
import { useActions } from '../providers/AppStateProvider';
import { useAuth } from '../providers/AuthProvider';
import {
  attachPosters,
  countBidsByTask,
  getProfile,
  listMyTasks,
  listOpenTasks,
  listWithPosters,
  myStats,
  updateProfile,
  type MyStats,
  type Task,
  type TaskWithPoster,
} from '../data/api';
import {
  listSavedTaskIds,
  nearbyPulse,
  recommendedTasks,
  remoteTasks,
  urgentTasks,
  setSaved,
  trendingCategories,
  type NearbyPulse,
  type TrendingCategory,
} from '../data/extras';
import { listGuestSaves, setGuestSaved } from '../lib/guestSaves';
import { TEMPLATES } from '../lib/taskBrief';
import { levelFor } from '../lib/levels';
import { taskToFeedRow } from '../lib/openTask';
import { useMyOffers } from '../lib/useMyOffers';
import { newOffers } from '../lib/seenOffers';
import { loadSeenOffers } from '../lib/seenOffersStore';
import { JOB_CHIPS, livePillText, shownJobsChip, type JobsChip } from '../lib/homeJobs';
import { statusBadge } from '../screens/MyTasksScreen';
import { posterPill } from '../lib/myTasksBoard';
import { liveRound, payWait } from '../lib/taskMoney';
import { Icon } from './Icon';
import { ConfirmDialog, Grid, SectionTitle, Shimmer, rupees } from './kit';
import { WorkCard } from './WorkCard';
import { useFees } from '../lib/useFees';
import { JobsNearHero } from './JobsNearHero';
import { MapShortcuts } from './MapShortcuts';
import { SafeSheet, TrustLine } from './SafeOnTaskDrop';
import { HomeImproveCard } from './HomeImproveCard';
import { RotatingExample, StreakLine, UpdatingDot } from './HomeExtras';
import { useLastKnown } from '../lib/lastKnown';
import { knownKey } from '../lib/lastKnownCore';
import { HomeNewHereCard } from './HomeNewHereCard';
import { HeroCard } from './Hero';
import { Drop, Ripples } from './Ripples';
import { cardSurface } from './ui';
import { useLayout } from '../lib/layout';
import { useReducedMotion } from '../lib/motion';
import type { IconName } from './Icon';
import { LocationSheet, type PickedPlace } from './LocationSheet';
import { locationPermission, resolveCurrentPlace } from '../lib/location';
import { pickedPlaceName, roughPlace } from '../lib/place';
import { FIND_WORK_LIMIT, capped, inReachWithoutArea } from '../lib/findWorkRead';
import { readNearJobs } from '../lib/nearReads';
import { setJobFilters, useJobFilters } from '../lib/jobFiltersStore';
import { jobsSummary, matchesJob } from '../lib/mapFilters';
import { NEAR_PEOPLE_KM, useNearPeople } from '../lib/useNearPeople';
import { helpersLiveText, peopleCountText, peopleCounts, workersNearShort, workersNearText } from '../lib/presence';
import { useMyArea } from '../lib/useMyArea';
import { guestAreaFromPicked } from '../lib/guestArea';
import { readGuestArea, saveGuestArea } from '../lib/guestAreaStore';
import { areaFromProfile, peekArea, rememberArea, sameArea } from '../lib/areaCache';
import { HitArea, Pressy, tx } from './primitives';
import { useDesktopHeaderPortal } from './pageHeader';
import {
  DeskButton,
  EarnHowCard,
  HOME_COLUMN_MAX,
  HeaderSearch,
  HomeMapHero,
  IdeaTag,
  MapHeroCard,
  MeasuredGrid,
  OnTheGoCard,
  PanelTitle,
  PanelTrust,
  PublishedTable,
  RadiusSegments,
  StatTile,
  type PublishedStep,
} from './HomeDesktop';
import { JobsMap, type JobPin } from './JobsMap';
import { jobPin, personPin } from './mapPins';
import { Chip, ChipFade, ChipRow, LiveDot, LivePill, LiveSheet } from './HomeLive';
import { IdeasToPost, WaysToEarn } from './HomeIdeas';
import { HomeNeedsNow, usePosterNeedPick, usePosterNeeds, useWorkerNeedPick, useWorkerNeeds } from './HomeNeeds';
import { NeedsNow } from './myTasks/NeedsNow';
import { nowFirst } from '../lib/nowTask';
import { NowSheet } from './NowSheet';
import type { IdeaKind } from '../lib/onlyOnTaskDrop';

/**
 * Loads one of Home's sections when Home is in view and has not loaded for this focus tick: when it
 * first shows, when it comes back and is due a refresh (useFocusTick, lib/freshness.ts), and after a
 * live change. A load that failed, or was cut off by leaving Home, runs again the next time Home shows.
 */
function useHomeLoad(load: (alive: () => boolean) => Promise<unknown>) {
  const { screen } = useNav();
  const tick = useFocusTick();
  const onHome = screen === 'home';
  const done = useRef<{ load: unknown; tick: number } | null>(null);
  useEffect(() => {
    if (!onHome || (done.current?.load === load && done.current.tick === tick)) return;
    let alive = true;
    load(() => alive).then(
      () => {
        if (alive) done.current = { load, tick };
      },
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [onHome, tick, load]);
}

/**
 * The top of the home screen, above the existing feed. `footer` (Hire's "Workers offering services near you") is
 * drawn after the Ideas block. "Only on TaskDrop" sits high on the page, where "Help improve TaskDrop" was, and "Help
 * improve TaskDrop" closes the page (owner, 28 Nov, second call).
 */
export function HomeSections({ footer }: { footer?: React.ReactNode }) {
  const { mode } = useMode();
  return mode === 'worker' ? <EarnTop /> : <PostTop footer={footer} />;
}

// ------------------------------------------------------------ posting -------

/** Statuses that are finished: they leave Home's live lists. */
const DONE = ['COMPLETED', 'AUTO_COMPLETED', 'CANCELLED'];

/**
 * The poster's home (task 1.19 F, eight blocks instead of fourteen): the area with its live pill (the live sheet
 * holds Just posted in full and Busy on TaskDrop), the Just posted ticker, the ask box with one trust line, what
 * needs them now, the helpers map card, one Ideas block, Services (the footer) and, last, what only TaskDrop does. On a
 * desktop the area and a search bar sit in the page header, what needs them is a short table, and the live things
 * (active now, Just posted, Busy on TaskDrop, the helpers map) sit together in the right rail.
 */
// Asked once per app open, on whichever home shows first (Hire or Earn), guest or signed in: the OS or
// browser location prompt, then the area is set from the answer. Waits only until the saved area has been
// read, so it never overwrites one. A blocked permission is not asked again: the "Set your area" card stays.
let askedLocationThisOpen = false;
function useAskLocationOnArrival(opts: {
  signedIn: boolean;
  hasPlace: boolean;
  ready: boolean;
  onFound: (found: PickedPlace) => Promise<unknown> | unknown;
}) {
  const { signedIn, hasPlace, ready, onFound } = opts;
  const onFoundRef = useRef(onFound);
  onFoundRef.current = onFound;
  useEffect(() => {
    if (!signedIn || hasPlace || !ready || askedLocationThisOpen) return;
    askedLocationThisOpen = true;
    void (async () => {
      const perm = await locationPermission();
      if (!perm.granted && !perm.canAskAgain) return;
      const found = await resolveCurrentPlace();
      await onFoundRef.current(found);
    })().catch(() => {
      /* declined or unavailable: the "Set your area" card stays */
    });
  }, [signedIn, hasPlace, ready]);
}

function PostTop({ footer }: { footer?: React.ReactNode }) {
  const t = useTheme();
  // The wide composer gets its picture beside it (W2).
  const { desktop, tablet, nativeWide, contentWidth, short } = useLayout();
  const phoneWidth = !desktop && !tablet && !nativeWide;
  const wideHero = desktop;
  // D9: the hero is a 7/5 row (composer, art); the picture grows a little once the column is wide.
  const artSize = contentWidth('feed') >= 1100 ? 260 : 220;
  const { go } = useNav();
  const { features } = useAppConfig();
  const { flash } = useActions();
  const { userId, guest } = useAuth();
  // Every live task (not finished): Needs you now reads all of them; the desktop table shows the first few.
  const [active, setActive] = useState<Task[] | null>(null);
  const [offers, setOffers] = useState<Map<string, number>>(new Map());
  // "N new" offers per open task, against what this device saw on My tasks (lib/seenOffers; read only here).
  const [fresh, setFresh] = useState<Map<string, number>>(new Map());
  const [trending, setTrending] = useState<TrendingCategory[]>([]);
  const [liveOpen, setLiveOpen] = useState(false);
  const [safeOpen, setSafeOpen] = useState(false);
  // The Emergency button's sheet (docs/design/now-button): open when set; a chip on the card pre-selects its choice.
  const [nowSheet, setNowSheet] = useState<{ choice: string | null } | null>(null);
  // Starts from the area already known this session (P1-13): the same one Earn Home and Explore show.
  const [place, setPlace] = useState<string | null>(() => peekArea(userId ?? (guest ? 'guest' : null))?.label ?? null);
  const [pickPlace, setPickPlace] = useState(false);
  // True once the saved area (device for a guest, profile for a member) has been read, found or not.
  const [areaRead, setAreaRead] = useState(false);
  const [pulse, setPulse] = useState<NearbyPulse | null>(null);
  const [askPaused, setAskPaused] = useState(false);
  // J7: the last pulse this device read shows at once, with a small "updating" dot, until the fresh one arrives.
  const pulseKnown = useLastKnown<NearbyPulse>(knownKey(userId ?? (guest ? 'guest' : null), 'pulse'), pulse);
  const [posted, setPosted] = useState<Task[]>([]);
  // One read for every helper figure on this screen (the card, the pill, the sheet, the desktop panel).
  const { area: myArea, loaded: myAreaLoaded } = useMyArea();
  const people = useNearPeople(myArea, myAreaLoaded);
  const counts = people.list ? peopleCounts(people.list, people.now) : null;
  const basePulse = pulseKnown.value;
  const shownPulse = basePulse && counts ? { ...basePulse, activeNow: counts.live } : basePulse;
  const withinKm = counts ? { n: counts.n, km: NEAR_PEOPLE_KM } : null;
  // Task 1.29 E: the phone pill counts workers registered within NEAR_PEOPLE_KM (not who is online), and the last
  // count this device read shows at once, with the small "updating" dot, until the fresh read is back.
  const nearKnown = useLastKnown<number>(knownKey(userId ?? (guest ? 'guest' : null), 'helpersNear'), counts ? counts.n : null);
  const needs = usePosterNeeds(active, offers, guest);
  const pickNeed = usePosterNeedPick(active);
  // Live posts, a crew counted once (lib/crewCards): the desktop table's "All N in My tasks" link.
  const postCount = useMemo(() => groupPosts(active ?? []).length, [active]);

  // What is going on around the poster's area, in two real numbers (item 4).
  const loadPulse = useCallback(async (at: { lat: number; lng: number } | null, alive: () => boolean = () => true) => {
    const got = at ? await nearbyPulse(at) : null;
    if (alive()) setPulse(got);
  }, []);

  const loadTop = useCallback(
    async (alive: () => boolean) => {
      if (!userId) {
        // A guest sees what is trending, and the area they chose on this device (B87).
        if (guest)
          await Promise.all([
            readGuestArea().then((a) => {
              if (!alive() || !a) return;
              rememberArea('guest', a);
              setPlace(a.label);
              return loadPulse({ lat: a.lat, lng: a.lng }, alive);
            }).catch(() => {}).finally(() => alive() && setAreaRead(true)),
            trendingCategories(5).then((r) => alive() && setTrending(r.filter((c) => c.open_count > 0))).catch(() => {}),
            listOpenTasks(30, 'request').then((r) => alive() && setPosted(r)).catch(() => {}),
          ]);
        return;
      }
      await Promise.all([
        getProfile(userId)
          .then((p) => {
            if (!alive()) return;
            rememberArea(userId, areaFromProfile(p));
            setPlace(p?.loc_label ?? null);
            return loadPulse(p?.loc_lat != null && p?.loc_lng != null ? { lat: p.loc_lat, lng: p.loc_lng } : null, alive);
          })
          .catch(() => {})
          .finally(() => alive() && setAreaRead(true)),
        listMyTasks(userId)
          .then(async (rows) => {
            const live = rows.filter((r) => !DONE.includes(r.status));
            // Offers per open task, so each row can say its next step ("3 offers · choose").
            const open = live.filter((r) => r.status === 'OPEN').map((r) => r.id);
            const counts = open.length ? await countBidsByTask(open).catch(() => new Map<string, number>()) : new Map<string, number>();
            const seen = await loadSeenOffers(userId).catch(() => null);
            if (!alive()) return;
            setOffers(counts);
            setFresh(newOffers(counts, seen).fresh);
            setActive(live);
          })
          .catch(() => alive() && setActive([])),
        trendingCategories(5)
          .then((r) => alive() && setTrending(r.filter((c) => c.open_count > 0)))
          .catch(() => {}),
        listOpenTasks(30, 'request').then((r) => alive() && setPosted(r)).catch(() => {}),
      ]);
    },
    [userId, guest, loadPulse],
  );
  useHomeLoad(loadTop);

  // The same area a worker sets: where this poster's jobs usually are, and
  // the starting point of every post's location.
  const choosePlace = async (picked: PickedPlace) => {
    setPickPlace(false);
    if (picked.lat === null || picked.lng === null) return flash('Drop a pin on the map to set your area');
    const label = picked.area || picked.label;
    setPlace(label);
    rememberArea(userId ?? 'guest', { label, lat: picked.lat, lng: picked.lng });
    void loadPulse({ lat: picked.lat, lng: picked.lng });
    if (!userId) {
      const g = guestAreaFromPicked(picked);
      if (g) await saveGuestArea(g);
      return;
    }
    await updateProfile(userId, { locLabel: label, locLat: picked.lat, locLng: picked.lng }).catch((e) =>
      flash(e instanceof Error ? e.message : 'Could not save your area'),
    );
  };
  useAskLocationOnArrival({ signedIn: !!userId || guest, hasPlace: !!place, ready: areaRead, onFound: choosePlace });

  // The card is a doorway: one tap opens the full-screen composer with the
  // keyboard already up, like starting a quick post.
  const openComposer = () => go('aiPost');
  const postLike = (prompt: string) => go('aiPost', { prompt });
  const busyPick = (c: TrendingCategory) => go('aiPost', { prompt: `I need help with ${c.category.toLowerCase()}: ` });
  const liveText = helpersLiveText(people.list, people.now) ?? livePillText(shownPulse ? { ...shownPulse, activeNow: 0 } : null);
  // Task 1.29 E: off the desktop the Hire map is gone from Home (owner, 5 Dec), so the pill is the way to it: "N workers
  // near you", opening the same full map the old Full map chip opened. The desktop keeps its live pill (its map is on
  // the page).
  const nearText = workersNearText(nearKnown.value);
  const pill = desktop ? (
    <LivePill text={liveText} label={`${liveText}. Opens what is live near you`} onPress={() => setLiveOpen(true)} />
  ) : (
    <LivePill text={phoneWidth ? workersNearShort(nearKnown.value) : nearText} label={`${nearText}. Opens the full map`} onPress={() => go('explore')} />
  );
  const pillUpdating = desktop ? pulseKnown.updating : nearKnown.updating;

  const areaBar = (inHeader: boolean) => (
    <AreaBar
      label={place}
      sub={(area) => (area ? 'Your posts reach workers around here' : 'So workers near you see your posts')}
      onPress={() => setPickPlace(true)}
      flush
      inHeader={inHeader}
      right={
        inHeader ? undefined : (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {pillUpdating ? <UpdatingDot /> : null}
            {pill}
          </View>
        )
      }
    />
  );
  // Desktop (WebHire): the area on the left of the page header, a search bar in its middle. Enter shows Home's
  // search results, the same list the Search screen hands back; an empty search opens the Search screen.
  const header = useDesktopHeaderPortal({
    left: desktop ? areaBar(true) : undefined,
    center: desktop ? (
      <HeaderSearch
        placeholder="Search workers and services"
        label="Search workers and services"
        onSubmit={(q) => (q ? go('home', { q }) : go('search'))}
      />
    ) : undefined,
  });

  /* The composer, on the v2 hero: the card itself is where you type.
     Sending opens the step-by-step flow with these words, which asks the
     quick questions, writes the post and checks it with you. Speaking a task
     is on that screen (its Speak button). */
  const hero = (
    <HeroCard style={{ marginTop: desktop ? 0 : 10 }} radius={desktop ? 16 : undefined} padding={wideHero ? 30 : short ? 12 : 16}>
      <View style={{ flexDirection: 'row', gap: 28 }}>
        <View style={wideHero ? { flex: 7, maxWidth: 720, justifyContent: 'center' } : { flex: 1.25 }}>
          {/* D22: the question is the title; "How TaskDrop works" is the ? beside it. */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <RNText style={tx('800', wideHero ? 34 : 21, onHero.text, { letterSpacing: -0.7, flex: 1, lineHeight: wideHero ? 40 : 26 })}>
              What do you need done?
            </RNText>
            <HowButton onPress={() => go('intro', { replay: true, side: 'hire' })} />
          </View>
          <RNText style={tx('500', wideHero ? 14.5 : 13, onHero.text, { marginTop: 3 })}>
            Ask for anything. Someone gets it done for you.
          </RNText>
          <Pressable
            onPress={openComposer}
            onPressIn={() => setAskPaused(true)}
            onFocus={() => setAskPaused(true)}
            onBlur={() => setAskPaused(false)}
            onPressOut={() => setAskPaused(false)}
            accessibilityRole="button"
            accessibilityLabel="Say what you need. Opens the new task screen"
            style={({ pressed }) => ({
              marginTop: 10,
              borderRadius: 16,
              paddingHorizontal: 15,
              paddingVertical: 10,
              minHeight: wideHero ? 56 : 54,
              flexDirection: 'row',
              alignItems: wideHero ? 'center' : 'flex-start',
              gap: 10,
              // THEME_AUDIT 35: the mode's own surface and muted, in both themes.
              backgroundColor: t.colors.surface,
              borderWidth: t.isDark ? 1 : 0,
              borderColor: t.colors.line,
              transform: [{ scale: pressed ? 0.985 : 1 }],
            })}
          >
            <RotatingExample
              prefix={wideHero ? 'Type it your way: ' : 'Tap to type it your way: '}
              paused={askPaused}
              style={{ ...tx('400', 15, t.colors.muted, { flex: 1, lineHeight: 22 }) }}
            />
            <View style={{ height: 38, borderRadius: 12, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: t.colors.btn }}>
              <RNText style={tx('800', 14, t.colors.onBtn)}>Post</RNText>
              <Icon name="chevronRight" size={15} color={t.colors.onBtn} strokeWidth={2.4} />
            </View>
          </Pressable>
          {features.emergency ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 8 }}>
            {/* The Emergency control (docs/design/now-button): a small red pill, first in the row. Opens the Emergency sheet. */}
            <Pressable
              onPress={() => setNowSheet({ choice: null })}
              accessibilityRole="button"
              accessibilityLabel="Emergency: need help right now"
              testID="now-button"
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              style={({ pressed }) => ({
                height: 32,
                borderRadius: 999,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 10,
                backgroundColor: t.colors.nowFill,
                borderWidth: 1.5,
                borderColor: t.colors.onNow,
                transform: [{ scale: pressed ? 0.96 : 1 }],
              })}
            >
              <Icon name="siren" size={14} color={t.colors.onNow} />
              <RNText style={tx('800', 12.5, t.colors.onNow)}>Emergency</RNText>
            </Pressable>
          </View>
          ) : null}
          {/* Decision 3: "Why hiring here is safer" is one line; the same words open in a sheet. */}
          <View style={wideHero ? undefined : { marginTop: -4 }}><TrustLine worker={false} onPress={() => setSafeOpen(true)} /></View>
        </View>
        {wideHero ? <HeroArt size={artSize} /> : null}
      </View>
    </HeroCard>
  );

  const only = (
    <OnlyOnTaskDrop
      onHunt={() => go('aiPost', { prompt: 'Find me ', hunt: true })}
      onBigDay={() => go('bigDay')}
      // Each says which Only on TaskDrop kind it is, so the server can mark the post (Unique, option 2).
      onPrompt={(prompt, idea) => go('aiPost', { prompt, idea })}
    />
  );

  const ideas = (
    <IdeasToPost
      // A poster idea (D29) is an Only on TaskDrop kind; a template or an everyday errand is not.
      onPick={(x) => go('aiPost', { prompt: x.prompt, ...(x.when ? { when: x.when } : null), ...(x.kind === 'idea' ? { idea: 'idea' } : null) })}
      // Explore's list opens on Ideas, which holds every template and idea.
      onSeeAll={() => go('explore', { focusSearch: Date.now() })}
    />
  );

  const sheets = (
    <>
      <NowSheet visible={nowSheet !== null} onClose={() => setNowSheet(null)} initialChoice={nowSheet?.choice ?? null} />
      <SafeSheet visible={safeOpen} onClose={() => setSafeOpen(false)} worker={false} />
      <LiveSheet
        visible={liveOpen}
        onClose={() => setLiveOpen(false)}
        place={place}
        pulse={shownPulse}
        helpersWithin={withinKm}
        posted={posted}
        trending={trending}
        onPostLike={postLike}
        onBusy={busyPick}
      />
      <LocationSheet
        visible={pickPlace}
        askForDetails={false}
        onCancel={() => setPickPlace(false)}
        onPick={(p) => void choosePlace(p)}
      />
    </>
  );

  if (desktop) {
    // Needs you now as a short table: what is theirs to do first, then what waits on someone else.
    const rank = (s: PublishedStep) => (s.tone === 'accent' ? 0 : s.tone === 'signal' ? 1 : 2);
    // One row per post: a crew's helpers fold into one row that opens the crew page (lib/crewCards, owner 3 Dec).
    const units = groupPosts(active ?? [], (id) => offers.get(id) ?? 0);
    const rows = units
      .map((u) => {
        if (u.kind === 'solo') {
          const task = u.task;
          return { task, offers: offers.get(task.id) ?? 0, fresh: fresh.get(task.id) ?? 0, step: nextStep(task, offers.get(task.id) ?? 0) };
        }
        const step: PublishedStep = {
          line: `${u.summary.label} · ${u.summary.state}`,
          button: 'Open the crew',
          tone: u.summary.needYou > 0 ? 'accent' : u.summary.tone === 'problem' ? 'signal' : 'muted',
        };
        const crewOffers = u.tasks.reduce((n, x) => n + (x.status === 'OPEN' ? (offers.get(x.id) ?? 0) : 0), 0);
        return { task: u.lead, offers: crewOffers, fresh: 0, step };
      })
      .sort((a, b) => rank(a.step) - rank(b.step))
      // Three rows keep Home calm (1.19 R); "All N in My tasks" opens the full list.
      .slice(0, 3);

    // Task 1.27: the live map leads the page, the composer over its left side. Without an area the map still
    // shows (a default city) and its card asks for the area; it is never hidden.
    const areaName = myArea ? (pickedPlaceName(myArea.label) ?? myArea.label) : null;
    const pins = (people.list ?? []).map((w) => personPin(w, people.now)).filter((p): p is JobPin => p !== null);
    const openPeopleMap = () =>
      myArea ? go('nearMap', { mode: 'people', centre: { lat: myArea.lat, lng: myArea.lng }, radiusKm: NEAR_PEOPLE_KM }) : go('explore');
    const nearest = (people.list ?? []).reduce((m, w) => Math.min(m, w.km), Infinity);
    const nearestText = Number.isFinite(nearest) ? (nearest < 1 ? 'under 1 km' : `${nearest.toFixed(nearest < 10 ? 1 : 0)} km`) : null;
    const mapCard = !myArea ? (
      <MapHeroCard
        title={myAreaLoaded ? 'See workers near you' : 'Finding your area…'}
        sub="Set your area so workers near you see your posts"
        action="Set your area"
        onAction={() => setPickPlace(true)}
      />
    ) : (
      <MapHeroCard
        live={counts ? `${counts.live} active now` : null}
        title={
          !counts
            ? `Workers near ${areaName ?? 'you'}`
            : counts.n === 0
              ? `No workers within ${NEAR_PEOPLE_KM} km yet`
              : `${peopleCountText(counts.n)} ${counts.n === 1 ? 'worker' : 'workers'} within ${NEAR_PEOPLE_KM} km`
        }
        sub={
          counts && counts.n === 0
            ? 'Post a task: people online can still send offers'
            : nearestText
              ? `Nearest is ${nearestText} away`
              : null
        }
        action="Open the full map"
        onAction={openPeopleMap}
      />
    );
    const composer = (
      <View style={{ flex: 1, gap: 16 }}>
        <PanelTitle title="What do you need done?" onHow={() => go('intro', { replay: true, side: 'hire' })} />
        <RNText style={tx('500', desktopUi.type.body.fontSize, t.colors.muted, { lineHeight: 22 })}>Ask for anything. Someone gets it done for you.</RNText>
        <Pressable
          onPress={openComposer}
          onHoverIn={() => setAskPaused(true)}
          onHoverOut={() => setAskPaused(false)}
          onFocus={() => setAskPaused(true)}
          onBlur={() => setAskPaused(false)}
          accessibilityRole="button"
          accessibilityLabel="Say what you need. Opens the new task screen"
          style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
            minHeight: 96,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: hovered ? t.colors.accent : t.colors.line,
            backgroundColor: t.colors.bg,
            paddingHorizontal: 16,
            paddingVertical: 14,
          })}
        >
          <RotatingExample prefix="Type it your way: " paused={askPaused} style={{ ...tx('400', desktopUi.type.body.fontSize, t.colors.muted, { lineHeight: 22 }) }} />
        </Pressable>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <DeskButton label="Post task" onPress={openComposer} icon="chevronRight" flex a11y="Post a task. Opens the new task screen" />
          {/* The Emergency control (docs/design/now-button): opens the Emergency sheet. */}
          {features.emergency ? (
          <DeskButton
            label="Emergency"
            kind="emergency"
            icon="siren"
            testID="now-button"
            a11y="Emergency: need help right now"
            onPress={() => setNowSheet({ choice: null })}
          />
          ) : null}
        </View>
        <View style={{ flex: 1 }} />
        <PanelTrust worker={false} onPress={() => setSafeOpen(true)} />
      </View>
    );
    const newest = posted.find((p) => p.title.trim().length > 0) ?? null;
    const newestWhere = newest ? (newest.loc_lat === null ? 'Remote' : roughPlace(newest.loc_label)) : null;
    const busyLine = trending
      .slice(0, 3)
      .map((c) => c.category)
      .join(', ');
    const openLive = () => setLiveOpen(true);

    return (
      <>
      <View style={{ paddingHorizontal: 20, paddingTop: 24, paddingBottom: 48, width: '100%', maxWidth: HOME_COLUMN_MAX, alignSelf: 'center', gap: 32 }}>
        {header === undefined ? areaBar(false) : header}
        <HomeMapHero
          testID="home-hire-map"
          map={(left) => (
            <JobsMap
              me={myArea}
              pins={pins}
              selectedId={null}
              onSelect={openPeopleMap}
              ringKm={NEAR_PEOPLE_KM}
              tone="people"
              fill={{ top: 0, bottom: 0, left }}
              startZoom={myArea ? 12 : 11}
            />
          )}
          panel={composer}
          overlay={<MapShortcuts worker={false} overlay />}
          card={mapCard}
        />
        {/* The live numbers once each (1.19 R): Just posted, Done today, Busy on TaskDrop. The live sheet holds each
            list in full, with "post one like it" and the busy categories. */}
        <View testID="home-live-row" style={{ flexDirection: 'row', gap: 16 }}>
          <StatTile
            label="Just posted"
            dot
            line={newest ? [newest.title, newestWhere].filter(Boolean).join(' · ') : 'Nothing new yet'}
            value={newest ? rupees(newest.benchmark_minor / 100) : null}
            onPress={openLive}
            a11y={newest ? `Just posted: ${newest.title}. Opens what is live near you` : 'Just posted. Opens what is live near you'}
          />
          <StatTile
            label="Done today"
            big
            line={areaName ? `near ${areaName}` : 'on TaskDrop'}
            value={shownPulse ? String(shownPulse.doneToday) : '–'}
            onPress={openLive}
            a11y={`${shownPulse ? shownPulse.doneToday : 'No'} tasks done today. Opens what is live near you`}
          />
          <StatTile
            label="Busy on TaskDrop"
            line={busyLine || 'Quiet right now'}
            onPress={openLive}
            a11y={`Busy on TaskDrop: ${busyLine || 'quiet right now'}. Opens what is live near you`}
          />
        </View>
        <HomeNewHereCard />
        {rows.length > 0 ? (
          <PublishedTable
            rows={rows}
            total={postCount}
            onOpen={(task) => (task.crew_id ? go('crew', { crewId: task.crew_id, member: true }) : openPostedTask(task, go))}
            onManage={() => go('myTasks')}
          />
        ) : null}
        {/* Owner, 28 Nov: Only on TaskDrop high on the page; Help improve TaskDrop closes it. */}
        {only}
        {ideas}
        {footer}
        <HomeImproveCard />
      </View>
      {sheets}
      </>
    );
  }

  return (
    <>
      <View style={{ paddingHorizontal: 20 }}>
        {areaBar(false)}
        {/* Review fix I18/A17: the ask box comes first; Just posted is one slim row under it. */}
        {hero}
        <HomeNewHereCard />
        <JustPosted tasks={posted} onOpenList={() => setLiveOpen(true)} />

        {/* Task 1.29 (owner, 5 Dec): no map on Hire Home; the area pill opens it. No "All N in My tasks" link: the
            My tasks tab is the way in. */}
        <HomeNeedsNow items={needs} side="hire" onPick={pickNeed} />

        {/* D22 H1: what only TaskDrop does, as big icons. Owner, 28 Nov: high on the page, where "Help improve
            TaskDrop" used to be. */}
        {only}

        {/* Decision 1: one Ideas block with chips (poster ideas, Quick templates, Everyday). */}
        {ideas}

        {sheets}
      </View>
      {footer}
      {/* Owner, 28 Nov: a small "Help improve TaskDrop" card closes the page (the full board is on Profile). The room
          under it keeps the drop button off it. */}
      <View style={{ paddingHorizontal: 20, paddingBottom: 132 }}>
        <HomeImproveCard />
      </View>
    </>
  );
}

/** How long the Just posted row holds each task. */
const TICKER_HOLD_MS = 3500;

/**
 * A news-style row of what other people are posting right now, so a new customer sees what the app is for. One
 * task at a time, so no title is ever cut mid-word: the title ends in an ellipsis when long and the price stays
 * whole; a tap opens the live sheet with the full list. Reduced motion shows the newest still. Nothing renders
 * until there is something real to show. (The desktop Home has the Just posted tile under its map instead, task 1.27.)
 */
function JustPosted({ tasks, onOpenList }: { tasks: Task[]; onOpenList: () => void }) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const [at, setAt] = useState(0);
  const shown = useRef(new Animated.Value(1)).current;
  const rows = tasks.filter((r) => r.title.trim().length > 0);
  const turns = reduced ? 1 : Math.min(rows.length, 12);

  // One task at a time: the next rises in after a short hold.
  useEffect(() => {
    if (turns < 2) return;
    const id = setInterval(() => setAt((i) => i + 1), TICKER_HOLD_MS);
    return () => clearInterval(id);
  }, [turns]);
  const index = at % turns;
  useEffect(() => {
    if (turns < 2) {
      shown.setValue(1);
      return;
    }
    shown.setValue(0);
    const anim = Animated.timing(shown, { toValue: 1, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== 'web' });
    anim.start();
    return () => anim.stop();
  }, [index, turns, shown]);

  if (rows.length === 0) return null;

  const row = rows[index] ?? rows[0]!;

  return (
    <Pressable
      onPress={onOpenList}
      accessibilityRole="button"
      accessibilityLabel="Tasks people are posting. Opens the list"
      style={({ pressed }) => [
        cardSurface(t, 12),
        { marginTop: 10, height: 40, flexDirection: 'row', alignItems: 'center', overflow: 'hidden', opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, height: '100%', borderRightWidth: 1, borderRightColor: t.colors.line }}>
        <LiveDot size={7} />
        <RNText style={tx('800', 12, t.colors.accentDeep)}>Just posted</RNText>
      </View>
      <Animated.View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'center',
          paddingLeft: 12,
          opacity: shown,
          transform: [{ translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }],
        }}
      >
        {/* The title gives way with an ellipsis; the price is always whole. */}
        <RNText style={tx('600', 13, t.colors.ink, { flexShrink: 1, minWidth: 0 })} numberOfLines={1}>
          {row.title}
        </RNText>
        {row.benchmark_minor > 0 ? <RNText style={tx('700', 13, t.colors.ink, { flexShrink: 0, paddingRight: 2 })} numberOfLines={1}>{` · ${rupees(row.benchmark_minor / 100)}`}</RNText> : null}
      </Animated.View>
      <View style={{ paddingHorizontal: 10 }}>
        <Icon name="chevronRight" size={15} color={t.colors.muted} />
      </View>
    </Pressable>
  );
}

/**
 * Where you are, like a delivery app: the area in bold, a line under it, tap
 * to search or use your location. Both sides of the app show it -- workers to
 * find jobs near them, posters to reach workers near them. `right`: the live pill (task 1.19 F).
 */
/** The least room the area (pin, place name, line under it) gets beside the live pill before the pill wraps.
 *  The web needs less, to keep the pill on the same row at 390 wide as the Android app does; the place name stays whole. */
const AREA_MIN = Platform.OS === 'web' ? 155 : 210;

function AreaBar({
  label,
  sub,
  onPress,
  flush = false,
  pending = false,
  inHeader = false,
  right,
}: {
  label: string | null;
  /** The area is still being read: say so, rather than asking for one. */
  pending?: boolean;
  sub: (area: string | null, areaName: string | null) => string;
  onPress: () => void;
  /** Already inside a padded column. */
  flush?: boolean;
  /** Drawn in the desktop page header's left slot (D31 web boards): just the picker, no row around it. */
  inHeader?: boolean;
  /** Beside the area, on the right of the row (the live pill). */
  right?: React.ReactNode;
}) {
  const t = useTheme();
  const area = label ? roughPlace(label) : null;
  // B176: the header names the place they picked ("Madhapur, Ward 104 Kondapur, ..." is Madhapur).
  const areaName = label ? pickedPlaceName(label) : null;
  const bar = (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={area ? `Your area: ${area}. Change` : 'Set your area'}
      style={({ pressed }) => ({
        // Owner, 28 Nov: the area comes first. It keeps at least AREA_MIN px, so on a phone the live pill drops to its
        // own line under it rather than squeezing the place name to nothing.
        flexGrow: inHeader ? undefined : 1,
        flexShrink: inHeader ? undefined : 1,
        flexBasis: inHeader ? undefined : AREA_MIN,
        minWidth: 0,
        alignSelf: inHeader ? 'flex-start' : undefined,
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: inHeader ? 0 : 6,
        gap: 10,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View style={{ width: 36, height: 36, borderRadius: 999, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="pin" size={17} color={t.colors.accentDeep} />
      </View>
      <View style={inHeader ? { flexShrink: 1 } : { flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <RNText style={tx('800', 16, t.colors.ink, { letterSpacing: -0.2, flexShrink: 1 })} numberOfLines={1}>
            {areaName ?? (pending ? 'Finding your area…' : 'Set your location')}
          </RNText>
          <View style={{ transform: [{ rotate: '90deg' }] }}>
            <Icon name="chevronRight" size={14} color={t.colors.ink} />
          </View>
        </View>
        <RNText style={tx('400', 12.5, t.colors.muted, { marginTop: 1 })} numberOfLines={1}>
          {sub(area, areaName)}
        </RNText>
      </View>
    </Pressable>
  );
  // The Android app is offered in the desktop side menu now (D31), not beside the area.
  if (inHeader) return bar;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 6, marginHorizontal: flush ? 0 : 20, marginTop: 4 }}>
      {bar}
      {right}
    </View>
  );
}

// ------------------------------------------------------------- earning ------

const RADII = [5, 10, 25, 50];

/**
 * The worker's home (task 1.19 F): the area with a live count, one hero (level, jobs on the go, the job search and
 * the pay promise), what needs them now, the jobs map card, one "Jobs for you" list with chips (For you, Near you
 * with the radius, Remote, Today) and the Ways to earn rail. The list opens on Near you for a worker with no skills
 * and on For you once they have some (decision 5).
 */
function EarnTop() {
  const t = useTheme();
  const { go } = useNav();
  const { commission } = useFees();
  const { flash } = useActions();
  const { userId, guest } = useAuth();
  const [stats, setStats] = useState<MyStats | null>(null);
  const [rating, setRating] = useState(0);
  const [skills, setSkills] = useState<string[] | null>(null);
  // The area already known this session (P1-13): Hire Home or Explore may have read it, so it shows at once
  // instead of "Set your location" while this side's own reads are still on their way.
  const known = peekArea(userId ?? (guest ? 'guest' : null));
  const [place, setPlace] = useState<{ label: string; lat: number; lng: number } | null>(known ?? null);
  // Whether the area is known yet (read, or remembered): until then the bar says so, not "Set your location".
  const [placeKnown, setPlaceKnown] = useState(known !== undefined);
  // The distance is Find work's own (one shared setting), so every jobs figure counts the same circle.
  const jobFilters = useJobFilters();
  const radius = jobFilters.km;
  const setRadius = (km: number) => setJobFilters({ ...jobFilters, km });
  const [pickPlace, setPickPlace] = useState(false);
  const [recs, setRecs] = useState<TaskWithPoster[] | null>(null);
  const [near, setNear] = useState<(TaskWithPoster & { km: number })[] | null>(null);
  // When `near` was read: the desktop map's pins age from it (new, today, older).
  const [nearAt, setNearAt] = useState(0);
  const [remote, setRemote] = useState<TaskWithPoster[] | null>(null);
  const [urgent, setUrgent] = useState<TaskWithPoster[] | null>(null);
  const [saved, setSavedIds] = useState<Set<string>>(new Set());
  // The saved job waiting on "Remove from saved?" (owner, 28 Nov): saving is one tap, removing asks first.
  const [unsaveId, setUnsaveId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});
  // Phone Tasks for you (task 1.29): three to start, each "Show 5 more" adds five.
  const [phoneShown, setPhoneShown] = useState(3);
  const [safeOpen, setSafeOpen] = useState(false);
  // The chip they tapped; until then the list opens on the one their skills call for (lib/homeJobs).
  const [pickedChip, setPickedChip] = useState<JobsChip | null>(null);
  // A guest with no area yet has nothing to be "near": the list opens on a few real open jobs instead of a second
  // "Set your area" card (the one prompt is the area bar at the top).
  const chip = pickedChip ?? (guest && !place ? 'you' : shownJobsChip(null, skills));
  // Bumped by each Home load: the area-dependent lists re-read on it.
  const [listTick, setListTick] = useState(0);
  const workerNeeds = useWorkerNeeds();
  const pickNeed = useWorkerNeedPick(workerNeeds.rows);
  // Tasks this worker already sent an offer on: their button says Edit offer.
  const offers = useMyOffers(
    userId,
    [...(recs ?? []), ...(near ?? []), ...(remote ?? []), ...(urgent ?? [])].map((x) => x.id),
    !guest,
  );

  const load = useCallback(async () => {
    if (!userId && !guest) return;
    // Remote work does not depend on the profile, so it is asked for beside it, posters attached (J2).
    const remoteAsked = listWithPosters('remoteTasks', { limit: 8 }, () => remoteTasks(8)).catch((): Task[] => []);
    // A guest has no stats or profile of their own; their saves sit on the phone.
    const [s, p, ids] = userId
      ? await Promise.all([
          myStats('worker').catch(() => null),
          getProfile(userId).catch(() => null),
          listSavedTaskIds().catch(() => new Set<string>()),
        ])
      : [null, null, new Set(await listGuestSaves())];
    setStats(s);
    setRating(Number(p?.worker_rating_avg ?? 0));
    setSkills(p?.skills ?? []);
    setSavedIds(ids);
    // A guest's area sits on the device (B87); read it once, then the pin they pick stays in state.
    const guestSaved = userId ? null : await readGuestArea();
    setPlace((cur) => {
      if (!userId) {
        const g = cur ?? guestSaved;
        rememberArea('guest', g);
        return g;
      }
      // The profile read failed: keep what is known rather than asking for the area again.
      if (!p) return cur;
      const next = areaFromProfile(p);
      rememberArea(userId, next);
      // Same pin as before: keep the object, so the nearby list isn't refetched.
      return sameArea(cur, next) ? cur : next;
    });
    setPlaceKnown(true);
    // The skills and urgent lists depend on the area, so they are read below, once the area is known.
    setListTick((n) => n + 1);
    // Posters came in the same answer; a task no longer visible has dropped out.
    setRemote((await remoteAsked) as TaskWithPoster[]);
  }, [userId, guest]);

  useHomeLoad(load);

  // What fits the worker's skills and what is needed today, in reach of the area they chose: in-person jobs only
  // within the radius, remote ones from anywhere (B156: these showed jobs in Pune and Kuala Lumpur to a worker in
  // Hyderabad). Re-read on every Home load and whenever the area, the radius or the skills change. With no area
  // set yet, only remote jobs are shown (W2-20).
  const skillsKey = (skills ?? []).join('\n');
  useEffect(() => {
    if (listTick === 0) return;
    let alive = true;
    const reach = place ? { lat: place.lat, lng: place.lng, radiusKm: radius } : null;
    const mySkills = skillsKey ? skillsKey.split('\n') : [];
    // No area yet (B156 / W2-20): only remote jobs, so more are asked for and the in-person ones dropped.
    // A guest with no area sees the newest open jobs from the city (the guest read of D15), in person or remote.
    const guestOpen = guest && !reach;
    // Each list comes with its posters in the same answer, and the two travel together (J2); a task no longer
    // visible drops out. A guest's newest open jobs keep the old two reads.
    const recLimit = reach ? 8 : 30;
    const urgLimit = reach ? 6 : 30;
    void Promise.all([
      guestOpen
        ? listOpenTasks(8, 'request').then((rows) => attachPosters(rows)).catch((): TaskWithPoster[] => [])
        : listWithPosters('recommendedTasks', reach ? { skills: mySkills, limit: recLimit, near: reach } : { skills: mySkills, limit: recLimit }, () =>
            recommendedTasks(mySkills, recLimit, reach),
          ).catch((): TaskWithPoster[] => []),
      listWithPosters('urgentTasks', reach ? { limit: urgLimit, near: reach } : { limit: urgLimit }, () => urgentTasks(urgLimit, reach)).catch(
        (): TaskWithPoster[] => [],
      ),
    ])
      .then(([r0, urg0]) => {
        const r = guestOpen ? r0 : inReachWithoutArea(r0, reach !== null, 8);
        const urg = inReachWithoutArea(urg0, reach !== null, 6);
        if (!alive) return;
        setRecs(r);
        setUrgent(urg);
      })
      .catch(() => {
        if (!alive) return;
        setRecs((cur) => cur ?? []);
        setUrgent((cur) => cur ?? []);
      });
    return () => {
      alive = false;
    };
  }, [listTick, place, radius, skillsKey, guest]);


  // Work near the worker's chosen area, re-read whenever the area or the
  // radius changes. Nearest first.
  useEffect(() => {
    if (!place) {
      setNear([]);
      return;
    }
    let alive = true;
    setNear(null);
    // The same read the Find work card makes (shared for a few seconds), so the count under it is the same figure.
    void readNearJobs(place, radius)
      .then((rows) => {
        if (!alive) return;
        setNearAt(Date.now());
        setNear(rows);
      })
      .catch(() => alive && setNear([]));
    return () => {
      alive = false;
    };
  }, [place, radius]);

  const w = stats && stats.role === 'worker' ? stats : null;
  // J7: the level and tasks on the go from the last read show at once, with an "updating" dot, until the fresh read.
  const levelKnown = useLastKnown<{ jobsDone: number; rating: number; live: number }>(
    guest ? null : knownKey(userId, 'level'),
    w ? { jobsDone: w.jobsDone, rating, live: w.jobsLive } : null,
  );
  const level = levelFor(levelKnown.value?.jobsDone ?? 0, levelKnown.value?.rating ?? 0);

  const toggleSave = async (id: string) => {
    // Already saved: ask before removing it. Saving stays one tap.
    if (saved.has(id)) return void setUnsaveId(id);
    await writeSave(id, true);
  };

  const writeSave = async (id: string, on: boolean) => {
    setSavedIds((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
    if (guest) return void setGuestSaved(id, on);
    await setSaved(id, on).catch((e) => flash(e instanceof Error ? e.message : 'Could not save'));
  };

  const choosePlace = async (picked: PickedPlace) => {
    setPickPlace(false);
    if (picked.lat === null || picked.lng === null) return flash('Drop a pin on the map to set your area');
    const next = { label: picked.area || picked.label, lat: picked.lat, lng: picked.lng };
    setPlace(next);
    setPlaceKnown(true);
    rememberArea(userId ?? 'guest', next);
    if (!userId) {
      await saveGuestArea(next);
      return;
    }
    await updateProfile(userId, { locLabel: next.label, locLat: next.lat, locLng: next.lng }).catch((e) =>
      flash(e instanceof Error ? e.message : 'Could not save your area'),
    );
  };
  useAskLocationOnArrival({ signedIn: !!userId || guest, hasPlace: !!place, ready: placeKnown, onFound: choosePlace });

  // Two per chip to start with; "Show more" opens the rest in place. On a desktop two is one full row of the main
  // column beside the rail (the page-wide column count left a lone card on a second row, 1.19 R).
  const { desktop } = useLayout();
  const FIRST = 2;
  const more = (key: string, total: number) =>
    total > FIRST ? (
      <Pressable
        onPress={() => setShowAll((m) => ({ ...m, [key]: !m[key] }))}
        accessibilityRole="button"
        style={({ pressed }) => ({
          marginTop: 10,
          alignSelf: 'center',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingVertical: 8,
          paddingHorizontal: 16,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: t.colors.line,
          backgroundColor: t.colors.surface,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <RNText style={tx('700', 12.5, t.colors.accentDeep)}>
          {showAll[key] ? 'Show less' : `Show ${total - FIRST} more`}
        </RNText>
      </Pressable>
    ) : null;
  const firstFew = <T,>(key: string, rows: T[]) => (showAll[key] ? rows : rows.slice(0, FIRST));

  const card = (task: TaskWithPoster, i: number, km?: number) => (
    <WorkCard
      key={task.id}
      task={task}
      index={i}
      km={km}
      saved={saved.has(task.id)}
      quoted={offers.has(task.id)}
      commission={commission}
      onOpen={() => go('taskDetail', { row: taskToFeedRow(task) })}
      // Apply opens the task page on its offer box (task 1.32 A): the task and the offer in one place.
      onApply={() => go('taskDetail', { row: taskToFeedRow(task), focus: 'offer' })}
      onToggleSave={() => void toggleSave(task.id)}
    />
  );

  const areaName = place ? pickedPlaceName(place.label) : null;
  // The same words as the Find work card ("114 jobs within 10 km"), from the same read and filters.
  const pillText = place && near !== null ? (near.length === 0 ? 'No tasks near you yet' : jobsSummary(near.filter((r) => matchesJob(r, jobFilters)).length, 0, radius, 'local', { near: capped(near.length, FIND_WORK_LIMIT) })) : null;

  const areaBar = (inHeader: boolean) => (
    <AreaBar
      label={place?.label ?? null}
      pending={!placeKnown}
      sub={(a, n) => (a && a !== n ? `${a} · tasks near you` : a ? 'Showing tasks near you' : 'To show tasks near you')}
      onPress={() => setPickPlace(true)}
      flush={inHeader}
      inHeader={inHeader}
      right={!inHeader && pillText ? <LivePill text={pillText} onPress={() => go('explore')} label={`${pillText}. Opens the map`} /> : undefined}
    />
  );
  // Desktop (WebEarn): the area on the left of the page header and the job search in its middle. Enter opens the
  // Find work list with those words; an empty search opens it with the cursor in its search box, as the phone's
  // search pill does.
  const header = useDesktopHeaderPortal({
    left: desktop ? areaBar(true) : undefined,
    center: desktop ? (
      <HeaderSearch
        placeholder="Search tasks: data entry, logo, tutoring…"
        label="Search tasks"
        onSubmit={(q) => go('explore', q ? { q } : { focusSearch: Date.now() })}
      />
    ) : undefined,
  });

  /* Where you stand, in one hero: level, jobs on the go, the job search (phones; the desktop header has it) and the
     pay promise. */
  const levelCard = (
    <HeroCard radius={desktop ? 16 : 24} padding={18} watermark={false} ringSize={200}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <RNText style={tx('700', 12, onHero.text, { flex: 1 })}>Find your next task</RNText>
        {levelKnown.updating ? <UpdatingDot color={onHero.text} /> : null}
        {/* D22 H2: "How TaskDrop works" is the ? in the card's corner, as on the Hire side. */}
        <HowButton onPress={() => go('intro', { replay: true, side: 'earn' })} size={28} />
      </View>
      {/* A guest has no level yet ("Starter, 0 on the go" told them nothing): the card starts at the search. */}
      {guest ? null : (
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 14, marginTop: 6 }}>
        <View style={{ flex: 1 }}>
          <RNText style={tx('800', 26, onHero.text, { letterSpacing: -0.7 })}>{level.name}</RNText>
          <View
            style={{
              height: 6,
              borderRadius: 999,
              backgroundColor: 'rgba(255,255,255,0.25)',
              marginTop: 10,
              overflow: 'hidden',
            }}
          >
            <GrowBar pct={Math.round(level.progress * 100)} color={onHero.text} track="transparent" flush />
          </View>
          <RNText style={tx('500', 12, onHero.text, { marginTop: 8 })}>
            {level.next
              ? `${level.jobsToGo} task${level.jobsToGo === 1 ? '' : 's'}${level.ratingShort ? ` + ★ ${level.next.rating}` : ''} to ${level.next.name}`
              : 'Highest level'}
          </RNText>
        </View>
        <View style={{ alignItems: 'center', minWidth: 64 }}>
          <RNText style={tx('800', 30, onHero.text, { fontVariant: ['tabular-nums'] })}>{levelKnown.value?.live ?? 0}</RNText>
          <RNText style={tx('600', 11.5, onHero.text)}>on the go</RNText>
        </View>
      </View>
      )}
      {desktop ? null : (
        // Search lives on Find work; tapping here goes straight there with the cursor in its box.
        <Pressable
          onPress={() => go('explore', { focusSearch: Date.now() })}
          accessibilityRole="search"
          accessibilityLabel="Search tasks"
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 9,
            marginTop: 14,
            borderRadius: 999,
            backgroundColor: t.colors.surface,
            borderWidth: t.isDark ? 1 : 0,
            borderColor: t.colors.line,
            paddingLeft: 15,
            paddingRight: 5,
            paddingVertical: 5,
            transform: [{ scale: pressed ? 0.985 : 1 }],
          })}
        >
          <Icon name="search" size={17} color={t.colors.muted} />
          <RNText style={tx('400', 14, t.colors.muted, { flex: 1, paddingVertical: 8 })} numberOfLines={1}>
            Search tasks: data entry, logo, tutoring…
          </RNText>
          <View style={{ width: 38, height: 38, borderRadius: 999, backgroundColor: t.colors.btn, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="search" size={17} color={t.colors.onBtn} strokeWidth={2} />
          </View>
        </Pressable>
      )}
      {/* Decision 3: "Your pay is protected" is one line; the same words open in a sheet. */}
      <TrustLine worker onPress={() => setSafeOpen(true)} />
    </HeroCard>
  );

  // Cards in rows: the page-wide grid on phones and tablets, columns measured from the main column on a desktop.
  const cards = (rows: React.ReactNode) => (desktop ? <MeasuredGrid min={230}>{rows}</MeasuredGrid> : <Grid fill>{rows}</Grid>);

  const setAreaCard = (
    <Pressy
      onPress={() => setPickPlace(true)}
      style={{
        marginTop: 12,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        backgroundColor: t.colors.accentSoft,
        borderWidth: 1,
        borderColor: t.colors.accentBorder,
        borderRadius: 18,
        padding: 16,
      }}
    >
      <Icon name="pin" size={20} color={t.colors.accentDeep} />
      <View style={{ flex: 1 }}>
        <RNText style={tx('700', 14, t.colors.accentDeep)}>Set your area</RNText>
        <RNText style={tx('400', 12, t.colors.accentDeep, { marginTop: 2 })}>
          We’ll show tasks close to where you are
        </RNText>
      </View>
      <Icon name="chevronRight" size={16} color={t.colors.accentDeep} />
    </Pressy>
  );

  /** One chip's list: a shimmer while it loads, a plain line when it is empty, else the cards and Show more. */
  const jobList = (key: JobsChip, rows: (TaskWithPoster & { km?: number })[] | null, empty: React.ReactNode) =>
    rows === null ? (
      <Shimmer height={110} style={{ marginTop: 12 }} />
    ) : rows.length === 0 ? (
      <View style={[cardSurface(t), { marginTop: 12, padding: 16 }]}>{empty}</View>
    ) : (
      <>
        {cards(firstFew(key, nowFirst(rows)).map((task, i) => card(task, i, task.km)))}
        {more(key, rows.length)}
      </>
    );
  const line = (text: string) => <RNText style={tx('400', 12, t.colors.muted, { marginTop: 10 })}>{text}</RNText>;
  const plain = (text: string) => <RNText style={tx('400', 13, t.colors.muted)}>{text}</RNText>;
  const urgentCount = urgent?.length ?? 0;

  // Decisions 1 and 5: one list with chips replaces Matches your skills, Jobs near you, Remote & online and Needed
  // today. Each chip shows its own list, so no job is lost; the radius sits inside Near you.
  const jobsForYou = (
    <View testID="home-jobs-for-you">
      <SectionTitle title="Tasks for you" icon="star" action="Edit skills" onAction={() => go('profileEdit', { tab: 'skills' })} style={{ marginTop: desktop ? 0 : 32 }} />
      <ChipRow>
        {JOB_CHIPS.map((c) => (
          <Chip
            key={c.key}
            testID={`home-jobs-chip-${c.key}`}
            label={c.label}
            on={chip === c.key}
            count={c.key === 'today' ? urgentCount : undefined}
            onPress={() => setPickedChip(c.key)}
          />
        ))}
      </ChipRow>
      <ChipFade chip={chip}>
        {chip === 'you' ? (
          <>
            {line(guest ? 'Open tasks on TaskDrop right now' : skills && skills.length ? skills.slice(0, 3).join(' · ') : 'Add skills to your profile for sharper matches')}
            {jobList('you', recs, plain('Nothing open right now. Check back soon.'))}
          </>
        ) : chip === 'near' ? (
          place ? (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 }}>
                <RNText style={tx('600', 12.5, t.colors.muted, { flex: 1 })} numberOfLines={1}>
                  {areaName ? `Near ${areaName}` : 'Near you'}
                </RNText>
                <RadiusSegments radii={RADII} value={radius} onPick={setRadius} />
              </View>
              {jobList(
                'near',
                near,
                <>
                  <RNText style={tx('700', 14, t.colors.ink)}>No tasks within {radius} km yet</RNText>
                  <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4 })}>
                    {radius < 50 ? 'Widen the radius, or try Remote.' : 'Try Remote, or another area.'}
                  </RNText>
                </>,
              )}
            </>
          ) : guest ? null : (
            setAreaCard
          )
        ) : chip === 'remote' ? (
          <>
            {line('Work you can do from your phone or laptop')}
            {jobList('remote', remote, plain('No remote tasks open right now.'))}
          </>
        ) : (
          <>
            {line('Needed today · Urgent')}
            {jobList('today', urgent, plain('Nothing urgent right now. Check back soon.'))}
          </>
        )}
      </ChipFade>
    </View>
  );

  // Phone (task 1.29): one list, no chip row. It is the list the worker's skills and area call for, three at a time.
  const phoneRows: (TaskWithPoster & { km?: number })[] | null =
    chip === 'you' ? recs : chip === 'near' ? near : chip === 'remote' ? remote : urgent;
  const phoneLeft = phoneRows ? Math.max(0, phoneRows.length - phoneShown) : 0;
  const phoneJobs = (
    <View testID="home-jobs-for-you">
      <SectionTitle title="Tasks for you" icon="star" action="Edit skills" onAction={() => go('profileEdit', { tab: 'skills' })} style={{ marginTop: 32 }} />
      {chip === 'near' && !place ? (
        guest ? null : (
          setAreaCard
        )
      ) : (
        <>
          {line(
            chip === 'near'
              ? areaName
                ? `Near ${areaName}`
                : 'Near you'
              : guest
                ? 'Open tasks on TaskDrop right now'
                : skills && skills.length
                  ? skills.slice(0, 3).join(' · ')
                  : 'Add skills to your profile for sharper matches',
          )}
          {phoneRows === null ? (
            <Shimmer height={110} style={{ marginTop: 12 }} />
          ) : phoneRows.length === 0 ? (
            <View style={[cardSurface(t), { marginTop: 12, padding: 16 }]}>{plain('Nothing open right now. Check back soon.')}</View>
          ) : (
            <>
              {cards(nowFirst(phoneRows).slice(0, phoneShown).map((task, i) => card(task, i, task.km)))}
              {phoneLeft > 0 ? (
                <Pressable
                  onPress={() => setPhoneShown((n) => n + 5)}
                  accessibilityRole="button"
                  accessibilityLabel={`Show ${Math.min(5, phoneLeft)} more tasks`}
                  style={({ pressed }) => ({
                    marginTop: 12,
                    minHeight: 46,
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: t.colors.line,
                    backgroundColor: t.colors.surface,
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <RNText style={tx('700', 13.5, t.colors.accentDeep)}>{`Show ${Math.min(5, phoneLeft)} more · ${phoneLeft} left`}</RNText>
                </Pressable>
              ) : null}
            </>
          )}
        </>
      )}
    </View>
  );

  const sections = (
    <>
      {/* The map right under the level card, 300 tall, with the Tasks | Workers switch over it. */}
      <View testID="home-jobs-map" style={{ marginTop: 16 }}>
        <JobsNearHero onOpenMap={() => go('explore')} hideSetArea={guest} withSwitch />
      </View>

      {/* Your tasks, under the map (task 1.29); no "All in My work" link here. */}
      {workerNeeds.items.length > 0 ? (
        <View testID="home-needs-now" style={{ marginHorizontal: -20, marginTop: 8 }}>
          <NeedsNow items={workerNeeds.items.slice(0, 2)} onPick={pickNeed} desktop={false} side="earn" title="Your tasks" />
        </View>
      ) : null}

      {phoneJobs}

      <WaysToEarn onSearch={(q) => go('explore', { q })} onAddSkill={() => go('profileEdit', { tab: 'skills' })} />

      <Pressable
        onPress={() => go('explore')}
        style={{ alignSelf: 'center', marginTop: 18, marginBottom: 20 }}
        hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
        accessibilityRole="button"
      >
        <HitArea x={8} y={12} />
        <RNText style={tx('700', 13, t.colors.accentDeep)}>See every open task ›</RNText>
      </Pressable>

      {/* Owner, 28 Nov: "Help improve TaskDrop" at the bottom of the page, as on Hire Home. */}
      <View style={{ paddingBottom: 20 }}>
        <HomeImproveCard />
      </View>
    </>
  );

  const sheets = (
    <>
      <SafeSheet visible={safeOpen} onClose={() => setSafeOpen(false)} worker />
      <ConfirmDialog
        visible={unsaveId !== null}
        icon="bookmark"
        title="Remove from saved?"
        message="You can save it again any time."
        confirmLabel="Remove"
        cancelLabel="Keep it"
        onConfirm={() => {
          const id = unsaveId;
          setUnsaveId(null);
          if (id) void writeSave(id, false);
        }}
        onCancel={() => setUnsaveId(null)}
      />
      <LocationSheet
        visible={pickPlace}
        askForDetails={false}
        onCancel={() => setPickPlace(false)}
        onPick={(p) => void choosePlace(p)}
      />
    </>
  );


  if (desktop) {
    // Task 1.27: the live map of task price pins leads the page, "Find your next task" over its left side. Without
    // an area the map still shows (a default city) and its card asks for the area.
    const shownNear = near ? near.filter((r) => matchesJob(r, jobFilters)) : null;
    const pins = (shownNear ?? []).map((r) => jobPin(r, nearAt)).filter((x): x is JobPin => x !== null);
    const best = (shownNear ?? []).reduce((m, r) => Math.max(m, r.benchmark_minor), 0);
    const nearestKm = (shownNear ?? []).reduce((m, r) => Math.min(m, r.km), Infinity);
    const nearestText = Number.isFinite(nearestKm) ? (nearestKm < 1 ? 'under 1 km' : `${nearestKm.toFixed(nearestKm < 10 ? 1 : 0)} km`) : null;
    const mapCard = !place ? (
      <MapHeroCard
        title={placeKnown ? 'See tasks near you' : 'Finding your area…'}
        sub="Set your area to see tasks and prices near you"
        action="Set your area"
        onAction={() => setPickPlace(true)}
      />
    ) : (
      <MapHeroCard
        title={
          shownNear === null
            ? `Tasks near ${areaName ?? 'you'}`
            : shownNear.length === 0
              ? `No tasks within ${radius} km`
              : jobsSummary(shownNear.length, 0, radius, 'local', { near: capped(near?.length ?? 0, FIND_WORK_LIMIT) })
        }
        sub={
          shownNear && shownNear.length > 0
            ? `Top pay ${rupees(best / 100)}${nearestText ? ` · nearest ${nearestText} away` : ''}`
            : shownNear
              ? 'Widen the distance, or try remote work'
              : null
        }
        extra={
          <View style={{ marginTop: 4, alignSelf: 'flex-start' }}>
            <RadiusSegments radii={RADII} value={radius} onPick={setRadius} />
          </View>
        }
        action="Open the full map"
        onAction={() => go('explore')}
      />
    );
    const findPanel = (
      <View style={{ flex: 1, gap: 16 }}>
        <PanelTitle title="Find your next task" onHow={() => go('intro', { replay: true, side: 'earn' })} />
        <RNText style={tx('500', desktopUi.type.body.fontSize, t.colors.muted, { lineHeight: 22 })}>Tasks near you and online, from people who need them done.</RNText>
        {/* A guest has no level yet: the panel goes straight to the work. */}
        {guest ? null : (
          <View style={[cardSurface(t, 16), { padding: 16, flexDirection: 'row', alignItems: 'center', gap: 16 }]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <RNText style={tx('800', desktopUi.type.cardTitle.fontSize, t.colors.ink, { letterSpacing: desktopUi.type.cardTitle.letterSpacing })}>{level.name}</RNText>
                {levelKnown.updating ? <UpdatingDot /> : null}
              </View>
              <View style={{ height: 6, borderRadius: 999, backgroundColor: t.colors.surface2, marginTop: 8, overflow: 'hidden' }}>
                <GrowBar pct={Math.round(level.progress * 100)} color={t.colors.accent} track="transparent" flush />
              </View>
              <RNText style={tx('500', desktopUi.type.label.fontSize, t.colors.muted, { marginTop: 8 })} numberOfLines={1}>
                {level.next
                  ? `${level.jobsToGo} task${level.jobsToGo === 1 ? '' : 's'}${level.ratingShort ? ` + ★ ${level.next.rating}` : ''} to ${level.next.name}`
                  : 'Highest level'}
              </RNText>
            </View>
            <View style={{ alignItems: 'center', minWidth: 72 }}>
              <RNText style={tx('800', desktopUi.type.section.fontSize, t.colors.ink, { fontVariant: ['tabular-nums'] })}>{levelKnown.value?.live ?? 0}</RNText>
              <RNText style={tx('600', desktopUi.type.badge.fontSize, t.colors.muted)}>on the go</RNText>
            </View>
          </View>
        )}
        <DeskButton label="Find work" icon="search" onPress={() => go('explore', { focusSearch: Date.now() })} a11y="Find work. Opens the task list with search" />
        <View style={{ flex: 1 }} />
        <PanelTrust worker onPress={() => setSafeOpen(true)} />
      </View>
    );
    return (
      <>
        <View style={{ paddingHorizontal: 20, paddingTop: 24, paddingBottom: 48, width: '100%', maxWidth: HOME_COLUMN_MAX, alignSelf: 'center', gap: 32 }}>
          {header === undefined ? areaBar(false) : header}
          <View testID="home-jobs-map" style={{ gap: 16 }}>
            <HomeMapHero
              testID="home-earn-map"
              map={(left) => (
                <JobsMap
                  me={place}
                  pins={pins}
                  selectedId={null}
                  onSelect={(id) => {
                    const hit = (shownNear ?? []).find((r) => r.id === id);
                    if (hit) go('taskDetail', { row: taskToFeedRow(hit) });
                  }}
                  ringKm={radius}
                  fill={{ top: 0, bottom: 0, left }}
                  startZoom={place ? 12 : 11}
                />
              )}
              panel={findPanel}
              overlay={<MapShortcuts worker overlay />}
              card={mapCard}
            />
            <StreakLine />
          </View>
          <NeedsNow items={workerNeeds.items} onPick={pickNeed} desktop side="earn" title="Your tasks" />
          {/* What used to be the right rail: the work in hand, and how earning works, side by side. */}
          <View style={{ flexDirection: 'row', gap: 16, alignItems: 'stretch' }}>
            {userId ? (
              <View style={{ flex: 2, minWidth: 0 }}>
                <OnTheGoCard />
              </View>
            ) : null}
            <View style={{ flex: 1, minWidth: 0 }}>
              <EarnHowCard />
            </View>
          </View>
          {jobsForYou}
          <WaysToEarn onSearch={(q) => go('explore', { q })} onAddSkill={() => go('profileEdit', { tab: 'skills' })} />
          <Pressable
            onPress={() => go('explore')}
            style={{ alignSelf: 'center' }}
            hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
            accessibilityRole="button"
          >
            <HitArea x={8} y={12} />
            <RNText style={tx('700', desktopUi.type.label.fontSize, t.colors.accentDeep)}>See every open task ›</RNText>
          </Pressable>
          <HomeImproveCard />
        </View>
        {sheets}
      </>
    );
  }

  return (
    <View>
      {areaBar(false)}

      <View style={{ paddingHorizontal: 20, marginTop: 8 }}>{levelCard}</View>

      <View style={{ paddingHorizontal: 20 }}>
        {sections}
      </View>
      {sheets}
    </View>
  );
}

// ------------------------------------------------------------ v2 parts ------

/** A bar that grows to its value on view (SYS-Motion "bars fill 700 ms"). */
function GrowBar({
  pct,
  delay = 0,
  color,
  track,
  flush = false,
}: {
  pct: number;
  delay?: number;
  color?: string;
  track?: string;
  /** Already inside a track (fills it edge to edge, no top margin). */
  flush?: boolean;
}) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const grow = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) {
      grow.setValue(1);
      return;
    }
    const anim = Animated.timing(grow, {
      toValue: 1,
      duration: 1100,
      delay: 120 + delay,
      easing: Easing.bezier(0.65, 0, 0.35, 1),
      useNativeDriver: false,
    });
    anim.start();
    return () => anim.stop();
  }, [grow, reduced, delay]);
  const width = grow.interpolate({ inputRange: [0, 1], outputRange: ['0%', `${Math.max(0, Math.min(100, pct))}%`] });
  return (
    <View
      style={{
        height: 6,
        borderRadius: 999,
        backgroundColor: track ?? t.colors.surface2,
        marginTop: flush ? 0 : 8,
        overflow: 'hidden',
      }}
    >
      <Animated.View style={{ height: 6, borderRadius: 999, width, backgroundColor: color ?? t.colors.accent, opacity: color ? 1 : 0.9 }} />
    </View>
  );
}

/**
 * What a poster should do next with one of their tasks (plan D22, A4): a line and the one button. Colour by whose
 * move it is (decision 6): theirs in the mode's colour, waiting on someone else grey, a problem coral. A date that
 * has passed says so plainly instead of a red "overdue".
 */
function nextStep(task: Task, offers: number): PublishedStep {
  switch (task.status) {
    case 'OPEN':
      if (liveRound(task)) return { line: posterPill(task, offers, Date.now()).label, button: 'Open', tone: 'muted' };
      return offers > 0
        ? { line: `${offers} offer${offers === 1 ? '' : 's'} waiting`, button: 'Choose', tone: 'accent' }
        : { line: 'Waiting for offers', button: 'Open', tone: 'muted' };
    case 'LOCKED':
      return task.funded_at
        ? { line: 'Worker about to start', button: 'Open', tone: 'muted' }
        : payWait(task) !== 'pay'
          ? { line: statusBadge(task).label, button: 'Open', tone: 'muted' }
          : { line: 'Pay to start', button: 'Pay', tone: 'accent' };
    case 'TASK_STARTED':
      return { line: 'Work underway', button: 'Track', tone: 'muted' };
    case 'WORK_DONE':
      return { line: 'Work done · check it', button: 'Review', tone: 'accent' };
    case 'REVISION_REQUESTED':
      return { line: 'Changes asked', button: 'Open', tone: 'muted' };
    case 'OVERDUE':
      return { line: 'The date has passed', button: 'Open', tone: 'signal' };
    case 'DISPUTED':
      return { line: 'Problem reported', button: 'Open', tone: 'signal' };
    default:
      return { line: statusBadge(task).label, button: 'Open', tone: 'muted' };
  }
}

/** The ? on a Home card: opens "How TaskDrop works" (plan D22, H2). */
function HowButton({ onPress, size = 32 }: { onPress: () => void; size?: number }) {
  return (
    <Pressy
      onPress={onPress}
      label="How TaskDrop works"
      style={{
        width: size,
        height: size,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(255,255,255,0.18)',
      }}
    >
      <Icon name="help" size={Math.round(size * 0.55)} color={onHero.text} />
    </Pressy>
  );
}

/**
 * "Only on TaskDrop" (plan D22, H1): what other apps do not do, as big icons. Every one of them already exists.
 * Colours (THEME_AUDIT 34, task 1.19): the mode's own fills with their paired ink, so the icons read in light and
 * dark and Hire Home never shows Earn blue; gold is kept for verified only.
 */
function OnlyOnTaskDrop({
  onHunt,
  onBigDay,
  onPrompt,
}: {
  onHunt: () => void;
  onBigDay: () => void;
  onPrompt: (prompt: string, idea: IdeaKind) => void;
}) {
  const t = useTheme();
  const { desktop } = useLayout();
  const { features } = useAppConfig();
  // Desktop cards need ~170 px each; when five do not fit in one row (beside the right rail at laptop widths), use the
  // phone's icon-over-title tiles instead, which always fit five across, so the row never wraps 4+1 (task 1.19 S).
  const [rowW, setRowW] = useState(0);
  const cards = desktop && rowW >= 5 * 170 + 4 * 10;
  const opinions = TEMPLATES.find((x) => x.key === 'ask-people');
  const prices = TEMPLATES.find((x) => x.key === 'find-quotes');
  type OnlyItem = { icon: IconName; title: string; bg: string; ink: string; isNew?: boolean; hidden?: boolean; onPress: () => void };
  const items = ([
    { icon: 'search', title: 'Find it\nfor me', bg: t.colors.accentSoft, ink: t.colors.accentDeep, isNew: true, hidden: !features.hunt, onPress: onHunt },
    { icon: 'calendarCheck', title: 'Plan a\nbig day', bg: t.colors.btn, ink: t.colors.onBtn, hidden: !features.bigDays, onPress: onBigDay },
    { icon: 'users', title: 'Many\nhands', bg: t.colors.hero, ink: onHero.text, onPress: () => onPrompt('I need a few people together to ', 'many_hands') },
    { icon: 'chat', title: 'Get\nopinions', bg: t.colors.signalFill, ink: onHero.text, onPress: () => onPrompt(opinions?.prompt ?? 'Ask people which they prefer: ', 'opinions') },
    { icon: 'tag', title: 'Price\ncheck', bg: t.colors.btn, ink: t.colors.onBtn, onPress: () => onPrompt(prices?.prompt ?? 'Find 3 shops near me that sell ', 'price_check') },
  ] as OnlyItem[]).filter((x) => !x.hidden);
  if (desktop) {
    // Task 1.27: a section on the page (no card round it), five equal tiles in one row, icon over the title.
    return (
      <View testID="home-only-on-taskdrop" style={{ gap: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <RNText accessibilityRole="header" style={tx('800', desktopUi.type.section.fontSize, t.colors.ink, { letterSpacing: desktopUi.type.section.letterSpacing })}>Only on TaskDrop</RNText>
          <RNText style={tx('500', desktopUi.type.body.fontSize, t.colors.muted, { flex: 1 })} numberOfLines={1}>
            Things you can post here that other apps do not do.
          </RNText>
          {/* These are kinds of posts, so they carry the Ideas tag. */}
          <IdeaTag plural />
        </View>
        <View style={{ flexDirection: 'row', gap: 16 }}>
          {items.map((x) => (
            <Pressable
              key={x.title}
              onPress={x.onPress}
              accessibilityRole="button"
              accessibilityLabel={x.isNew ? `${x.title.replace('\n', ' ')}. New` : x.title.replace('\n', ' ')}
              style={({ hovered, pressed }: { pressed: boolean; hovered?: boolean }) => [
                cardSurface(t, 16),
                {
                  flex: 1,
                  minWidth: 0,
                  height: 120,
                  padding: 16,
                  justifyContent: 'space-between',
                  backgroundColor: hovered ? t.colors.surface2 : t.colors.surface,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: x.bg, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={x.icon} size={20} color={x.ink} strokeWidth={2.2} />
                </View>
                {x.isNew ? (
                  <View style={{ borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: t.colors.signalFill }}>
                    <RNText style={tx('800', desktopUi.type.badge.fontSize, onHero.text)}>New</RNText>
                  </View>
                ) : null}
              </View>
              <RNText style={tx('700', desktopUi.type.body.fontSize, t.colors.ink, { lineHeight: 22 })} numberOfLines={1}>
                {x.title.replace('\n', ' ')}
              </RNText>
            </Pressable>
          ))}
        </View>
        {features.hunt ? (
        <RNText style={tx('500', desktopUi.type.body.fontSize, t.colors.muted, { lineHeight: 21 })}>
          <RNText style={tx('700', desktopUi.type.body.fontSize, t.colors.accentDeep)}>Find it for me: </RNText>
          many people look at once, you pay only the one who finds it.
        </RNText>
        ) : null}
      </View>
    );
  }
  return (
    <View testID="home-only-on-taskdrop" style={[cardSurface(t, 20), { marginTop: 28, padding: 16 }]}>
      {/* Owner, 28 Nov: a clear heading, the same size as the page's other section titles, with one line under it. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ width: 28, height: 28, borderRadius: 10, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="star" size={15} color={t.colors.accentDeep} />
        </View>
        <RNText accessibilityRole="header" style={tx('800', 18, t.colors.ink, { letterSpacing: -0.35, flex: 1 })}>Only on TaskDrop</RNText>
        {/* These are kinds of posts, so they carry the Ideas tag. */}
        <IdeaTag plural />
      </View>
      <RNText style={tx('500', 12.5, t.colors.muted, { marginTop: 4 })}>Things you can post here that other apps do not do.</RNText>
      <View
        onLayout={desktop ? (e) => setRowW(Math.round(e.nativeEvent.layout.width)) : undefined}
        style={{ flexDirection: 'row', flexWrap: 'nowrap', marginTop: 16, gap: cards ? 10 : 6 }}
      >
        {items.map((x) => (
          <Pressy
            key={x.title}
            onPress={x.onPress}
            scaleTo={0.94}
            label={x.isNew ? `${x.title.replace('\n', ' ')}. New` : x.title.replace('\n', ' ')}
            // Desktop (D10): each one is a card, the icon beside a one-line title, five across; when the column is too
            // narrow for five cards, the phone tiles below (never a 4+1 wrap).
            style={
              cards
                ? [cardSurface(t, 16), { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, minWidth: 0 }]
                : { flex: 1, alignItems: 'center' }
            }
          >
            <View
              style={{
                width: cards ? 44 : 54,
                height: cards ? 44 : 54,
                borderRadius: cards ? 15 : 18,
                backgroundColor: x.bg,
                borderWidth: x.isNew ? 1.5 : 0,
                borderColor: t.colors.accentBorder,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name={x.icon} size={cards ? 21 : 24} color={x.ink} strokeWidth={2.2} />
              {x.isNew ? (
                <View style={{ position: 'absolute', top: -6, right: -8, borderRadius: 999, paddingHorizontal: 5, paddingVertical: 1, backgroundColor: t.colors.signalFill }}>
                  <RNText style={tx('800', 9, onHero.text)}>NEW</RNText>
                </View>
              ) : null}
            </View>
            {cards ? (
              <RNText style={tx('700', 13, t.colors.ink, { flex: 1, flexShrink: 1, lineHeight: 17 })} numberOfLines={1}>
                {x.title.replace('\n', ' ')}
              </RNText>
            ) : (
              <RNText style={tx('700', 11.5, t.colors.ink, { marginTop: 7, textAlign: 'center', lineHeight: 14 })}>{x.title}</RNText>
            )}
          </Pressy>
        ))}
      </View>
      {features.hunt ? (
      <View style={{ marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: t.colors.line }}>
        <RNText style={tx('500', 12, t.colors.muted, { lineHeight: 17 })}>
          <RNText style={tx('700', 12, t.colors.accentDeep)}>Find it for me: </RNText>
          many people look at once, you pay only the one who finds it.
        </RNText>
      </View>
      ) : null}
    </View>
  );
}

/**
 * The wide composer's picture: the drop at the centre of its ripples, with
 * people around it -- a task going out to whoever can do it.
 */
function HeroArt({ size = 220 }: { size?: number }) {
  const t = useTheme();
  const people = [
    { k: 'R', x: 8, y: 22, on: true },
    { k: 'A', x: 82, y: 30, on: true },
    { k: 'K', x: 14, y: 70, on: false },
    { k: 'S', x: 74, y: 78, on: false },
  ];
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ flex: 5, minHeight: size + 10, alignItems: 'center', justifyContent: 'center' }}
    >
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Ripples color="rgba(255,255,255,0.45)" size={size} count={3} duration={3800} />
        <View style={{ position: 'absolute', width: 116, height: 116, borderRadius: 999, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.3)' }} />
        <Drop size={74} fill={onHero.text} tick={t.colors.heroMid} />
        {people.map((p) => (
          <View
            key={p.k}
            style={{
              position: 'absolute',
              left: `${p.x}%`,
              top: `${p.y}%`,
              width: 38,
              height: 38,
              borderRadius: 999,
              // THEME_AUDIT 36: the card and its presence dot come from the theme.
              backgroundColor: t.colors.surface,
              alignItems: 'center',
              justifyContent: 'center',
              shadowColor: '#000',
              shadowOpacity: 0.2,
              shadowRadius: 10,
              shadowOffset: { width: 0, height: 4 },
            }}
          >
            <RNText style={tx('800', 15, t.colors.accentDeep)}>{p.k}</RNText>
            {p.on ? (
              <View
                style={{
                  position: 'absolute',
                  right: -1,
                  bottom: -1,
                  width: 11,
                  height: 11,
                  borderRadius: 999,
                  backgroundColor: t.colors.online,
                  borderWidth: 2,
                  borderColor: t.colors.surface,
                }}
              />
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}
