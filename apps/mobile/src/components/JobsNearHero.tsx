import { useEffect, useMemo, useState } from 'react';
import { View, Text as RNText, Platform } from 'react-native';
import { useAuth } from '../providers/AuthProvider';
import { useLastKnown } from '../lib/lastKnown';
import { knownKey } from '../lib/lastKnownCore';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { type TaskWithPoster } from '../data/api';
import { readNearJobs } from '../lib/nearReads';
import { taskToFeedRow } from '../lib/openTask';
import { pickedPlaceName } from '../lib/place';
import { useMyArea } from '../lib/useMyArea';
import { FIND_WORK_LIMIT, capped } from '../lib/findWorkRead';
import { KM_STEPS, filterJobs, jobsSummary } from '../lib/mapFilters';
import { setJobFilters, useJobFilters } from '../lib/jobFiltersStore';
import { Icon } from './Icon';
import { Shimmer, rupees } from './kit';
import { JobsMap, type JobPin } from './JobsMap';
import { jobPin } from './mapPins';
import { LocationSheet } from './LocationSheet';
import { ModeLockSheet } from './ModeLockSheet';
import { cardSurface } from './ui';
import { Pressy, tx } from './primitives';
import { MapStrip, STRIP_FILL, STRIP_HEIGHT } from './MapStrip';

/**
 * The top of Find work: a short live map strip of open jobs round the area they
 * chose (price pins), with what is near over its left side and "Open the map".
 * Without an area it is one line that opens the area picker. Never an empty box.
 */
/** Earn Home's taller map (task 1.29). */
const EARN_MAP_HEIGHT = 300;

export function JobsNearHero({
  onOpenMap,
  hideSetArea,
  withSwitch = false,
  from,
}: {
  onOpenMap?: () => void;
  hideSetArea?: boolean;
  /** Earn Home: the "Tasks · N | Workers" switch floats over the map and the map is 300 tall. */
  withSwitch?: boolean;
  /** Find work: the point its list measures from (picked place, else GPS, else saved area), so the count is the list's. */
  from?: { lat: number; lng: number } | null;
}) {
  const t = useTheme();
  const { go } = useNav();
  const { area, loaded, choose } = useMyArea();
  // B170: the distance is the shared Find work one (list and map), not a card-only 25 km, and the count
  // goes through the same filters and words as theirs. The read is the list's size; a full read says "200+".
  const filters = useJobFilters();
  const radius = filters.km;
  const [all, setRows] = useState<(TaskWithPoster & { km: number })[] | null>(null);
  // The list's own filter and distance code, from the same point, so the count is the list's "within N km" number.
  const centre = from ?? (area ? { lat: area.lat, lng: area.lng } : null);
  const rows = all ? filterJobs(all, [], centre, { ...filters, work: 'local' }) : null;
  const full = all ? capped(all.length, FIND_WORK_LIMIT) : false;
  const [at, setAt] = useState(0);
  const [pickPlace, setPickPlace] = useState(false);
  const [lockOpen, setLockOpen] = useState(false);
  const mapH = withSwitch ? EARN_MAP_HEIGHT : STRIP_HEIGHT;
  const { userId, guest } = useAuth();
  // J7: the last counts show at once with an "updating" dot; the map box shimmers with the area name until tiles arrive.
  const [tilesReady, setTilesReady] = useState(Platform.OS !== 'web');
  useEffect(() => {
    const id = setTimeout(() => setTilesReady(true), 6000);
    return () => clearTimeout(id);
  }, []);
  const freshSummary = useMemo(() => {
    if (!rows) return null;
    const best = rows.reduce((m, r) => Math.max(m, r.benchmark_minor), 0);
    const nearest = rows.reduce((m, r) => Math.min(m, r.km), Infinity);
    return { count: rows.length, best, nearest: Number.isFinite(nearest) ? nearest : null, full };
  }, [rows, full]);
  const known = useLastKnown<{ count: number; best: number; nearest: number | null; full: boolean }>(
    knownKey(userId ?? (guest ? 'guest' : null), `jobsNear.${radius}`),
    freshSummary,
  );

  useEffect(() => {
    if (!area) {
      setRows(loaded ? [] : null);
      return;
    }
    let alive = true;
    setRows(null);
    // Posters ride along so the zoomed-in map can show who posted each task.
    void readNearJobs(centre ?? area, radius)
      .then((r) => {
        if (alive) {
          setAt(Date.now());
          setRows(r);
        }
      })
      .catch(() => alive && setRows([]));
    return () => {
      alive = false;
    };
  }, [area, centre?.lat, centre?.lng, radius, loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  const name = area ? (pickedPlaceName(area.label) ?? area.label) : null;
  const pins = (rows ?? []).map((r) => jobPin(r, at)).filter((x): x is JobPin => x !== null);
  const openMap = () => {
    if (onOpenMap) onOpenMap();
    else if (area) go('nearMap', { mode: 'jobs', centre: { lat: area.lat, lng: area.lng }, radiusKm: radius });
  };
  // The next step up from the distance now set; a distance between steps (12 km) goes to the next one, not back to 2 km.
  const nextRadius = () => setJobFilters({ ...filters, km: KM_STEPS.find((k) => k > radius) ?? KM_STEPS[0]! });

  let body: React.ReactNode;
  if (!area && !loaded) {
    body = <Shimmer height={mapH} />;
  } else if (!area && hideSetArea) {
    // The page already asks for the area once (the bar at the top): no second card.
    return null;
  } else if (!area) {
    body = (
      <Pressy
        onPress={() => setPickPlace(true)}
        label="Set your area to see tasks and prices near you"
        style={[cardSurface(t), { paddingVertical: 14, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }]}
      >
        <Icon name="pin" size={18} color={t.colors.accentDeep} />
        <View style={{ flex: 1 }}>
          <RNText style={tx('800', 14, t.colors.ink)}>Set your area</RNText>
          <RNText style={tx('500', 12.5, t.colors.muted, { marginTop: 1 })} numberOfLines={1}>See tasks and prices near you</RNText>
        </View>
        <Icon name="chevronRight" size={16} color={t.colors.muted} />
      </Pressy>
    );
  } else if (rows === null && !known.value) {
    body = <Shimmer height={mapH} />;
  } else {
    const { count, best, nearest, full: knownFull } = known.value!;
    const nearestText = nearest !== null ? (nearest < 1 ? '< 1 km' : `${nearest.toFixed(nearest < 10 ? 1 : 0)} km`) : '';
    body = (
      <MapStrip
        map={
          <JobsMap
            me={area}
            pins={pins}
            selectedId={null}
            onReady={() => setTilesReady(true)}
            onSelect={(id) => {
              const hit = (rows ?? []).find((r) => r.id === id);
              if (hit) go('taskDetail', { row: taskToFeedRow(hit) });
            }}
            height={mapH}
            fill={STRIP_FILL}
            ringKm={radius}
            bare
          />
        }
        kicker={'NEAR ' + (name ?? 'YOU').toUpperCase()}
        shade={!tilesReady || rows === null ? name ?? 'Your area' : null}
        updating={known.updating}
        title={count === 0 ? `No tasks within ${radius} km` : jobsSummary(count, 0, radius, 'local', { near: knownFull })}
        titleLabel={`Change the distance, now ${radius} km`}
        onTitle={nextRadius}
        sub={count > 0 ? `Top pay ${rupees(best / 100)}${nearestText ? ` · nearest ${nearestText} away` : ''}` : 'Tap the distance to widen it, or try remote work'}
        subMuted={count === 0}
        onOpenMap={openMap}
        height={mapH}
        topLeft={
          withSwitch ? (
            <View style={{ flexDirection: 'row', gap: 2, padding: 3, borderRadius: 999, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.line }}>
              <View accessibilityRole="tab" accessibilityState={{ selected: true }} style={{ paddingVertical: 7, paddingHorizontal: 13, borderRadius: 999, backgroundColor: t.colors.btn }}>
                <RNText style={tx('800', 12.5, t.colors.onBtn)}>Tasks · {count}</RNText>
              </View>
              <Pressy
                onPress={() => setLockOpen(true)}
                label="Workers"
                style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 7, paddingHorizontal: 13, borderRadius: 999 }}
              >
                <Icon name="lock" size={12} color={t.colors.muted} />
                <RNText style={tx('600', 12.5, t.colors.muted)}>Workers</RNText>
              </Pressy>
            </View>
          ) : undefined
        }
      />
    );
  }

  return (
    <View>
      {body}
      <ModeLockSheet visible={lockOpen} want="helpers" onClose={() => setLockOpen(false)} />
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
