import { Platform } from 'react-native';
import { type NearbyWorker } from '../../data/extras';
import { type MapJob } from '../NearMapParts';
import { REMOTE_LIMIT } from '../../lib/findWorkRead';
import { createRefreshCache } from '../../lib/mapRefresh';
import { fakePinCount } from '../../lib/fakePins';

// Read once, from the address the page was opened with (the router drops the query on its first move).
export const BOOT_FAKE_PINS = fakePinCount(Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.search : undefined);

/** The desktop side panel. */
export const PANEL_W = 400;
export const PANEL_GAP = 16;
/**
 * The phone sheet resting low: a slim bar (handle, one line on the best offer or nearest helper with
 * "See all", the layer chips), so the map fills the screen (owner video, 10 Nov: plan D24).
 */
export const PEEK_H = 118;
/** About how tall a picked job's card is on a phone, so the map keeps its pin above it. */
export const CARD_H = 300;
/** About how tall a tapped helper's sheet is, so the map keeps their pin above it. */
export const HELPER_H = 430;
/**
 * The map is asked for everything the server will give (a country-wide reach, its newest 200), so zooming out
 * shows every task (PR 295); the distance choice only filters the list and cards and zooms the map to fit.
 */
export const WIDE_KM = 20000;
export const ITEMS = 200;
/** The most remote jobs asked for: the same read and number as the Find work list (B170). */
export const REMOTE_ITEMS = REMOTE_LIMIT;
/** The phone's top pill. */
export const TOP_BAR_H = 70;

/** Where the person last typed a distance; the zoom tip is shown once per device. */
export const TIP_KEY = 'taskdrop.map.zoomTipSeen';

export type Point = { lat: number; lng: number };

/** With no area chosen the map shows the whole country: about the middle of India, zoomed out as far as the map goes. */
export const INDIA_CENTRE: Point = { lat: 22.5, lng: 79 };
export const INDIA_ZOOM = 5;
export const noPick = () => {};

/** Answers kept for a few minutes, by rounded centre and reach (decision 36b). */
export const jobsCache = createRefreshCache<{ rows: MapJob[]; nearFull: boolean }>();
export const helpersCache = createRefreshCache<NearbyWorker[]>();
/** A search already on its way is shared, not asked twice. */
export const inFlight = new Map<string, Promise<unknown>>();
export function once<T>(key: string, make: () => Promise<T>): Promise<T> {
  const have = inFlight.get(key) as Promise<T> | undefined;
  if (have) return have;
  const p = make().finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}

/**
 * What the map shows. 'jobs' = open tasks (Earn), 'people' = helpers (Hire). The opt-in "People" layer (plan D20)
 * was removed in task 1.21 row A (owner, 27 Nov): the map is for finding work, not people.
 */
export type NearMapLayer = 'jobs' | 'people';

/** The Explore list's search, applied to the jobs on the map too (Jobs layer only). The filters are shared (lib/jobFiltersStore). */
export type NearMapListFilter = {
  query: string;
  /** The ids the list's smart search found (by meaning); the map keeps exactly these, not a words match. Null while unknown. */
  ids?: ReadonlySet<string> | null;
};
