import { useEffect, useMemo, useState } from 'react';
import { View, Text as RNText, Platform } from 'react-native';
import { useAuth } from '../providers/AuthProvider';
import { useLastKnown } from '../lib/lastKnown';
import { knownKey } from '../lib/lastKnownCore';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { pickedPlaceName } from '../lib/place';
import { NEAR_PEOPLE_KM, useNearPeople } from '../lib/useNearPeople';
import { peopleCountText, peopleCounts } from '../lib/presence';
import { useMyArea } from '../lib/useMyArea';
import { Icon } from './Icon';
import { Shimmer } from './kit';
import { JobsMap, type JobPin } from './JobsMap';
import { personPin } from './mapPins';
import { LocationSheet } from './LocationSheet';
import { MapStrip, STRIP_FILL, STRIP_HEIGHT } from './MapStrip';
import { cardSurface } from './ui';
import { Pressy, tx } from './primitives';

/** The reach of Hire Home's helpers card, in km (the same as the old "Helpers near you" map). */
const NEAR_KM = NEAR_PEOPLE_KM;

/**
 * Hire Home's map card (task 1.19 H): the same short live strip as Earn's "Open the map" card, in jade, with
 * helpers round the poster's area. Soft circles show the area, never the spot (plan D11). Any tap opens the
 * full helpers map, where the services, faces and the helper sheet live. Without an area it is one line that
 * opens the area picker. Never an empty box.
 */
export function HelpersNearHero() {
  const t = useTheme();
  const { go } = useNav();
  const { area, loaded, choose } = useMyArea();
  const { list, now } = useNearPeople(area, loaded);
  const [pickPlace, setPickPlace] = useState(false);
  const { userId, guest } = useAuth();
  // J7: the last counts show at once with an "updating" dot; the map box shimmers with the area name until tiles arrive.
  const [tilesReady, setTilesReady] = useState(Platform.OS !== 'web');
  useEffect(() => {
    const id = setTimeout(() => setTilesReady(true), 6000);
    return () => clearTimeout(id);
  }, []);
  const freshSummary = useMemo(() => {
    if (!list) return null;
    const nearest = list.reduce((m, w) => Math.min(m, w.km), Infinity);
    const { n, live } = peopleCounts(list, now);
    return { n, live, nearest: Number.isFinite(nearest) ? nearest : null };
  }, [list, now]);
  const known = useLastKnown<{ n: number; live: number; nearest: number | null }>(
    knownKey(userId ?? (guest ? 'guest' : null), 'helpersNear'),
    freshSummary,
  );

  const openMap = () => (area ? go('nearMap', { mode: 'people', centre: { lat: area.lat, lng: area.lng }, radiusKm: NEAR_KM }) : go('explore'));

  let body: React.ReactNode;
  if (!area && !loaded) {
    body = <Shimmer height={STRIP_HEIGHT} />;
  } else if (!area) {
    body = (
      <Pressy
        onPress={() => setPickPlace(true)}
        label="Set your area to see workers near you"
        style={[cardSurface(t), { paddingVertical: 14, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }]}
      >
        <Icon name="pin" size={18} color={t.colors.accentDeep} />
        <View style={{ flex: 1 }}>
          <RNText style={tx('800', 14, t.colors.ink)}>Set your area</RNText>
          <RNText style={tx('500', 12.5, t.colors.muted, { marginTop: 1 })} numberOfLines={1}>See workers near you</RNText>
        </View>
        <Icon name="chevronRight" size={16} color={t.colors.muted} />
      </Pressy>
    );
  } else if (list === null && !known.value) {
    body = <Shimmer height={STRIP_HEIGHT} />;
  } else {
    const name = pickedPlaceName(area.label) ?? area.label;
    const pins = (list ?? []).map((w) => personPin(w, now)).filter((p): p is JobPin => p !== null);
    const { n, live, nearest } = known.value!;
    const nearestText = nearest !== null ? (nearest < 1 ? '< 1 km' : `${nearest.toFixed(nearest < 10 ? 1 : 0)} km`) : '';
    body = (
      <MapStrip
        testID="home-helpers-map"
        map={<JobsMap me={area} pins={pins} selectedId={null} onSelect={openMap} height={STRIP_HEIGHT} fill={STRIP_FILL} ringKm={NEAR_KM} tone="people" bare onReady={() => setTilesReady(true)} />}
        shade={!tilesReady || list === null ? name || 'Your area' : null}
        updating={known.updating}
        kicker={'NEAR ' + (name || 'YOU').toUpperCase()}
        title={n === 0 ? `No workers within ${NEAR_KM} km yet` : `${peopleCountText(n)} ${n === 1 ? 'worker' : 'workers'} within ${NEAR_KM} km`}
        sub={
          n === 0
            ? 'Post a task: people online can still send offers'
            : [`${live} active now`, nearestText ? `nearest ${nearestText} away` : null].filter(Boolean).join(' · ')
        }
        subMuted={n === 0}
        onOpenMap={openMap}
      />
    );
  }

  return (
    <View>
      {body}
      <LocationSheet
        visible={pickPlace}
        askForDetails={false}
        onCancel={() => setPickPlace(false)}
        onPick={(p) => {
          setPickPlace(false);
          void choose(p);
        }}
      />
    </View>
  );
}
