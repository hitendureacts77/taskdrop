import { useCallback, useMemo, useState } from 'react';
import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { onHero, desktopUi } from '../../theme';
import { useNav } from '../../providers/NavProvider';
import { useAppConfig } from '../AppGate';
import { openPostedTask } from '../../lib/taskRows';
import { groupPosts } from '../../lib/crewCards';
import { useActions } from '../../providers/AppStateProvider';
import { useAuth } from '../../providers/AuthProvider';
import { countBidsByTask, getProfile, listMyTasks, listOpenTasks, updateProfile, type Task } from '../../data/api';
import { nearbyPulse, trendingCategories, type NearbyPulse, type TrendingCategory } from '../../data/extras';
import { newOffers } from '../../lib/seenOffers';
import { loadSeenOffers } from '../../lib/seenOffersStore';
import { livePillText } from '../../lib/homeJobs';
import { Icon } from '../Icon';
import { rupees } from '../kit';
import { MapShortcuts } from '../MapShortcuts';
import { SafeSheet, TrustLine } from '../SafeOnTaskDrop';
import { HomeImproveCard } from '../HomeImproveCard';
import { RotatingExample, UpdatingDot } from '../HomeExtras';
import { useLastKnown } from '../../lib/lastKnown';
import { knownKey } from '../../lib/lastKnownCore';
import { HomeNewHereCard } from '../HomeNewHereCard';
import { HeroCard } from '../Hero';
import { useLayout } from '../../lib/layout';
import { LocationSheet, type PickedPlace } from '../LocationSheet';
import { pickedPlaceName, roughPlace } from '../../lib/place';
import { NEAR_PEOPLE_KM, useNearPeople } from '../../lib/useNearPeople';
import { helpersLiveText, peopleCountText, peopleCounts, workersNearShort, workersNearText } from '../../lib/presence';
import { useMyArea } from '../../lib/useMyArea';
import { guestAreaFromPicked } from '../../lib/guestArea';
import { readGuestArea, saveGuestArea } from '../../lib/guestAreaStore';
import { areaFromProfile, peekArea, rememberArea } from '../../lib/areaCache';
import { tx } from '../primitives';
import { useDesktopHeaderPortal } from '../pageHeader';
import { DeskButton, HOME_COLUMN_MAX, HeaderSearch, HomeMapHero, MapHeroCard, PanelTitle, PanelTrust, PublishedTable, StatTile, type PublishedStep } from '../HomeDesktop';
import { JobsMap, type JobPin } from '../JobsMap';
import { personPin } from '../mapPins';
import { LivePill, LiveSheet } from '../HomeLive';
import { IdeasToPost } from '../HomeIdeas';
import { HomeNeedsNow, usePosterNeedPick, usePosterNeeds } from '../HomeNeeds';
import { NowSheet } from '../lazyParts';
import { useHomeLoad } from './useHomeLoad';
import { useAskLocationOnArrival } from './useAskLocationOnArrival';
import { JustPosted } from './JustPosted';
import { AreaBar } from './AreaBar';
import { nextStep } from './nextStep';
import { HowButton, HeroArt } from './parts';
import { OnlyOnTaskDrop } from './OnlyOnTaskDrop';

/** Statuses that are finished: they leave Home's live lists. */
const DONE = ['COMPLETED', 'AUTO_COMPLETED', 'CANCELLED'];

export function PostTop({ footer }: { footer?: React.ReactNode }) {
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
        live={counts && counts.live > 0 ? `${counts.live} active now` : null}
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
          {/* Nothing done yet today: the tile is left out rather than showing a 0. */}
          {shownPulse && shownPulse.doneToday === 0 ? null : (
            <StatTile
              label="Done today"
              big
              line={areaName ? `near ${areaName}` : 'on TaskDrop'}
              value={shownPulse ? String(shownPulse.doneToday) : '–'}
              onPress={openLive}
              a11y={`${shownPulse ? shownPulse.doneToday : 'No'} ${shownPulse?.doneToday === 1 ? 'task' : 'tasks'} done today. Opens what is live near you`}
            />
          )}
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
