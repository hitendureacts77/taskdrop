// How long place search may take, and which answers it keeps (full app review, F10). Pure, so they can be tested.

import { SmallCache, cacheKey } from "../_shared/smallCache.ts";

/** The longest one outside service is waited on. */
export const HOP_MS = 2_500;
/** The longest one request keeps asking services, so a chain of slow ones still answers inside the app's 8 seconds. */
export const TOTAL_MS = 7_000;
/** With less than this left there is no point asking another service. */
export const MIN_HOP_MS = 500;

/** When a request that began `now` must have stopped asking. */
export const deadlineFrom = (now: number = Date.now()) => now + TOTAL_MS;

/** How long the next service may take, or 0 when the request has no time left for it. */
export function hopMs(deadline: number, now: number = Date.now()): number {
  const left = deadline - now;
  return left < MIN_HOP_MS ? 0 : Math.min(HOP_MS, left);
}

/** The same words however they were typed: case, spaces and look-alike characters do not make a new question. */
export const normalQuery = (q: string) => q.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/** Area names are the same for everyone; text that could name a person (an e-mail, a phone number) is never kept. */
export const keepable = (q: string) => !q.includes("@") && (q.match(/\p{Nd}/gu)?.length ?? 0) < 7;

export type Place = { label: string; lat: number; lng: number; via?: string };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * OpenStreetMap answers kept for a day in this instance's memory: the same area asked again costs no outside call.
 * Only OpenStreetMap's: Google's terms do not let its place names and addresses be stored, so its answers are asked
 * each time. Keys are hashes of the normalised words, or of a point already rounded to about a kilometre; nothing
 * about who asked is kept.
 */
export class PlaceMemo {
  private searches: SmallCache<Place[]>;
  private areas: SmallCache<string>;

  constructor(now?: () => number, max = 500) {
    this.searches = new SmallCache<Place[]>(max, DAY_MS, now);
    this.areas = new SmallCache<string>(max, DAY_MS, now);
  }

  async places(q: string): Promise<Place[] | undefined> {
    if (!keepable(q)) return undefined;
    return this.searches.get(await cacheKey(["text", normalQuery(q)]));
  }

  /** Keeps an OpenStreetMap answer (never an empty one, never Google's) and hands it back. */
  async keepPlaces(q: string, places: Place[]): Promise<Place[]> {
    if (keepable(q) && places.length && !places.some((p) => p.via === "google")) {
      this.searches.set(await cacheKey(["text", normalQuery(q)]), places);
    }
    return places;
  }

  /** `lat` and `lng` must already be rounded (roundForGuest). */
  async area(lat: number, lng: number): Promise<string | undefined> {
    return this.areas.get(await cacheKey(["at", lat, lng]));
  }

  async keepArea(lat: number, lng: number, name: string | null): Promise<string | null> {
    if (name) this.areas.set(await cacheKey(["at", lat, lng]), name);
    return name;
  }
}
