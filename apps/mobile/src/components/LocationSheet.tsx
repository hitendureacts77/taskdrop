import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { View, Modal, Animated, AppState, Platform, type TextInputInstance } from 'react-native';
import { initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../providers/ThemeProvider';
import { useAuth } from '../providers/AuthProvider';
import { getProfile } from '../data/api';
import { TopInsetUsedCtx } from './topInsetUsed';
import { MapPicker } from './MapPicker';
import { AddressForm } from './AddressForm';
import {
  resolveCurrentPlace,
  openLocationSettings,
  askToTurnOnLocation,
  locationPermission,
  LocationError,
  searchPlaces,
  searchProvider,
  describeCoords,
  formatAddress,
  type AddressDetails,
  type PickedPlace,
} from '../lib/location';
import { rememberPlace, recentPlaces, loadRecentPlaces } from '../lib/recentPlaces';
import { SearchBar } from './locationSheet/SearchBar';
import { ResultsPanel } from './locationSheet/ResultsPanel';
import { LocateButton } from './locationSheet/LocateButton';
import { AddressPanel } from './locationSheet/AddressPanel';

export type { PickedPlace };

/**
 * Setting a location.
 *
 * There is one screen and it is the map. Not a menu that leads to a map, not
 * three modes to choose between — the map is up from the moment the screen
 * opens, and everything else floats on top of it.
 *
 * Search, the current-location button and the recent list are all just ways of
 * *moving* that map. None of them ends the flow. The flow ends one way: the pin
 * is where you want it and you tap Confirm. That is the whole design, and it is
 * why the address panel is always on screen — at every moment you can see the
 * point you are about to hand over and what it is called.
 *
 * The alternative, which this replaces, was a form whose answer got turned into
 * a pin behind your back. It saved a tap and cost you the one thing that
 * matters: seeing where the pin actually landed.
 *
 * Confirming the pin is not the end, though. A pin reaches the building; it
 * cannot reach the door, so the second half is AddressForm — flat number,
 * landmark, how to get in. Map first and form second, in that order, because
 * the form can then pre-fill the street from the pin rather than asking twice.
 */

/**
 * A wide view of India, only ever used when there is nothing at all to centre on. It is not a pick: Confirm stays
 * off until there is a GPS fix, a saved area, a search result, or the person moved the map (plan 1.42 item 4).
 */
const FALLBACK = { lat: 22.9, lng: 79.6 };
const WIDE_ZOOM = 4;
const CLOSE_ZOOM = 16;

/** Long enough that typing does not fire a request per keystroke. */
const TYPING_PAUSE = 350;


export function LocationSheet({
  visible,
  onCancel,
  onPick,
  askForDetails = true,
}: {
  visible: boolean;
  onCancel: () => void;
  onPick: (place: PickedPlace) => void;
  /**
   * Whether the pin needs a door attached to it.
   *
   * True when someone is saying where a job is: a worker has to find the flat.
   * False when the pin is only a centre point — searching within 6 km of an
   * area does not need a house number, and demanding one is a wall in front of
   * a filter.
   */
  askForDetails?: boolean;
}) {
  const t = useTheme();
  const { userId } = useAuth();
  const insets = useSafeAreaInsets();
  const provider = searchProvider();

  // Where the map is looking. `nonce` exists so that picking the same place
  // twice still recentres: the coordinates would be identical, and MapPicker
  // only follows a genuine change.
  const [target, setTarget] = useState<{ lat: number; lng: number; nonce: number }>({
    ...FALLBACK,
    nonce: 0,
  });
  // Where the pin actually is, which after a drag is not where we sent it.
  const [pin, setPin] = useState<{ lat: number; lng: number }>(FALLBACK);
  const [pinLabel, setPinLabel] = useState('');
  const [naming, setNaming] = useState(false);
  // True once the pin means something: a GPS fix, a saved area, a search result or a move by hand.
  const [picked, setPicked] = useState(false);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PickedPlace[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [recents, setRecents] = useState<PickedPlace[]>(recentPlaces());

  // Map first, then the door details. A back arrow returns to the map with
  // whatever has been typed still intact.
  const [step, setStep] = useState<'map' | 'form'>('map');
  const [details, setDetails] = useState<AddressDetails | undefined>();

  const [locating, setLocating] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // Set when the OS will not ask again. That is the one case where a message
  // is useless on its own -- tapping the button again can never work, so the
  // way out has to be offered instead.
  const [blockedKind, setBlockedKind] = useState<'services-off' | 'blocked' | null>(null);
  const blocked = blockedKind !== null;

  // Ask the OS on arrival rather than waiting for a tap to reveal it.
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    void locationPermission().then(({ granted, canAskAgain }) => {
      if (alive && !granted && !canAskAgain) setBlockedKind('blocked');
    });
    return () => {
      alive = false;
    };
  }, [visible]);
  // The address panel grows when there is a note or a long address, so the
  // button that floats above it has to be told how tall it actually got
  // rather than clearing a height someone guessed once.
  const [panelHeight, setPanelHeight] = useState(180);

  const inputRef = useRef<TextInputInstance>(null);

  /**
   * Name whatever the pin is sitting on. Each move supersedes the last, so a
   * slow reverse-geocode from an earlier position can never overwrite a newer
   * one — hence the token.
   */
  const namingToken = useRef(0);
  const nameThePin = useCallback(async (at: { lat: number; lng: number }) => {
    const mine = ++namingToken.current;
    setNaming(true);
    try {
      const label = await describeCoords(at.lat, at.lng);
      if (mine === namingToken.current) setPinLabel(label);
    } catch {
      if (mine === namingToken.current) setPinLabel('');
    } finally {
      if (mine === namingToken.current) setNaming(false);
    }
  }, []);

  /** Move the map somewhere, and work out what is there. */
  const goTo = useCallback(
    (at: { lat: number; lng: number }, label?: string) => {
      setPicked(true);
      setTarget((prev) => ({ ...at, nonce: prev.nonce + 1 }));
      setPin(at);
      setPinLabel(label ?? '');
      if (label) {
        // A known name outranks any in-flight lookup, which then never ends "Working out where that is…" itself.
        namingToken.current += 1;
        setNaming(false);
      } else void nameThePin(at);
    },
    [nameThePin],
  );

  /** Resolves true when the map was moved to a real fix, false when it could not be. */
  const findMe = useCallback(async (auto = false): Promise<boolean> => {
    setNote(null);
    setBlockedKind(null);
    setLocating(true);
    try {
      const place = await resolveCurrentPlace({
        // The cached fix lands in milliseconds and moves the map immediately,
        // so the screen responds to the tap instead of sitting still for the
        // seconds a real GPS fix takes.
        onPartial: (at) => goTo(at),
      });
      if (place.lat !== null && place.lng !== null) {
        goTo({ lat: place.lat, lng: place.lng }, place.label);
        return true;
      }
      if (!auto) setNote('Found you, but not precisely — drag the pin to the right spot');
      return false;
    } catch (e) {
      if (e instanceof LocationError && (e.kind === 'blocked' || e.kind === 'services-off')) {
        setBlockedKind(e.kind);
      }
      // The look that runs by itself on opening must not scold: nobody has asked for their location yet.
      if (!auto) setNote(e instanceof Error ? e.message : 'Could not read your location');
      return false;
    } finally {
      setLocating(false);
    }
  }, [goTo]);

  /**
   * The button was pressed while location is off. Do the fixing, not another failed lookup:
   * on Android with the phone's location off, ask to turn it on right here; if that is refused
   * or not possible, open the settings screen where it can be switched on.
   */
  const fixLocation = useCallback(async () => {
    if (blockedKind === 'services-off' && (await askToTurnOnLocation()) === 'enabled') {
      void findMe();
      return;
    }
    const opened = await openLocationSettings(blockedKind ?? undefined);
    if (!opened) {
      // A browser will not let a page open its own permission settings, so say where the control actually is.
      setNote(
        'Allow location for this site in your browser settings, then reload. Some in-app browsers cannot grant it at all — open the site in Chrome or Safari instead.',
      );
    }
  }, [blockedKind, findMe]);

  // Coming back from settings: look again, so switching location on there just works.
  useEffect(() => {
    if (!visible || !blocked || Platform.OS === 'web') return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void findMe(true);
    });
    return () => sub.remove();
  }, [visible, blocked, findMe]);

  // Opening the screen starts by looking for you. That is the common case, and
  // waiting to be asked for permission to be helpful is a tap wasted. If it
  // fails we quietly sit on the last place used instead.
  const opened = useRef(false);
  useEffect(() => {
    if (!visible) {
      opened.current = false;
      return;
    }
    if (opened.current) return;
    opened.current = true;

    setQuery('');
    setResults(null);
    setPanelOpen(false);
    setNote(null);
    setStep('map');
    setDetails(undefined);
    setPicked(false);
    namingToken.current += 1;
    setNaming(false);
    setTarget((prev) => ({ ...FALLBACK, nonce: prev.nonce + 1 }));
    setPin(FALLBACK);
    setPinLabel('');

    let alive = true;
    let haveRecent = false;
    void loadRecentPlaces().then((r) => {
      if (!alive) return;
      setRecents(r);
      const last = r.find((p) => p.lat != null && p.lng != null);
      if (!last) return;
      haveRecent = true;
      // The saved label already has the door details folded into it. Seed the
      // map with the plain area instead, or the next save would compose the
      // flat number on top of an address that already contains it.
      goTo({ lat: last.lat!, lng: last.lng! }, last.area ?? last.label);
      setDetails(last.details);
    });
    void findMe(true).then((found) => {
      // No fix and nothing remembered on this device: start at the area saved
      // on the profile instead of the fallback, which is another city for most.
      if (found || haveRecent || !alive || !userId) return;
      void getProfile(userId)
        .then((p) => {
          if (alive && p?.loc_lat != null && p?.loc_lng != null) {
            goTo({ lat: p.loc_lat, lng: p.loc_lng }, p.loc_label ?? undefined);
          }
        })
        .catch(() => {});
    });
    return () => {
      alive = false;
    };
  }, [visible, goTo, findMe, userId]);

  // Live search. Debounced, and each run is tagged so a slow early response
  // cannot land after a faster later one and show results for a stale query.
  const searchToken = useRef(0);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults(null);
      setSearching(false);
      return;
    }
    const mine = ++searchToken.current;
    setSearching(true);
    const timer = setTimeout(() => {
      void searchPlaces(q)
        .then((hits) => {
          if (mine === searchToken.current) setResults(hits);
        })
        .catch(() => {
          if (mine === searchToken.current) setResults([]);
        })
        .finally(() => {
          if (mine === searchToken.current) setSearching(false);
        });
    }, TYPING_PAUSE);
    return () => clearTimeout(timer);
  }, [query]);

  const chooseResult = (r: PickedPlace) => {
    setNote(null);
    setPanelOpen(false);
    setQuery('');
    setResults(null);
    inputRef.current?.blur();
    // A saved address knows its own flat number; a fresh search hit does not.
    setDetails(r.details);
    if (r.lat != null && r.lng != null) goTo({ lat: r.lat, lng: r.lng }, r.area ?? r.label);
  };

  const area = pinLabel || `${pin.lat.toFixed(4)}, ${pin.lng.toFixed(4)}`;
  // Confirm waits for a real pick and for the pin's name, so no one confirms the wide view of India.
  const canConfirm = picked && !naming;

  /** The pin is agreed. Now find out which door it is, if the caller needs one. */
  const confirmPin = () => {
    if (!canConfirm) return;
    if (!askForDetails) {
      const place: PickedPlace = { label: area, lat: pin.lat, lng: pin.lng, area };
      rememberPlace(place);
      onPick(place);
      return;
    }
    setStep('form');
  };

  const saveAddress = (entered: AddressDetails) => {
    const place: PickedPlace = {
      label: formatAddress(entered, area),
      lat: pin.lat,
      lng: pin.lng,
      area,
      details: entered,
    };
    rememberPlace(place);
    onPick(place);
  };

  // The address panel slides up once we have something to say, so the map is
  // unobstructed for the first beat.
  const rise = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(rise, {
      toValue: visible ? 1 : 0,
      useNativeDriver: Platform.OS !== 'web',
      friction: 9,
      tension: 70,
    }).start();
  }, [visible, rise]);

  // AppGate zeroes insets.top once a banner has used the status-bar gap, but this Modal is its own
  // full-screen window that covers them, so it needs the real status-bar height or the search bar sits under the clock.
  // On the web there is no status bar, so with a banner up it starts below the banner strip instead.
  const bannerUp = useContext(TopInsetUsedCtx);
  const topInset = Math.max(insets.top, initialWindowMetrics?.insets.top ?? 0, Platform.OS === 'web' && bannerUp ? 36 : 12);
  const bottomInset = Math.max(insets.bottom, 12);


  if (step === 'form') {
    return (
      <Modal visible={visible} animationType="slide" onRequestClose={() => setStep('map')}>
        <AddressForm
          area={area}
          pin={pin}
          initial={details}
          topInset={topInset}
          bottomInset={bottomInset}
          onBack={(drafted) => {
            // Keep what was typed. Going back to nudge the pin should not cost
            // someone the flat number they just entered.
            setDetails(drafted);
            setStep('map');
          }}
          onSave={saveAddress}
        />
      </Modal>
    );
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onCancel}>
      <View style={{ flex: 1, backgroundColor: t.colors.bg }}>
        {/* The map is the screen. Everything below is layered over it. */}
        <MapPicker
          lat={target.lat}
          lng={target.lng}
          zoom={picked ? CLOSE_ZOOM : WIDE_ZOOM}
          radius={0}
          controlsTop={topInset + 76}
          onMoved={(next) => {
            // Placing the pin by hand answers whatever the note was warning about.
            setNote(null);
            setPicked(true);
            setPin(next);
            void nameThePin(next);
          }}
        />

        <SearchBar
          topInset={topInset}
          panelOpen={panelOpen}
          query={query}
          searching={searching}
          inputRef={inputRef}
          setPanelOpen={setPanelOpen}
          setQuery={setQuery}
          onCancel={onCancel}
        />

        {/* ---- results / recents, over the map ---- */}
        {panelOpen && (
          <ResultsPanel
            topInset={topInset}
            query={query}
            recents={recents}
            results={results}
            searching={searching}
            provider={provider}
            chooseResult={chooseResult}
          />
        )}

        {/* ---- current location, sitting just above the address panel ---- */}
        {!panelOpen && (
          <LocateButton
            blocked={blocked}
            locating={locating}
            panelHeight={panelHeight}
            fixLocation={fixLocation}
            findMe={() => findMe()}
          />
        )}

        {/* ---- the address panel: always there, always the truth ---- */}
        <AddressPanel
          rise={rise}
          bottomInset={bottomInset}
          setPanelHeight={setPanelHeight}
          naming={naming}
          pinLabel={pinLabel}
          picked={picked}
          locating={locating}
          canConfirm={canConfirm}
          note={note}
          setNote={setNote}
          blocked={blocked}
          blockedKind={blockedKind}
          confirmPin={confirmPin}
        />
      </View>
    </Modal>
  );
}
