import { useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { View, Platform, type StyleProp, type ViewStyle } from 'react-native';
import { AppHeader } from '../components/AppHeader';
import { TabTitle } from '../components/TabTitle';
import { FadeIn } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useNav, type NavParams, type ScreenName } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useAuth } from '../providers/AuthProvider';
import { NearMap, type NearMapLayer } from '../components/NearMap';
import { LocationSheet } from '../components/LocationSheet';
import { LocationPrompt } from '../components/LocationPrompt';
import { useMyArea } from '../lib/useMyArea';
import { LaunchAreaNote } from '../components/LaunchAreaNote';
import { useLivePlace } from '../lib/useLivePlace';
import {
  LOCATION_DISMISSED_KEY,
  dismissedRecently,
  locationAskedThisLaunch,
  markLocationAsked,
  shouldAskForLocation,
} from '../lib/locationAsk';
import { pickedPlaceName, roughPlace } from '../lib/place';
import { useReducedMotion } from '../lib/motion';
import { TABLET_CONTENT, useLayout } from '../lib/layout';
import { setReachPoint } from '../lib/reachPoint';
import { VIEW_FADE_MS, VIEW_FADE_REDUCED_MS, ViewSwap, ViewSwitch } from './explore/ExploreChrome';
import { ExploreIdeas } from './explore/ExploreIdeas';
import { FindWork } from './explore/FindWork';
export {
  TemplateGrid,
  SearchBox,
} from './explore/ExploreIdeas';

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
const TAB_SCREENS: ScreenName[] = ['home', 'explore', 'myTasks', 'money', 'profile', 'search', 'orders'];
const defaultLayer = (mode: string): NearMapLayer => (mode === 'worker' ? 'jobs' : 'people');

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
  // The task page measures from this same point, so a task says one distance everywhere (plan 1.42 item 11).
  const centreLat = centre?.lat;
  const centreLng = centre?.lng;
  useEffect(() => {
    setReachPoint(centreLat != null && centreLng != null ? { lat: centreLat, lng: centreLng } : null);
  }, [centreLat, centreLng]);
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
