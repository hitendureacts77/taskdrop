import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { View, Text as RNText, ScrollView, TextInput, Pressable, Animated, Platform, type TextInputInstance, type StyleProp, type ViewStyle } from 'react-native';
import { Screen, ScreenList, cardSurface } from '../components/ui';
import { AppHeader } from '../components/AppHeader';
import { TabTitle } from '../components/TabTitle';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/Icon';
import { BottomSheet, EmptyState, LoadFailed, SectionTitle, Shimmer, StateBlock, UnderlineTabs } from '../components/kit';
import { Chip, ChipRow } from '../components/HomeLive';
import { JOB_CHIPS, type JobsChip } from '../lib/homeJobs';
import { reportError } from '../lib/errors';
import { TrendingSection } from '../components/Trending';
import { WorkCard, categoryLabel } from '../components/WorkCard';
import { useUnsaveConfirm } from '../components/UnsaveConfirm';
import { FairRulesNote } from '../components/PromotedPill';
import { NOW_LIST_NOTE, countNow, nowFirst } from '../lib/nowTask';
import { SORT_PHRASES, fairRulesTasks, auctionIds, liftPromoted, pickPromotedItems } from '../lib/promoted';
import { usePromotedLive } from '../lib/usePromotedLive';
import { HowItWorks } from '../components/HowItWorks';
import { ShowMore, useShowMore } from '../components/ShowMore';
import { FadeIn, Pressy, tx } from '../components/primitives';
import { useTheme, ring } from '../providers/ThemeProvider';
import { useNav, useFocusTick, type NavParams, type ScreenName } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useActions } from '../providers/AppStateProvider';
import { useAuth } from '../providers/AuthProvider';
import {
  attachPosters,
  searchTasksWithPosters,
  searchFallbacks,
  type SearchFallbacks,
  listMyTasks,
  recordAdClick,
  recordPromoView,
  type Task,
  type TaskWithPoster,
} from '../data/api';
import { listSavedTaskIds, remoteTasks, setSaved, workForYou } from '../data/extras';
import { listGuestSaves, setGuestSaved } from '../lib/guestSaves';
import { IDEAS, TEMPLATES } from '../lib/taskBrief';
import { taskToFeedRow } from '../lib/openTask';
import { useMyOffers } from '../lib/useMyOffers';
import { useVoiceInput } from '../lib/speech';
import { NearYou } from '../components/NearYou';
import { JobsNearHero } from '../components/JobsNearHero';
import { NearMap, type NearMapLayer } from '../components/NearMap';
import { DropFilters, FiltersButton, FiltersPanel, JobChips, QuickChip } from '../components/MapFilterParts';
import { FIND_WORK_LIMIT, REMOTE_LIMIT, capped, findWorkSearches, joinFindWork } from '../lib/findWorkRead';
import { SORT_LABELS, changedFilters, clearJobFilters, filterList, jobsSummary, narrowsJobs, searchTail, taskKm, type MapFilters } from '../lib/mapFilters';
import { setJobFilters, useJobFilters } from '../lib/jobFiltersStore';
import { aiJobTerms, looksLikeSentence } from '../lib/aiHelper';
import { LooksLikeYouMean, SearchEmpty, SearchLoading, SearchUnderstood, TypoNote } from '../components/SmartSearch';
import { useRecentSearches, useSearchUnderstood, useTypingSuggestions } from '../lib/useSmartSearch';
import { WIDER_KM } from '../lib/smartSearch';
import { emptyFeedNext } from '../lib/emptyFeed';
import { LocationSheet } from '../components/LocationSheet';
import { useFees } from '../lib/useFees';
import { useQuickOffer } from '../components/useQuickOffer';
import { PRICE_LIMITS } from '@taskdrop/rules';
import { isHunt } from '../lib/hunt';
import { LocationPrompt } from '../components/LocationPrompt';
import { useMyArea } from '../lib/useMyArea';
import { LaunchAreaNote } from '../components/LaunchAreaNote';
import { useLivePlace } from '../lib/useLivePlace';
import { LOCATION_DISMISSED_KEY, dismissedRecently, locationAskedThisLaunch, markLocationAsked, shouldAskForLocation } from '../lib/locationAsk';
import { pickedPlaceName, roughPlace } from '../lib/place';
import { useReducedMotion } from '../lib/motion';
import { useItemHandlers } from '../lib/itemHandlers';
import { TABLET_CONTENT, useLayout } from '../lib/layout';
import { ListPage } from '../components/ListPage';
import { DesktopPageFrame, DesktopPageHeader, DesktopPageScope } from '../navigation/DesktopPage';
import { useDesktopHeaderPortal } from '../components/pageHeader';
import { FindWorkFilters, FindWorkSearch, SortSelect, UnderTabs } from '../components/DesktopFindWork';

/**
 * Explore -- the map of what is around you, with the old page one tap away.
 *
 * The tab opens on the full-screen map (plan D20: components/NearMap, the same
 * map Home's cards open). A "List" pill switches to the page this tab always
 * was, which has two faces:
 *
 * Posting: "Explore ideas". Search goes straight into the AI composer; below
 * it are the quick templates, a few things people often need, and how the
 * marketplace works. The Trending tab shows what is busy.
 *
 * Earning: "Find work". Search and filters over open tasks -- quick accept,
 * quick earn, bid required, live, local, and by category -- with apply and
 * save on every card.
 *
 * Which one shows:
 *  - Coming in from another tab lands on the map, every time.
 *  - Arriving with a search or filter (Home's search bar) opens the list.
 *  - Staying on the tab (or coming back from a job opened here) keeps the choice.
 */
const LIST_INTENT = ['q', 'focusSearch', 'filter', 'category', 'lens'] as const;
const hasListIntent = (p: NavParams) => LIST_INTENT.some((k) => p[k] !== undefined);
/** The screens that show the tab bar: entering Explore from one of them is "coming in from another tab". */
const TAB_SCREENS: ScreenName[] = ['home', 'explore', 'myTasks', 'wallet', 'profile', 'search', 'orders'];
const defaultLayer = (mode: string): NearMapLayer => (mode === 'worker' ? 'jobs' : 'people');
/** How long a view takes to fade in; shorter, and without the small rise, under reduced motion. */
const VIEW_FADE_MS = 180;
const VIEW_FADE_REDUCED_MS = 120;

export function ExploreScreen() {
  const t = useTheme();
  const { mode } = useMode();
  const { params, screen } = useNav();
  const { userId } = useAuth();
  const { area, loaded, choose } = useMyArea();
  const { desktop, tablet, contentWidth } = useLayout();
  const reduced = useReducedMotion();

  // A list intent is "new" once per params object: the phone's own tab bar leaves old params
  // behind, and those must not pull a later visit back to the list.
  const consumed = useRef<NavParams | null>(hasListIntent(params) ? params : null);
  const [view, setView] = useState<'map' | 'list'>(hasListIntent(params) ? 'list' : 'map');
  // The list keeps its search, filters and scroll once opened, so it is built the first time and then only hidden.
  const [listBuilt, setListBuilt] = useState(view === 'list');
  if (view === 'list' && !listBuilt) setListBuilt(true);
  const [layer, setLayer] = useState<NearMapLayer>(defaultLayer(mode));
  // The place picker: for your own area, or for a place to look around (another city) without changing yours.
  const [pickFor, setPickFor] = useState<'mine' | 'look' | null>(null);
  const [lookAt, setLookAt] = useState<{ lat: number; lng: number; label: string } | null>(null);
  // What the list is filtered by, so the map opens with the same jobs.
  const [listFilter, setListFilter] = useState<{ query: string; ids?: ReadonlySet<string> | null }>({ query: '' });
  // Goes up when the map's search chip is tapped: the list empties its box (task 1.30 row E).
  const [clearSearchKey, setClearSearchKey] = useState(0);
  const clearSearch = () => {
    setListFilter({ query: '' });
    setClearSearchKey((k) => k + 1);
  };

  // The tab stays mounted while another tab or a job is in front (R4), so the view is steered by where
  // the person came from. The focus tick is no help: it does not move when the tab was seen under 30 s ago.
  const lastScreen = useRef(screen);
  const exitedTo = useRef<ScreenName | null>(null);
  const intentSinceExit = useRef(false);
  useEffect(() => {
    const prev = lastScreen.current;
    lastScreen.current = screen;
    if (prev === 'explore' && screen !== 'explore') {
      exitedTo.current = screen;
      intentSinceExit.current = false;
    }
    if (hasListIntent(params) && params !== consumed.current) {
      consumed.current = params;
      intentSinceExit.current = true;
      setView('list');
      return;
    }
    if (screen === 'explore' && prev !== 'explore') {
      // Back from a job opened here (not a tab) keeps the view; arriving any other way starts on the map.
      const backFromOpened = prev === exitedTo.current && !TAB_SCREENS.includes(prev);
      if (!backFromOpened && !intentSinceExit.current) setView('map');
      intentSinceExit.current = false;
    }
  }, [screen, params]);

  // Search hands over the place it looked around; without one, Find work is back on your own place.
  const handoff = params.keepFilters;
  useEffect(() => {
    if (handoff === undefined) return;
    const { lookLat, lookLng, lookLabel } = params;
    setLookAt(typeof lookLat === 'number' && typeof lookLng === 'number' ? { lat: lookLat, lng: lookLng, label: String(lookLabel ?? 'Picked place') } : null);
  }, [handoff]); // eslint-disable-line react-hooks/exhaustive-deps

  // Each side starts on its own layer, and starts over when the mode flips.
  useEffect(() => setLayer(defaultLayer(mode)), [mode]);

  // The list keeps the reading width the screen host used to give it; the map takes everything beside the menu.
  const web = Platform.OS === 'web';
  const listWidth: StyleProp<ViewStyle> = {
    width: '100%',
    alignSelf: 'center',
    maxWidth: web ? (desktop ? contentWidth('feed') : tablet ? TABLET_CONTENT : undefined) : undefined,
  };

  // Where you are right now (plan D26): read quietly while Find work is showing, asked for once per launch (map only).
  const onMap = view === 'map' && screen === 'explore';
  // Read on the list too (never asked from there): Search counts jobs around this same live place, so the
  // list it opens must not fall back to the saved area just because the map was not shown first.
  const { live, status, locate } = useLivePlace(screen === 'explore');
  const [prompt, setPrompt] = useState<null | 'ask' | 'type'>(null);
  // When "Not now" was last chosen, read from this device; until it is read the sheet stays shut (undefined).
  const [dismissedAt, setDismissedAt] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(LOCATION_DISMISSED_KEY)
      .then((v) => alive && setDismissedAt(v ? Number(v) : null))
      .catch(() => alive && setDismissedAt(null));
    return () => {
      alive = false;
    };
  }, []);
  const asked = shouldAskForLocation({
    status,
    askedThisLaunch: locationAskedThisLaunch(),
    lookingElsewhere: !!lookAt,
    dismissedRecently: dismissedAt === undefined || dismissedRecently(dismissedAt, Date.now()),
    // A saved area (or one still being read) is enough to start the map: no sheet over it (P1-12 / P1-13).
    hasArea: !loaded || area !== null,
  });
  useEffect(() => {
    if (onMap && asked) {
      markLocationAsked();
      setPrompt('ask');
    }
  }, [onMap, asked]);
  // With no saved area yet, the place you are in becomes it, so the lists stop saying "Set your area".
  const savedLive = useRef(false);
  useEffect(() => {
    if (live && loaded && !area && !savedLive.current) {
      savedLive.current = true;
      void choose({ label: live.label, area: live.label, lat: live.lat, lng: live.lng });
    }
  }, [live, loaded, area, choose]);

  // The place picked to look around, else where you are, else your saved area; none shows the India map and its card.
  const centre = lookAt ? { lat: lookAt.lat, lng: lookAt.lng } : live ? { lat: live.lat, lng: live.lng } : area ? { lat: area.lat, lng: area.lng } : null;
  // A picked place keeps the name it was picked by ("Koramangala, Bengaluru"), not its ward.
  const placeLabel = lookAt ? lookAt.label : live ? (roughPlace(live.label) ?? 'Your location') : area ? (pickedPlaceName(area.label) ?? undefined) : undefined; // B176: the place they picked, by its name
  // Launch areas: on a phone's map the note sits under the tab title; everywhere else above the page.
  const phoneMap = view === 'map' && !(desktop || tablet);
  return (
    <View style={{ flex: 1 }}>
      {phoneMap ? null : <LaunchAreaNote at={centre} />}
      {view === 'map' ? (
        <FadeIn key="map" duration={reduced ? VIEW_FADE_REDUCED_MS : VIEW_FADE_MS} translateY={reduced ? 0 : 8} style={{ flex: 1 }}>
          {userId && !loaded && !live ? (
            <View style={{ flex: 1, backgroundColor: t.colors.surface2 }} />
          ) : (
            <NearMap
              layer={layer}
              onLayer={setLayer}
              centre={centre}
              leading={{ kind: 'list', onPress: () => setView('list') }}
              listFilter={listFilter}
              areaLabel={placeLabel}
              placeIsMine={!lookAt}
              onChangePlace={() => setPickFor(area ? 'look' : 'mine')}
              onUseMyPlace={() => setLookAt(null)}
              onClearSearch={clearSearch}
              tabHeader={desktop || tablet ? undefined : (live) => (
                <>
                  <AppHeader />
                  <TabTitle title={mode === 'worker' ? 'Find work' : 'Explore'} live={live} dot action={<ViewSwitch view="map" onList={() => setView('list')} />} />
                  <LaunchAreaNote at={centre} />
                </>
              )}
              onChooseArea={() => setPrompt('type')}
              onUseLocation={() => {
                void locate().then((p) => {
                  if (!p) setPrompt('ask');
                });
              }}
              meKind={live && !lookAt ? 'live' : 'area'}
            />
          )}
        </FadeIn>
      ) : null}
      {listBuilt ? (
        <ViewSwap on={view === 'list'} reduced={reduced} style={listWidth}>
          {mode === 'worker' ? (
            <FindWork
              onMap={() => setView('map')}
              onFilter={setListFilter}
              clearSearchKey={clearSearchKey}
              at={centre}
              place={{
                label: placeLabel ?? 'Choose your area',
                mine: !lookAt,
                onChange: () => setPickFor(area ? 'look' : 'mine'),
                onUseMine: () => setLookAt(null),
              }}
            />
          ) : (
            <ExploreIdeas onMap={() => setView('map')} />
          )}
        </ViewSwap>
      ) : null}
      <LocationPrompt
        visible={prompt !== null}
        initialStep={prompt ?? 'ask'}
        status={status}
        onTurnOn={async () => {
          const p = await locate();
          if (p) {
            setPrompt(null);
            return true;
          }
          return false;
        }}
        onPickTyped={(p) => {
          setPrompt(null);
          setLookAt(null);
          void choose(p);
        }}
        onClose={() => {
          setPrompt(null);
          // Put away without a position: do not ask again at the next launch or refresh (see locationAsk).
          if (status !== 'granted') {
            const now = Date.now();
            setDismissedAt(now);
            AsyncStorage.setItem(LOCATION_DISMISSED_KEY, String(now)).catch(() => {});
          }
        }}
      />
      <LocationSheet
        visible={pickFor !== null}
        askForDetails={false}
        onCancel={() => setPickFor(null)}
        onPick={(p) => {
          const forLook = pickFor === 'look';
          setPickFor(null);
          // Looking around another place never changes your own area.
          if (forLook) {
            if (p.lat != null && p.lng != null) setLookAt({ lat: p.lat, lng: p.lng, label: p.area ?? p.label });
          }
          else void choose(p);
        }}
      />
    </View>
  );
}

/**
 * The header of the list pages. The map fills the whole area beside the menu,
 * so the screen host draws no page header here; the lists bring their own.
 */
function ExploreHeader({ title = true }: { title?: boolean }) {
  const { desktop } = useLayout();
  // `title={false}` when the page draws its own TabTitle, so desktop does not say "Explore" twice.
  return desktop ? <DesktopPageHeader screen="explore" showDefaultTitle={title} /> : <AppHeader />;
}

/** Desktop Find work: draws its title, search bar and List / Map switch into the page header (D31 board). */
function FindWorkHeader({ search, onMap }: { search: React.ReactNode; onMap: () => void }) {
  const portal = useDesktopHeaderPortal({
    title: 'Find work',
    subtitle: 'Every open task, near you and online',
    center: search,
    right: <ViewSwitch onMap={onMap} />,
  });
  return <>{portal}</>;
}

/** The list page, built once and then only hidden, fading in each time it is shown. */
function ViewSwap({ on, reduced, style, children }: { on: boolean; reduced: boolean; style: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const opacity = useRef(new Animated.Value(0)).current;
  const rise = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!on) return;
    const ms = reduced ? VIEW_FADE_REDUCED_MS : VIEW_FADE_MS;
    opacity.setValue(0);
    rise.setValue(reduced ? 0 : 8);
    const anim = Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: ms, useNativeDriver: true }),
      Animated.timing(rise, { toValue: 0, duration: ms, useNativeDriver: true }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [on, reduced, opacity, rise]);
  return (
    <Animated.View style={[{ flex: 1, display: on ? 'flex' : 'none' }, style, { opacity, transform: [{ translateY: rise }] }]}>
      {children}
    </Animated.View>
  );
}

/** The one List / Map switch (design D21): List is where you are, Map opens the full map. */
function ViewSwitch({ onMap, view = 'list', onList }: { onMap?: () => void; view?: 'list' | 'map'; onList?: () => void }) {
  const t = useTheme();
  const seg = (label: string, on: boolean, onPress?: () => void) => (
    <Pressy
      key={label}
      onPress={onPress}
      label={on ? label + ' view, selected' : 'Show the ' + label.toLowerCase()}
      scaleTo={0.95}
      style={{
        height: 34,
        paddingHorizontal: 14,
        borderRadius: 11,
        justifyContent: 'center',
        backgroundColor: on ? t.colors.line : 'transparent',
      }}
    >
      <RNText style={tx(on ? '800' : '700', 13, on ? t.colors.ink : t.colors.muted)}>{label}</RNText>
    </Pressy>
  );
  return (
    <View
      accessibilityRole="tablist"
      style={{ flexDirection: 'row', padding: 3, borderRadius: 14, backgroundColor: t.colors.surface2, borderWidth: 1, borderColor: t.colors.line }}
    >
      {seg('List', view === 'list', view === 'list' ? undefined : onList)}
      {seg('Map', view === 'map', view === 'map' ? undefined : onMap)}
    </View>
  );
}

// ------------------------------------------------------------ poster side ---

function ExploreIdeas({ onMap }: { onMap: () => void }) {
  const t = useTheme();
  const { go } = useNav();
  const { flash } = useActions();
  const { userId } = useAuth();
  const [tab, setTab] = useState(0);
  const [q, setQ] = useState('');
  const [past, setPast] = useState<Task[]>([]);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    listMyTasks(userId)
      .then((rows) => alive && setPast(rows.slice(0, 2)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId]);

  const voice = useVoiceInput((text) => setQ((cur) => (cur ? cur + ' ' + text : text)), flash);

  // "People often ask for" is folded into the template list (task 1.29): the six templates first, these after.
  const templates = useMemo(
    () => [
      ...TEMPLATES,
      ...IDEAS.map((i) => ({ key: 'idea-' + i.title, title: i.title, sub: i.prompt, tag: i.tag, icon: 'sparkle' as const, prompt: i.prompt, hot: false })),
    ],
    [],
  );
  const submit = () => q.trim() && go('aiPost', { prompt: q.trim() });

  return (
    <Screen padded={false}>
      <ExploreHeader title={false} />
      <TabTitle title="Explore" live="Ideas, workers and tasks near you" action={<ViewSwitch onMap={onMap} />} />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
        {/* The hero: who can help near you, and what tasks round here pay. */}
        <View style={{ paddingHorizontal: 20, paddingTop: 10 }}>
          <NearYou active first />
        </View>
        <View style={{ alignItems: 'center', paddingHorizontal: 20, paddingTop: 22 }}>
          <RNText style={tx('800', 22, t.colors.ink, { letterSpacing: -0.5 })}>Ideas & templates</RNText>
          <RNText style={tx('400', 13, t.colors.muted, { marginTop: 4 })}>Pick a starting point, or describe your own</RNText>
        </View>
        <SearchBox
          value={q}
          onChange={setQ}
          onSubmit={submit}
          placeholder="What do you need? e.g. ask 10 people which offer to take"
          voice={voice}
          submitIcon="send"
        />
        <View style={{ marginTop: 16 }}>
          <UnderlineTabs tabs={['Ideas', 'Busy now']} active={tab} onPick={setTab} />
        </View>

        <View style={{ paddingHorizontal: 20, paddingTop: 18 }}>
          {tab === 1 ? (
            <TrendingSection onCategory={(c) => go('aiPost', { prompt: `I need help with ${c.toLowerCase()}: ` })} />
          ) : (
            <>
              {past.length > 0 ? (
                <>
                  <SectionTitle title="Post again" icon="refresh" />
                  {past.map((p) => (
                    <View
                      key={p.id}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 10,
                        marginTop: 10,
                        ...cardSurface(t, 18),
                        padding: 12,
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <RNText style={tx('700', 13, t.colors.ink)} numberOfLines={1}>“{p.title}”</RNText>
                        <RNText style={tx('400', 11, t.colors.muted, { marginTop: 3 })}>
                          {categoryLabel(p)} · based on your previous task
                        </RNText>
                      </View>
                      <Pressy
                        onPress={() => go('aiPost', { similar: p })}
                        style={{ backgroundColor: t.colors.btn, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14 }}
                      >
                        <RNText style={tx('700', 12, t.colors.onAccent)}>Use this</RNText>
                      </Pressy>
                    </View>
                  ))}
                  <View style={{ height: 32 }} />
                </>
              ) : null}

              <SectionTitle title="Start from a template" icon="sparkle" />
              <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4 })}>Tap one, tweak the details, post</RNText>
              <TemplateGrid items={templates} onPick={(prompt) => go('aiPost', { prompt })} />

              <Pressy
                onPress={() => go('intro', { replay: true, side: 'hire' })}
                label="How TaskDrop works"
                style={{ ...cardSurface(t, 18), marginTop: 20, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}
              >
                <View style={{ width: 34, height: 34, borderRadius: 999, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="help" size={18} color={t.colors.accentDeep} />
                </View>
                <View style={{ flex: 1 }}>
                  <RNText style={tx('700', 14, t.colors.ink)}>How TaskDrop works</RNText>
                  <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })}>4 steps · 1 minute</RNText>
                </View>
                <Icon name="chevronRight" size={16} color={t.colors.muted} />
              </Pressy>
            </>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

export function TemplateGrid({
  items,
  onPick,
  limit,
}: {
  items: { key: string; title: string; sub: string; tag: string; icon: IconName; prompt: string; hot?: boolean }[];
  onPick: (prompt: string) => void;
  limit?: number;
}) {
  const t = useTheme();
  const { desktop } = useLayout();
  // Six tiles first; each "Show more templates" opens six more (task 1.29).
  const more = useShowMore(6);
  // Phone + tablet: one sideways swipe row (next card peeks, snaps per card), no Show more (task 1.31 C).
  const swipe = !desktop && !limit;
  const shown = limit ? items.slice(0, limit) : swipe ? items : items.slice(0, more.count);
  const rowStyle = swipe
    ? undefined
    : ({ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 } as const);
  const body = (
    <>
        {shown.map((x, i) => (
          <FadeIn key={x.key} duration={300} delay={Math.min(i, 8) * 35} style={{ width: swipe ? 200 : desktop ? '32.5%' : '47.5%' }}>
            <Pressy
              onPress={() => onPick(x.prompt)}
              scaleTo={0.98}
              label={x.title}
              style={{
                ...cardSurface(t, 18),
                padding: 12,
                minHeight: 112,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ width: 30, height: 30, borderRadius: 9, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={x.icon} size={16} color={t.colors.accentDeep} strokeWidth={1.9} />
                </View>
                {x.hot ? <Icon name="bolt" size={13} color={t.colors.signal} strokeWidth={2} /> : null}
              </View>
              <RNText style={tx('700', 13, t.colors.ink, { marginTop: 8 })} numberOfLines={2}>{x.title}</RNText>
              <RNText style={tx('400', 11, t.colors.muted, { marginTop: 3, lineHeight: 15 })} numberOfLines={2}>{x.sub}</RNText>
              <RNText
                style={tx('600', 10, t.colors.text, {
                  marginTop: 7,
                  alignSelf: 'flex-start',
                  backgroundColor: t.colors.surface2,
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                  borderRadius: 5,
                  overflow: 'hidden',
                })}
              >
                {x.tag}
              </RNText>
            </Pressy>
          </FadeIn>
        ))}
    </>
  );
  return (
    <>
      {swipe ? (
        <ScrollView
          testID="explore-templates-swipe"
          horizontal
          showsHorizontalScrollIndicator={false}
          snapToInterval={210}
          snapToAlignment="start"
          decelerationRate="fast"
          style={{ marginTop: 12, marginHorizontal: -20 }}
          contentContainerStyle={{ gap: 10, paddingHorizontal: 20 }}
        >
          {body}
        </ScrollView>
      ) : (
        <View style={rowStyle}>{body}</View>
      )}
      {limit || swipe ? null : <ShowMore shown={Math.min(more.count, items.length)} total={items.length} step={6} label="Show more templates" onMore={more.more} />}
    </>
  );
}

export function SearchBox({
  value,
  onChange,
  onSubmit,
  placeholder,
  voice,
  submitIcon = 'search',
  tone = 'accent',
  right,
  inputRef,
  onFocusChange,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  placeholder: string;
  voice?: { supported: boolean; listening: boolean; toggle: () => void };
  submitIcon?: 'search' | 'send';
  tone?: 'accent' | 'purple';
  right?: React.ReactNode;
  inputRef?: React.RefObject<TextInputInstance | null>;
  /** True while the box has the cursor (smart search shows "looks like you mean" then). */
  onFocusChange?: (focused: boolean) => void;
}) {
  const t = useTheme();
  const color = tone === 'purple' ? t.colors.purpleDeep : t.colors.accent;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 20, marginTop: 14 }}>
      <View {...ring}
        style={{
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          ...cardSurface(t, 999),
          paddingLeft: 14,
          paddingRight: 5,
          paddingVertical: 5,
        }}
      >
        <Icon name="search" size={16} color={t.colors.muted} />
        <TextInput
          ref={inputRef}
          value={value}
          onChangeText={onChange}
          onSubmitEditing={onSubmit}
          onFocus={onFocusChange ? () => onFocusChange(true) : undefined}
          onBlur={onFocusChange ? () => onFocusChange(false) : undefined}
          returnKeyType="search"
          placeholder={placeholder}
          placeholderTextColor={t.colors.muted}
          style={tx('400', 14, t.colors.ink, { flex: 1, paddingVertical: 7 })}
        />
        {voice?.supported ? (
          <Pressable onPress={voice.toggle} hitSlop={6} accessibilityRole="button" accessibilityLabel="Voice typing">
            <Icon name="mic" size={17} color={voice.listening ? t.colors.signal : t.colors.muted} />
          </Pressable>
        ) : null}
        <Pressable
          onPress={onSubmit}
          accessibilityRole="button"
          accessibilityLabel="Go"
          style={{ width: 34, height: 34, borderRadius: 999, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name={submitIcon} size={16} color={t.colors.onBtn} strokeWidth={2} />
        </Pressable>
      </View>
      {right}
    </View>
  );
}

// ------------------------------------------------------------ worker side ---

/**
 * Find work, the list (plan D27, task 1.17): the same filters as the map (lib/jobFiltersStore), around the same
 * place, so both show the same jobs. Several filters at once; no category (owner, 11 Nov).
 */
function FindWork({
  onMap,
  onFilter,
  clearSearchKey,
  at,
  place,
}: {
  onMap: () => void;
  onFilter: (f: { query: string; ids?: ReadonlySet<string> | null }) => void;
  /** Goes up when the search was taken off from the map: the box empties here too. */
  clearSearchKey: number;
  /** The place the map is around (your area, or one you picked); null = none yet. */
  at: { lat: number; lng: number } | null;
  place: { label: string; mine: boolean; onChange: () => void; onUseMine: () => void };
}) {
  const t = useTheme();
  const { go, params } = useNav();
  const { flash, setOpenTask } = useActions();
  const { userId, guest } = useAuth();
  const { desktop } = useLayout();
  const [tab, setTab] = useState(0);
  const [q, setQ] = useState(typeof params.q === 'string' ? params.q : '');
  const [query, setQueryRaw] = useState(typeof params.q === 'string' ? params.q : '');
  // Smart search: what was dropped from "Searching for", and "keep my spelling". New words start both over.
  const [drop, setDrop] = useState<string[]>([]);
  const [exact, setExact] = useState(false);
  const setQuery = (v: string) => {
    setQueryRaw(v);
    setDrop([]);
    setExact(false);
  };
  const [focused, setFocused] = useState(false);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A tap on a suggestion blurs the box first: hide the list a moment later so the tap still lands.
  const onFocusChange = (f: boolean) => {
    if (blurTimer.current) clearTimeout(blurTimer.current);
    if (f) setFocused(true);
    else blurTimer.current = setTimeout(() => setFocused(false), 200);
  };
  const [fallbacks, setFallbacks] = useState<SearchFallbacks | null>(null);
  const { recent, remember } = useRecentSearches('earn');
  const { commission } = useFees();
  const filters = useJobFilters();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [rows, setRows] = useState<TaskWithPoster[] | null>(null);
  // Which read came back full (B170): its count is then "at least", shown as "200+".
  const [caps, setCaps] = useState<{ near: boolean; home: boolean }>({ near: false, home: false });
  // True when the last load failed (offline, server hiccup): an empty list is then
  // "could not load", not "no tasks match".
  const [failed, setFailed] = useState(false);
  const focusTick = useFocusTick();
  // "For you" (review B7): the server's ranking by the skills picked and the jobs finished. On when arriving from
  // Profile > Work for you (params.lens), or when the chip is tapped. A guest has no skills, so it never applies.
  const [forYouOn, setForYouOn] = useState(params.lens === 'you');
  useEffect(() => {
    if (params.lens === 'you') setForYouOn(true);
  }, [params]);
  const [forYou, setForYou] = useState<TaskWithPoster[] | null>(null);
  const [forYouError, setForYouError] = useState<unknown>(null);
  const [forYouTry, setForYouTry] = useState(0);
  const searchRef = useRef<TextInputInstance>(null);
  // The free AI helper (plan F.18): search words for a sentence, and the one term searched for an empty answer.
  const [aiTerms, setAiTerms] = useState<{ origin: string; terms: string[] } | null>(null);
  const [autoTerm, setAutoTerm] = useState<string | null>(null);
  const aiSkip = useRef<string | null>(null);
  const runSearch = (word: string) => {
    const w = word.trim();
    setAutoTerm(null);
    setQ(word);
    setQuery(w);
    setFocused(false);
    searchRef.current?.blur();
    if (w) {
      remember(w);
    }
  };
  // A tap on a related term searches it; the row stays, the terms belong to the sentence searched.
  const searchTerm = (term: string, auto: boolean) => {
    aiSkip.current = term.trim() !== query.trim() ? term.trim() : null;
    runSearch(term);
    if (auto) setAutoTerm(term);
  };
  const applyFilters = (f: MapFilters) => {
    setJobFilters(f);
    setFiltersOpen(false);
  };
  const clearAll = () => {
    setJobFilters(clearJobFilters(filters));
    setQ('');
    setQuery('');
  };

  // Arriving from the home search bar: start clean (no leftover filters that
  // would hide every result) and put the cursor in the search box.
  const focusSearch = params.focusSearch;
  useEffect(() => {
    if (!focusSearch) return;
    setJobFilters(clearJobFilters(filters));
    setTab(0);
    setTimeout(() => searchRef.current?.focus(), 250);
  }, [focusSearch]);
  // A search handed over with a query replaces the old one, filters cleared. The Search screen is the exception
  // (`keepFilters`, review B8): the filters were chosen there, in this same shared set, so they stay.
  const handedQ = typeof params.q === 'string' ? params.q : null;
  const handoff = params.keepFilters;
  useEffect(() => {
    if (handedQ === null) return;
    setQ(handedQ);
    setQuery(handedQ);
    if (handoff === undefined) setJobFilters(clearJobFilters(filters));
    setTab(0);
  }, [handedQ, handoff]);
  // The map's search chip took the search off: empty the box, so the list and the map agree again (1.30 E).
  const lastClear = useRef(clearSearchKey);
  useEffect(() => {
    if (lastClear.current === clearSearchKey) return;
    lastClear.current = clearSearchKey;
    setQ('');
    setQuery('');
  }, [clearSearchKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [saved, setSavedIds] = useState<Set<string>>(new Set());
  const unsaveConfirm = useUnsaveConfirm();
  const [refreshing, setRefreshing] = useState(false);

  const voice = useVoiceInput((text) => setQ((cur) => (cur ? cur + ' ' + text : text)), flash);

  useEffect(() => {
    if (!userId) {
      if (guest) void listGuestSaves().then((ids) => setSavedIds(new Set(ids)));
      return;
    }
    void listSavedTaskIds().then(setSavedIds).catch(() => {});
  }, [userId, guest]);

  const atLat = at?.lat;
  const atLng = at?.lng;
  const load = useCallback(async () => {
    // One request: the posts and their posters together (it was two back to back, once 13 s on a busy server).
    // 200 (the server's most), like the map, so the shared filters find the same jobs on both (D27). With a place
    // the api narrows to `km` around it before it caps (Y1: the newest 200 nationwide hid older nearby jobs and
    // "Nearest" / "Best pay" only sorted that slice), and remote jobs, which a radius search leaves out, come
    // from a second read.
    // B170: the remote ones come from the map's own read (remoteTasks), so both say the same number.
    // Smart search: with words typed, the remote jobs come from the same meaning search (no pin filter), so they
    // are found by meaning too; the rows are never filtered by exact words here (they would lose their matches).
    const { near, wide } = findWorkSearches(atLat != null && atLng != null ? { lat: atLat, lng: atLng } : null, filters.km, query, { drop, exact });
    const [nearRows, wideRows] = await Promise.all([
      near ? searchTasksWithPosters(near) : null,
      near && !query ? remoteTasks(REMOTE_LIMIT).then(attachPosters) : searchTasksWithPosters(wide),
    ]);
    // A read that came back full means "at least" that many; the count then says "200+".
    const wideFull = capped(wideRows.length, near ? REMOTE_LIMIT : FIND_WORK_LIMIT);
    // The caps go back with the rows and are set by the caller, only when the answer is still wanted.
    return { rows: joinFindWork(nearRows, wideRows), caps: { near: nearRows ? capped(nearRows.length, FIND_WORK_LIMIT) : wideFull, home: wideFull } };
  }, [query, drop, exact, focusTick, atLat, atLng, filters.km]);

  // What the jobs on screen answer: a re-read of the same question (a server ping, coming back to the tab)
  // keeps them there and swaps them quietly (speed review C19).
  const question = JSON.stringify([query, drop, exact, atLat, atLng, filters.km]);
  // The question asked now: a pull-to-refresh that lands after a newer search is dropped, not shown over it.
  const askingNow = useRef(question);
  askingNow.current = question;
  const onScreen = useRef<string | null>(null);
  const forYouNow = forYouOn && Boolean(userId) && !query.trim();
  useEffect(() => {
    if (!forYouNow) return;
    let alive = true;
    setForYou(null);
    setForYouError(null);
    void (async () => {
      try {
        const ranked = await workForYou(40);
        const withPosters = new Map((await attachPosters(ranked)).map((x) => [x.id, x]));
        if (!alive) return;
        setForYou(ranked.flatMap((r) => {
          const p = withPosters.get(r.id);
          return p ? [{ ...p, match_why: r.match?.why ?? r.match_why ?? null }] : [];
        }));
      } catch (e) {
        if (!alive) return;
        reportError(e, 'explore.forYou');
        setForYou([]);
        setForYouError(e);
      }
    })();
    return () => {
      alive = false;
    };
  }, [forYouNow, forYouTry, focusTick]);
  useEffect(() => {
    let alive = true;
    const quiet = onScreen.current === question;
    if (!quiet) {
      onScreen.current = null;
      setRows(null);
      setFailed(false);
    }
    load()
      .then((r) => {
        if (!alive) return;
        onScreen.current = question;
        setCaps(r.caps);
        setRows(r.rows);
        setFailed(false);
      })
      .catch((e) => {
        if (!alive) return;
        reportError(e, 'explore.load');
        // A quiet re-read that fails leaves what is on screen.
        if (quiet) return;
        setRows([]);
        setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [load]);

  const refresh = async () => {
    const asked = question;
    setRefreshing(true);
    try {
      const r = await load();
      // A newer search (or area) started while this was out: its answer wins, this one is dropped.
      if (askingNow.current !== asked) return;
      onScreen.current = asked;
      setCaps(r.caps);
      setRows(r.rows);
      setFailed(false);
    } catch {
      /* keep */
    } finally {
      setRefreshing(false);
    }
  };

  // Tell the screen what is searched (and which jobs the search found), so the map view shows the same jobs.
  useEffect(() => {
    onFilter({ query, ids: query && rows ? new Set(rows.map((r) => r.id)) : null });
  }, [query, rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const nearArg = atLat != null && atLng != null ? { lat: atLat, lng: atLng, radiusKm: filters.km } : null;
  const understood = useSearchUnderstood({ q: query, role: 'earn', near: nearArg, drop, exact });
  const typing = useTypingSuggestions(q, focused && q.trim().length >= 2, 'earn', nearArg);
  // Nothing found: ask what to try instead (wider area, remote jobs, close matches).
  const nothing = query !== '' && rows !== null && rows.length === 0 && !failed;
  // The sentence is searched as today; in the background the AI helper offers search words (never for guests).
  useEffect(() => {
    if (aiSkip.current !== null && aiSkip.current === query.trim()) {
      aiSkip.current = null;
      return;
    }
    aiSkip.current = null;
    setAiTerms(null);
    if (!userId || guest || !query.trim() || !looksLikeSentence(query)) return;
    let alive = true;
    void aiJobTerms(query).then((r) => {
      if (alive && 'terms' in r) setAiTerms({ origin: query, terms: r.terms });
    });
    return () => {
      alive = false;
    };
  }, [query, userId, guest]);
  // An empty box takes the row away.
  useEffect(() => {
    if (!q.trim()) {
      setAiTerms(null);
      setAutoTerm(null);
    }
  }, [q]);
  // Nothing found for the worker's own words: search the best AI term once.
  useEffect(() => {
    if (nothing && aiTerms && aiTerms.origin === query && autoTerm === null && aiTerms.terms[0]) searchTerm(aiTerms.terms[0], true);
  }, [nothing, aiTerms, query]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setFallbacks(null);
    if (!nothing) return;
    let alive = true;
    searchFallbacks({ q: query, kind: 'request', near: nearArg, drop })
      .then((r) => alive && setFallbacks(r))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [nothing, query, drop, filters.km, atLat, atLng]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(
    () => {
      const base = forYouNow ? forYou : rows;
      return base ? filterList(base, atLat != null && atLng != null ? { lat: atLat, lng: atLng } : null, filters) : null;
    },
    [rows, forYou, forYouNow, atLat, atLng, filters],
  );
  // Promoted tasks (task 1.19 row C): the server runs the auction for the posts in this filtered list and says
  // which 2 won the top places; the app lifts exactly those and badges every live promoted post.
  const promoIds = useMemo(() => auctionIds((shown ?? []).map((r) => r.id)), [shown]);
  const promoLive = usePromotedLive(
    'request',
    atLat != null && atLng != null ? { lat: atLat, lng: atLng, radiusKm: filters.km } : null,
    { surface: 'list', taskIds: promoIds, enabled: shown !== null },
  );
  const promo = useMemo(
    () => (shown ? pickPromotedItems({ items: shown, live: promoLive, keyOf: (r) => r.id }) : null),
    [shown, promoLive],
  );
  // Emergency tasks are red and stay on top, above promoted ones; the order inside each group is kept.
  const ordered = useMemo(() => (shown ? nowFirst(promo ? liftPromoted(shown, promo.top) : shown) : shown), [shown, promo]);
  // Five tasks first, five more on each tap; emergency ones are already on top of `ordered` (task 1.29).
  const more = useShowMore(5);
  const resetMore = more.reset;
  useEffect(() => resetMore(), [shown, resetMore]);
  const visible = useMemo(() => (ordered ? ordered.slice(0, more.count) : ordered), [ordered, more.count]);
  const moreRow = ordered && ordered.length > 5 ? (
    <ShowMore shown={Math.min(more.count, ordered.length)} total={ordered.length} step={5} onMore={more.more} />
  ) : null;
  const hasNow = countNow(ordered ?? []) > 0;
  const nowNote = hasNow ? <RNText style={tx('600', 12, t.colors.muted, { marginTop: 2 })}>{NOW_LIST_NOTE}</RNText> : null;
  const topIds = useMemo(() => new Set((promo?.top ?? []).map((r) => r.id)), [promo]);
  const promoState = (id: string): 'top' | 'badge' | undefined =>
    topIds.has(id) ? 'top' : promo?.badged.has(id) ? 'badge' : undefined;
  // Showings below the top: one view per promoted task per screen open (the auction already counts the top ones).
  const viewed = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!promo) return;
    for (const id of promo.badged) {
      if (topIds.has(id) || viewed.current.has(id)) continue;
      viewed.current.add(id);
      void recordPromoView(id, 'list', false).catch(() => {});
    }
  }, [promo, topIds]);
  const fairRules = promo && promo.badged.size > 0 ? <FairRulesNote side="earn" text={fairRulesTasks(SORT_PHRASES[filters.sort])} /> : null;

  // How many a draft of the filters would show, for the sheet's button and the one-tap ways out.
  const countFor = (f: MapFilters) => (rows ? filterList(rows, at, f).length : 0);
  const narrowed = narrowsJobs(filters);

  // Saving is one tap; unsaving asks first (owner, 28 Nov), for guests too.
  const toggleSave = (id: string) => {
    if (saved.has(id)) unsaveConfirm.ask(() => void writeSave(id, false));
    else void writeSave(id, true);
  };
  const writeSave = async (id: string, on: boolean) => {
    setSavedIds((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
    try {
      if (guest) await setGuestSaved(id, on);
      else await setSaved(id, on);
      flash(on ? 'Saved for later' : 'Removed from saved');
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not save that');
    }
  };

  const open = (task: TaskWithPoster) => {
    // Opening a promoted post counts as "opened it" for whoever promoted it.
    if (promo?.badged.has(task.id)) void recordAdClick(task.id).catch(() => {});
    setOpenTask({ title: task.title, price: task.benchmark_minor > 0 ? '₹' + Math.round(task.benchmark_minor / 100) : 'Ask for a price' });
    go('taskDetail', { row: taskToFeedRow(task) });
  };

  // Tasks this worker already sent an offer on: their button says Edit offer.
  const offers = useMyOffers(userId, (shown ?? []).map((r) => r.id), !guest);

  // One-tap Accept at the posted price, asking first (review B3): any open job but a Hunt (it takes finds), your
  // own, or one you already sent an offer on.
  const quick = useQuickOffer({
    onSent: () => void refresh(),
    onDuplicate: (id) => {
      const task = shown?.find((x) => x.id === id);
      if (task) open(task);
    },
  });
  const canAccept = (task: TaskWithPoster) =>
    !(isHunt(task) || offers.has(task.id) || task.poster_id === userId || task.benchmark_minor < PRICE_LIMITS.MIN_MINOR);

  // Steady handlers per card, so WorkCard's memo can skip the cards nothing changed on.
  const cardActions = useItemHandlers((task: TaskWithPoster) => task.id, {
    open,
    // Apply opens the task page on its offer box (task 1.32 A): the task and the offer in one place.
    apply: (task: TaskWithPoster) => {
      if (promo?.badged.has(task.id)) void recordAdClick(task.id).catch(() => {});
      go('taskDetail', { row: taskToFeedRow(task), focus: 'offer' });
    },
    accept: (task: TaskWithPoster) =>
      quick.accept({ id: task.id, title: task.title, priceMinor: task.benchmark_minor, auto: task.assignment_mode === 'auto', inPerson: task.loc_lat !== null }),
    save: (task: TaskWithPoster) => toggleSave(task.id),
  });

  // The pieces both layouts draw: the phone and tablet in one scrolling list (as ever), the desktop on a ListPage
  // (D31 board WebFindWork: filter column on the left, the jobs as rows of one list card).
  const card = (task: TaskWithPoster, i: number) => (
    <WorkCard
      key={task.id}
      task={task}
      index={i}
      saved={saved.has(task.id)}
      quoted={offers.has(task.id)}
      commission={commission}
      km={taskKm(at, task)}
      onOpen={cardActions(task).open}
      onApply={cardActions(task).apply}
      onAccept={canAccept(task) ? cardActions(task).accept : undefined}
      onToggleSave={cardActions(task).save}
      promoted={promoState(task.id)}
      forYou={forYouNow}
    />
  );
  // On a desktop the page header already says "Find work" (and the title row is not drawn there).
  const titleRow = <TabTitle title="Find work" live="Every open task, near you and online" action={<ViewSwitch onMap={onMap} />} />;
  const searchBox = (
    <SearchBox
      value={q}
      onChange={setQ}
      onSubmit={() => runSearch(q)}
      onFocusChange={onFocusChange}
      inputRef={searchRef}
      placeholder="E.g. data entry, logo design, home tutoring…"
      voice={voice}
      tone="purple"
    />
  );
  const countText =
    shown === null
      ? 'Loading…'
      : at
        ? // The same words and numbers as the map and the card above (B170).
          `${jobsSummary(shown.filter((j) => j.loc_lat != null).length, shown.filter((j) => j.loc_lat == null).length, filters.km, filters.work, caps)}${filters.work !== 'remote' ? ` · ${place.label.split(',')[0]}` : ''}${searchTail(query)}`
        : `${shown.length}${caps.near ? '+' : ''} ${filters.work === 'remote' ? 'remote ' : ''}${shown.length === 1 && !caps.near ? 'task' : 'tasks'}${searchTail(query)}`;
  const clearAllButton =
    narrowed || query !== '' ? (
      <Pressable onPress={clearAll} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear all filters">
        <RNText style={tx('700', 12, t.colors.purpleDeep)}>Clear all</RNText>
      </Pressable>
    ) : null;
  const areaNote =
    filters.work === 'local' && !at ? (
      <RNText style={tx('400', 12, t.colors.muted, { marginTop: 6 })}>
        Set your area on the map to see tasks within {filters.km} km.
      </RNText>
    ) : null;
  // The For you / Near you / Remote / Today chips (review B7). Near, Remote and Today set the shared job filters (the
  // same ones Nearby / Remote and "Due in 24 h" use), so the rest of the list reads them; For you is its own list.
  const activeChip: JobsChip | null = forYouNow ? 'you' : filters.dueSoon ? 'today' : filters.work === 'remote' ? 'remote' : filters.work === 'local' ? 'near' : null;
  const pickChip = (key: JobsChip | 'all') => {
    if (key === 'all') {
      // All (1.31): the old All / Nearby / Remote switch folded in, so this is its "All" end.
      setForYouOn(false);
      setJobFilters({ ...filters, work: 'all', dueSoon: false });
      return;
    }
    if (key === 'you') {
      setForYouOn(activeChip !== 'you');
      return;
    }
    setForYouOn(false);
    if (key === activeChip) setJobFilters({ ...filters, work: 'all', dueSoon: false });
    else if (key === 'near') setJobFilters({ ...filters, work: 'local', dueSoon: false });
    else if (key === 'remote') setJobFilters({ ...filters, work: 'remote', dueSoon: false });
    else setJobFilters({ ...filters, work: 'all', dueSoon: true });
  };
  const chipRow = (
    <View testID="find-work-chips">
      <ChipRow>
        <Chip testID="find-work-chip-all" label="All" on={activeChip === null} onPress={() => pickChip('all')} />
        {JOB_CHIPS.filter((c) => c.key !== 'you' || Boolean(userId)).map((c) => (
          <Chip key={c.key} testID={`find-work-chip-${c.key}`} label={c.label} on={activeChip === c.key} onPress={() => pickChip(c.key)} />
        ))}
      </ChipRow>
      {forYouNow ? (
        <RNText style={tx('500', 12, t.colors.muted, { marginTop: 10 })}>Matched to your skills and the jobs you’ve finished.</RNText>
      ) : null}
    </View>
  );
  const plainLoading = [0, 1, 2].map((i) => <Shimmer key={i} height={120} style={{ marginTop: 12 }} />);
  const loadingCards = query ? <SearchLoading role="earn" /> : plainLoading;
  // Under the search box: the spelling note and "Searching for" pills once a search ran; "looks like you mean" while typing.
  // Only while still typing something new, and only with something to show: once the words are searched (the box
  // keeps focus after Enter) the spelling note and pills take this place.
  const stillTyping = focused && q.trim().length >= 2 && q.trim() !== query.trim();
  const looksLike =
    stillTyping && (typing.length > 0 || recent.length > 0) ? (
      <LooksLikeYouMean role="earn" suggestions={typing} hasArea={at != null} recent={recent} onPick={runSearch} />
    ) : null;
  const understoodRows =
    query && !looksLike ? (
      <View>
        <TypoNote role="earn" typed={query} corrected={understood.corrected} onExact={() => setExact(true)} />
        <SearchUnderstood role="earn" chips={understood.chips} onDrop={(id) => setDrop((d) => [...d, id])} />
      </View>
    ) : null;
  const aiRow =
    aiTerms && q.trim() ? (
      <View>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <View style={{ paddingVertical: 3, paddingHorizontal: 8, borderRadius: 999, backgroundColor: t.colors.aiSoft }}>
            <RNText style={tx('800', 11, t.colors.aiInk, { letterSpacing: 0.6 })}>AI</RNText>
          </View>
          <RNText style={tx('600', 12, t.colors.muted)}>Related work</RNText>
          {aiTerms.terms.map((term) => (
            <QuickChip key={term} label={term} on={term === query.trim()} onPress={() => searchTerm(term, false)} />
          ))}
        </View>
        {autoTerm ? (
          <RNText style={tx('400', 12, t.colors.muted, { marginTop: 8 })} accessibilityLiveRegion="polite">
            {`Showing work for "${autoTerm}"`}
          </RNText>
        ) : null}
      </View>
    ) : null;
  const noResults =
    shown === null || shown.length > 0 ? null : forYouNow && forYouError !== null ? (
      <StateBlock
        kind="error"
        title="Couldn’t load work for you"
        error={forYouError}
        actionLabel="Try again"
        onAction={() => setForYouTry((n) => n + 1)}
        linkLabel="Jobs near me"
        onLink={() => pickChip('near')}
      />
    ) : forYouNow && !narrowed ? (
      <StateBlock
        kind="empty"
        icon="briefcase"
        title="Nothing matches your skills yet"
        body="Add more skills in your profile, or browse every open task."
        actionLabel="Browse all tasks"
        onAction={() => setForYouOn(false)}
        linkLabel="Edit skills"
        onLink={() => go('profileEdit', { tab: 'skills' })}
      />
    ) : failed ? (
      <LoadFailed onRetry={() => void refresh()} />
    ) : nothing ? (
      <SearchEmpty
        role="earn"
        query={query}
        chipLabel={understood.chips[0]?.label}
        km={at && filters.work !== 'remote' ? filters.km : null}
        fallbacks={fallbacks}
        onWider={(km) => setJobFilters({ ...filters, km: km || WIDER_KM })}
        onRemote={filters.work === 'local' ? () => setJobFilters({ ...filters, work: 'all' }) : undefined}
        onRelated={runSearch}
      />
    ) : !query && !narrowed ? (
      // No filter on and still nothing: the area is quiet, not "filtered out" (review I14).
      (() => {
        const next = emptyFeedNext({ km: filters.km, widerKm: WIDER_KM, located: at !== null && filters.work !== 'remote' });
        return (
          <EmptyState
            icon="compass"
            title={next.title}
            body={next.body}
            actionLabel={next.action?.label}
            onAction={next.action ? () => setJobFilters({ ...filters, km: next.action!.km }) : undefined}
          />
        );
      })()
    ) : (
      <View style={{ gap: 12 }}>
        <EmptyState
          icon="compass"
          title={query ? `No tasks match “${query}”` : 'No tasks match these filters'}
          body={narrowed ? 'One tap loosens a filter:' : 'Try searching for something broader.'}
          actionLabel="Clear filters"
          onAction={clearAll}
        />
        {narrowed ? <DropFilters filters={filters} count={countFor} onChange={setJobFilters} /> : null}
      </View>
    );
  const busyNow = (
    <TrendingSection
      onCategory={(c) => {
        // No category filter (owner, 11 Nov): a busy category becomes the search.
        setQ(c);
        setQuery(c);
        setTab(0);
      }}
    />
  );
  const sheets = (
    <>
      {unsaveConfirm.dialog}
      {quick.dialogs}
      <BottomSheet visible={filtersOpen} onClose={() => setFiltersOpen(false)} title="Filters">
        <FiltersPanel
          initial={filters}
          jobs
          place={{ ...place, onChange: () => (setFiltersOpen(false), place.onChange()), onUseMine: () => (setFiltersOpen(false), place.onUseMine()) }}
          count={countFor}
          words={{ one: 'task', many: 'tasks' }}
          onApply={applyFilters}
        />
      </BottomSheet>
    </>
  );

  const submitSearch = () => runSearch(q);

  // Desktop (D31 board WebFindWork): the title, search and List / Map switch live in the page header, the filters
  // are a column on the left, the jobs are rows of one list card. Same data, filters and actions as the phone list.
  if (desktop) {
    return (
      <DesktopPageFrame screen="explore" header>
        <DesktopPageScope active>
          <FindWorkHeader
            search={
              <FindWorkSearch value={q} onChange={setQ} onSubmit={submitSearch} onFocusChange={onFocusChange} inputRef={searchRef} placeholder="E.g. data entry, logo design, home tutoring…" voice={voice} />
            }
            onMap={onMap}
          />
          <ListPage
            scrollProps={{ contentContainerStyle: { paddingTop: 8, paddingBottom: 28, paddingHorizontal: 20 } }}
            filters={
              <FindWorkFilters
                filters={filters}
                onChange={setJobFilters}
                onClear={clearAll}
                clearable={narrowed || query !== ''}
                area={at ? (place.label.split(',')[0] ?? null) : null}
                onChangeArea={place.onChange}
              />
            }
          >
            <View style={{ marginBottom: 20 }}>
              <JobsNearHero onOpenMap={onMap} />
            </View>
            {tab === 0 && (looksLike || understoodRows) ? <View style={{ marginBottom: 16 }}>{looksLike ?? understoodRows}</View> : null}
            {tab === 0 && aiRow ? <View style={{ marginBottom: 16 }}>{aiRow}</View> : null}
            {tab === 0 ? <View style={{ marginBottom: 12 }}>{chipRow}</View> : null}
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap', marginBottom: 16 }}>
              <View style={{ flex: 1, minWidth: 280 }}>
                <UnderTabs tabs={['Tasks', 'Busy now', 'How it works']} active={tab} onPick={setTab} />
              </View>
              {tab === 0 ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                  <RNText style={tx('500', 13, t.colors.muted)} numberOfLines={1}>{countText}</RNText>
                  <SortSelect value={filters.sort} onChange={(sort) => setJobFilters({ ...filters, sort })} />
                </View>
              ) : null}
            </View>
            {tab === 0 && hasNow ? <View style={{ marginTop: -8, marginBottom: 12 }}>{nowNote}</View> : null}
            {tab === 2 ? (
              <HowItWorks side="earn" />
            ) : tab === 1 ? (
              busyNow
            ) : shown === null ? (
              loadingCards
            ) : noResults ? (
              <>
                {areaNote}
                {noResults}
              </>
            ) : (
              <View style={{ borderRadius: t.radius.lg, borderWidth: 1, borderColor: t.colors.line, backgroundColor: t.colors.surface, overflow: 'hidden' }}>
                {(visible ?? shown).map((task, i) => (
                  <WorkCard
                    key={task.id}
                    row
                    task={task}
                    index={i}
                    saved={saved.has(task.id)}
                    quoted={offers.has(task.id)}
                    commission={commission}
                    km={taskKm(at, task)}
                    onOpen={cardActions(task).open}
                    onApply={cardActions(task).apply}
                    onAccept={canAccept(task) ? cardActions(task).accept : undefined}
                    onToggleSave={cardActions(task).save}
                    promoted={promoState(task.id)}
                    forYou={forYouNow}
                  />
                ))}
                {moreRow ? <View style={{ paddingHorizontal: 20, paddingBottom: 6 }}>{moreRow}</View> : null}
                {moreRow ? null : (
                  <View style={{ borderTopWidth: 1, borderTopColor: t.colors.line, paddingVertical: 14, paddingHorizontal: 20 }}>
                    <RNText style={tx('500', 13, t.colors.muted)}>
                      Showing all {shown.length}
                      {caps.near ? '+' : ''} {shown.length === 1 && !caps.near ? 'task' : 'tasks'}
                    </RNText>
                  </View>
                )}
              </View>
            )}
            {tab === 0 && shown !== null && !noResults ? fairRules : null}
          </ListPage>
          {sheets}
        </DesktopPageScope>
      </DesktopPageFrame>
    );
  }

  return (
    <ScreenList
      above={<ExploreHeader />}
      tint={t.colors.purple}
      data={tab === 0 && visible ? visible : []}
      footer={
        tab === 0 && (fairRules || moreRow) ? (
          <View style={{ paddingHorizontal: 20, paddingBottom: 8 }}>
            {moreRow}
            {fairRules}
          </View>
        ) : null
      }
      keyExtractor={(task) => task.id}
      renderItem={({ item: task, index: i }) => card(task, i)}
      onRefresh={() => void refresh()}
      refreshing={refreshing}
      header={
        <>
        {titleRow}
        {/* The hero: a short map strip of open jobs round the area you chose. */}
        <View style={{ paddingHorizontal: 20, paddingTop: 14 }}>
          <JobsNearHero onOpenMap={onMap} />
        </View>
        {searchBox}
        {looksLike || understoodRows ? <View style={{ paddingHorizontal: 20 }}>{looksLike ?? understoodRows}</View> : null}
        {aiRow ? <View style={{ paddingHorizontal: 20, marginTop: 10 }}>{aiRow}</View> : null}
        <View style={{ marginTop: 16 }}>
          <UnderlineTabs tabs={['Tasks', 'Busy now', 'How it works']} active={tab} onPick={setTab} />
        </View>
        <View style={{ paddingHorizontal: 20, paddingTop: 16 }}>
          {tab === 2 ? (
            <HowItWorks side="earn" />
          ) : tab === 1 ? (
            busyNow
          ) : (
            <>
              {/* One chip row (All, For you, Near you, Remote, Today), then the Filters button and what is set, each with an x. */}
              {chipRow}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 10, marginHorizontal: -20 }} contentContainerStyle={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20 }}>
                <FiltersButton count={changedFilters(filters)} onPress={() => setFiltersOpen(true)} />
                {filters.work === 'remote' || !at ? null : <QuickChip label={`${filters.km} km`} open onPress={() => setFiltersOpen(true)} />}
                <JobChips filters={filters} onChange={setJobFilters} />
              </ScrollView>

              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 16 }}>
                <RNText style={tx('700', 13, t.colors.ink, { flex: 1 })} numberOfLines={2}>
                  {countText}
                </RNText>
                {clearAllButton}
              </View>
              <RNText style={tx('500', 12, t.colors.muted, { marginTop: 2 })}>Sorted by {SORT_LABELS[filters.sort].toLowerCase()}</RNText>
              {nowNote}
              {areaNote}

              {shown === null ? loadingCards : noResults}
            </>
          )}
        </View>
        </>
      }
    >
      {sheets}
    </ScreenList>
  );
}

