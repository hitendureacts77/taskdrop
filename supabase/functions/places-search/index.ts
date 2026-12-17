import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.116.0";
import { jsonObject, readBody } from "../_shared/body.ts";
import { captureServerError, guarded, logServer } from "../_shared/monitoring.ts";
import { STANDING_REFUSAL, mustRefuse, standingOf } from "../_shared/standing.ts";
import { placesSource } from "../_shared/sendCaps.ts";
import { type Db, callerFromClaims, cutoffOf, endedBefore, tokenFacts } from "../api/core.ts";
import { GuestCeiling, GuestLocalLimit, guestAddress, guestNetKey, guestRateKey, isGuestToken } from "../api/guest.ts";
import { answerGuest, guestPlaceAsk, guestPlacesAllowed, roundForGuest } from "./guest.ts";
import { INDIA_BBOX, photonAreaName, photonPlaces, type PhotonFeature } from "./photon.ts";
import { googleAreaName, googlePlaces, sourceOf, type GooglePlace } from "./google.ts";
import { MIN_HOP_MS, PlaceMemo, deadlineFrom, hopMs } from "./keep.ts";

/**
 * Place search for the app, so no Google key ships in the web bundle or APK.
 *
 * The app used to call Google Places directly with EXPO_PUBLIC_GOOGLE_MAPS_API_KEY,
 * which anyone could read out of the bundle and spend (audit F-23). Now:
 *   - signed-in callers (verify_jwt, then getClaims, with the same standing and ended-session checks as api);
 *     guests (the public key with nobody behind it) get
 *     OpenStreetMap only, through handleGuest below, with the limits of ./guest.ts (B100, B145),
 *   - 60 searches per 10 minutes per account (public.take_places_quota; asked together with the daily cap below
 *     through public.take_places_search, migration 315, in one round trip),
 *   - a daily cap on billed Google calls per account (150) and in total (3,000), after which the free OpenStreetMap
 *     search answers (public.take_places_daily, migration 153),
 *   - the key lives here: an Edge Function secret GOOGLE_MAPS_API_KEY, or a
 *     Vault entry of the same name;
 *   - each outside service is waited on for at most 2.5 s and one request stops asking after 7 s (./keep.ts), and an
 *     OpenStreetMap answer is kept for a day in this instance's memory (never Google's: its terms forbid storing
 *     place names and addresses).
 * With no key set it answers { configured: false } and the app falls back to
 * OpenStreetMap, exactly as it did before a key existed.
 *
 * Same request the app made before: the new Places API (searchText), a field
 * mask of three fields (Google bills per field), up to six results.
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-region",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const LIMIT = 60;
const WINDOW_MIN = 10;

let vaultKey: string | null = null;

async function mapsKey(admin: ReturnType<typeof createClient>): Promise<string> {
  const fromEnv = Deno.env.get("GOOGLE_MAPS_API_KEY");
  if (fromEnv) return fromEnv;
  if (vaultKey !== null) return vaultKey;
  const { data } = await admin.rpc("app_secrets");
  vaultKey = String((data as Record<string, string> | null)?.GOOGLE_MAPS_API_KEY ?? "");
  return vaultKey;
}

/** OpenStreetMap answers already asked for, for this instance (F10). */
const memo = new PlaceMemo();

Deno.serve(guarded("places-search", async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  // From here on, how long outside services may still be asked.
  const deadline = deadlineFrom();

  const url = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const asCaller = createClient(url, anonKey, { auth: { persistSession: false } });
  // Guest mode (B100): exactly the project's public key with nobody behind it, recognised as the api does.
  const sentJwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const jwt = sentJwt || (req.headers.get("apikey") === anonKey ? anonKey : "");
  // The public key alone names nobody, so do not check it as a person first (B181: one refused call per guest search).
  if (jwt && jwt === anonKey) return await handleGuest(req, url, deadline);
  // Checked here against the project's cached public keys, not by asking the auth service on every search (F10).
  const claims = jwt ? await asCaller.auth.getClaims(jwt).catch(() => null) : null;
  const userId = callerFromClaims(claims);
  if (!userId) {
    if (jwt && isGuestToken(jwt, anonKey, claims)) return await handleGuest(req, url, deadline);
    return json({ error: "Sign in first" }, 401);
  }

  // A suspended or deleted person's token still checks out for up to an hour: refuse it here as the api does (task 2.14, H46).
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  // Asked together: the person's standing, and whether this token's session was ended after it was issued.
  const [standing, cutoff] = await Promise.all([standingOf(admin, userId), cutoffOf(admin, userId)]);
  if (mustRefuse(standing)) {
    await logServer("warn", "places-search", "refused: " + standing + " account", { user_id: userId });
    return json({ error: STANDING_REFUSAL, code: "UNAUTHENTICATED" }, 401);
  }
  if (endedBefore(cutoff, tokenFacts(claims))) {
    return json({ error: "You were signed out. Please sign in again.", code: "UNAUTHENTICATED" }, 401);
  }
  if (standing === null) await logServer("warn", "places-search", "account standing unavailable", { user_id: userId });

  let body: { q?: unknown; lat?: unknown; lng?: unknown };
  try {
    const sent = await jsonObject(req);
    if (!sent) return json({ error: "Bad request" }, 400);
    body = sent;
  } catch {
    return json({ error: "Bad request" }, 400);
  }

  // Two questions: "where is this text" ({ q }) and "what is here" ({ lat, lng }).
  const lat = typeof body.lat === "number" ? body.lat : NaN;
  const lng = typeof body.lng === "number" ? body.lng : NaN;
  const reverse = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const q = String(body.q ?? "").trim();
  if (!reverse && (q.length < 2 || q.length > 120)) return json({ configured: true, places: [] });

  // Both budgets in one round trip (F10). Google bills per call, so when it is about to be asked (a text search with
  // a key) the call is also counted against a daily cap per person and a daily total (migration 153, finding H39).
  const key = reverse ? "" : await mapsKey(admin);
  const { data: budget, error: quotaErr } = await admin.rpc("take_places_search", {
    p_user: userId,
    p_limit: LIMIT,
    p_window_minutes: WINDOW_MIN,
    p_daily: Boolean(key),
  });
  if (quotaErr) {
    await logServer("error", "places-search", "search budget unavailable", { error: quotaErr.message });
    await captureServerError(new Error(quotaErr.message), { fn: "places-search", step: "take_places_search" });
    return json({ error: "Try again in a moment" }, 503);
  }
  const { within, daily } = (budget ?? {}) as { within?: boolean; daily?: string | null };
  if (within !== true) return json({ error: "Too many searches. Try again in a few minutes." }, 429);

  // An area name is all that is asked for, so the point is rounded to about a kilometre before it leaves (S1-24).
  if (reverse) return json({ label: await osmReverse(roundForGuest(lat), roundForGuest(lng), deadline, userId) });

  // No Google key, or Google has nothing: OpenStreetMap answers, from here, so
  // the app does not have to call it (it refuses anonymous app traffic).
  if (!key) return json(await osmAnswer(q, false, deadline, userId));

  // Past either daily cap, or if the counter cannot be reached, the free OpenStreetMap search answers instead:
  // the app already accepts that, so nothing breaks and nothing is billed.
  if (daily === "error") {
    await logServer("error", "places-search", "daily search cap unavailable");
    await captureServerError(new Error("take_places_daily failed"), { fn: "places-search", step: "take_places_daily" });
  }
  if (placesSource(daily) === "osm") {
    return json(await osmAnswer(q, true, deadline, userId));
  }

  try {
    const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "places.displayName,places.formattedAddress,places.location",
      },
      body: JSON.stringify({ textQuery: q, maxResultCount: 6 }),
      signal: AbortSignal.timeout(hopMs(deadline) || MIN_HOP_MS),
    });
    if (!res.ok) {
      // A rejected key or an exhausted quota shows up here first.
      await logServer("error", "places-search", "Google rejected the search", { http_status: res.status });
      return json(await osmAnswer(q, true, deadline, userId));
    }
    const out = (await res.json()) as {
      places?: {
        displayName?: { text?: string };
        formattedAddress?: string;
        location?: { latitude?: number; longitude?: number };
      }[];
    };
    const places = (out.places ?? [])
      .map((p) => ({
        label: tidy(p.formattedAddress ?? p.displayName?.text ?? q) || q,
        lat: p.location?.latitude ?? null,
        lng: p.location?.longitude ?? null,
      }))
      .filter((p) => p.lat !== null && p.lng !== null);
    if (places.length) return json({ configured: true, places, source: "google" });
    return json(await osmAnswer(q, true, deadline, userId));
  } catch (e) {
    // Google unreachable: fall back to OpenStreetMap.
    await logServer("warn", "places-search", "Google unreachable", { error: e instanceof Error ? e.message : String(e) });
    return json(await osmAnswer(q, true, deadline, userId));
  }
}));

/** The guests' stand-in limiter while api_guest_spend cannot be reached, and the "all guests are over" minute. */
const guestLocalLimit = new GuestLocalLimit();
const guestCeiling = new GuestCeiling();

/**
 * A guest's place search (B100, B145): OpenStreetMap only, from here, with the typed text capped, the point rounded
 * to about a kilometre and the guest limits of ./guest.ts. Never the signed-in quotas; Google only as the capped
 * backup when both OpenStreetMap services refuse this server (migration 243).
 */
async function handleGuest(req: Request, url: string, deadline: number): Promise<Response> {
  const read = await readBody(req).catch(() => null);
  const raw = read?.ok ? read.text : "";
  if (raw.length > 2_000) return json({ error: "Bad request" }, 400);
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Bad request" }, 400);
  }
  const ask = guestPlaceAsk(body);
  // Nothing worth looking up: the same empty answer a signed-in caller gets, and nothing is counted.
  if (!ask) return json({ configured: true, places: [] });

  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const address = guestAddress(req.headers);
  // Keyed with the server key as in api, so a stored key cannot be turned back into an address (../_shared/clientIp.ts).
  const [key, net] = await Promise.all([guestRateKey(address, serviceKey), guestNetKey(address, serviceKey)]);
  const verdict = await guestPlacesAllowed(admin as unknown as Db, key, net, guestLocalLimit, guestCeiling, (why) => {
    void logServer("warn", "places-search", "guest limiter unavailable", { error: why });
  });
  if (verdict === "limited") return json({ error: "Too many searches. Try again in a few minutes." }, 429);
  if (verdict === "busy") return json({ error: "Try again in a moment" }, 503);
  return json(await answerGuest(ask, {
    search: (q) => osmSearch(q, deadline, key),
    reverse: (lat, lng) => osmReverse(lat, lng, deadline, key),
  }));
}

// OpenStreetMap's Nominatim asks every client to identify itself and to stay
// under about one request a second; the per-account budget above keeps us there.
const OSM = { "User-Agent": "TaskDrop/1.0 (support@taskdrop.in)", "Accept-Language": "en" };

// A service that just refused this server is skipped for a while, so a search does not wait on two refusals
// before the backup answers (the app gives up after 8 s; 28 Nov 2026 a cold start plus both refusals took longer).
const SKIP_MS = 15 * 60_000;
let osmSkipUntil = 0;
let photonSkipUntil = 0;
const refused = (status: number) => status === 403 || status === 429;

/** One space after each comma and no doubled spaces, the same as the app's tidyLabel (B176). */
function tidy(label: string): string {
  return label.split(",").map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean).join(", ");
}

/** The OpenStreetMap answer, crediting Google when the capped Google backup answered instead. */
async function osmAnswer(q: string, configured: boolean, deadline: number, who: string) {
  const places = await osmSearch(q, deadline, who);
  return { configured, places, source: sourceOf(places) };
}

async function osmSearch(q: string, deadline: number, who: string): Promise<{ label: string; lat: number; lng: number; via?: string }[]> {
  const kept = await memo.places(q);
  if (kept) return kept;
  if (Date.now() < osmSkipUntil) return await photonSearch(q, deadline, who);
  const ms = hopMs(deadline);
  if (!ms) return [];
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=in&q=${encodeURIComponent(q)}`, {
      headers: OSM,
      signal: AbortSignal.timeout(ms),
    });
    if (!res.ok) {
      if (refused(res.status)) osmSkipUntil = Date.now() + SKIP_MS;
      await logServer("warn", "places-search", "OpenStreetMap search refused", { http_status: res.status });
      return await photonSearch(q, deadline, who);
    }
    const list = (await res.json()) as { display_name?: string; name?: string; lat?: string; lon?: string }[];
    return await memo.keepPlaces(q, list
      .map((r) => ({
        // The full display_name is a mouthful; the first few parts read like an address.
        label: tidy(r.display_name?.split(",").slice(0, 3).join(",") ?? "") || r.name || q,
        lat: Number(r.lat),
        lng: Number(r.lon),
      }))
      .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng)));
  } catch (e) {
    await logServer("warn", "places-search", "OpenStreetMap unreachable", { error: e instanceof Error ? e.message : String(e) });
    return await photonSearch(q, deadline, who);
  }
}

/** A short name for a point (an area, not a door), or null when there is none. */
async function osmReverse(lat: number, lng: number, deadline: number, who: string): Promise<string | null> {
  const kept = await memo.area(lat, lng);
  if (kept) return kept;
  if (Date.now() < osmSkipUntil) return await photonReverse(lat, lng, deadline, who);
  const ms = hopMs(deadline);
  if (!ms) return null;
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&lat=${lat}&lon=${lng}`, {
      headers: OSM,
      signal: AbortSignal.timeout(ms),
    });
    if (!res.ok) {
      if (refused(res.status)) osmSkipUntil = Date.now() + SKIP_MS;
      await logServer("warn", "places-search", "OpenStreetMap reverse lookup refused", { http_status: res.status });
      return await photonReverse(lat, lng, deadline, who);
    }
    const out = (await res.json()) as { display_name?: string; name?: string };
    return await memo.keepArea(lat, lng, out.name || tidy(out.display_name?.split(",").slice(0, 3).join(",") ?? "") || null);
  } catch {
    return await photonReverse(lat, lng, deadline, who);
  }
}

// Backup when Nominatim refuses this server (403 from 27 Nov 2026): Photon, the free OpenStreetMap search by komoot.
async function photonSearch(q: string, deadline: number, who: string): Promise<{ label: string; lat: number; lng: number; via?: string }[]> {
  if (Date.now() < photonSkipUntil) return await googleBackupSearch(q, deadline, who);
  const ms = hopMs(deadline);
  if (!ms) return [];
  try {
    const res = await fetch(`https://photon.komoot.io/api/?limit=10&lang=en&bbox=${INDIA_BBOX}&q=${encodeURIComponent(q)}`, {
      headers: OSM,
      signal: AbortSignal.timeout(ms),
    });
    if (!res.ok) {
      if (refused(res.status)) photonSkipUntil = Date.now() + SKIP_MS;
      await logServer("warn", "places-search", "Photon search refused", { http_status: res.status });
      return await googleBackupSearch(q, deadline, who);
    }
    const out = (await res.json()) as { features?: PhotonFeature[] };
    return await memo.keepPlaces(q, photonPlaces(out.features ?? [], q).map((p) => ({ ...p, label: tidy(p.label) })));
  } catch (e) {
    await logServer("warn", "places-search", "Photon unreachable", { error: e instanceof Error ? e.message : String(e) });
    return await googleBackupSearch(q, deadline, who);
  }
}

async function photonReverse(lat: number, lng: number, deadline: number, who: string): Promise<string | null> {
  if (Date.now() < photonSkipUntil) return await googleBackupReverse(lat, lng, deadline, who);
  const ms = hopMs(deadline);
  if (!ms) return null;
  try {
    const res = await fetch(`https://photon.komoot.io/reverse?lang=en&lat=${lat}&lon=${lng}`, { headers: OSM, signal: AbortSignal.timeout(ms) });
    if (!res.ok) {
      if (refused(res.status)) photonSkipUntil = Date.now() + SKIP_MS;
      return await googleBackupReverse(lat, lng, deadline, who);
    }
    const out = (await res.json()) as { features?: PhotonFeature[] };
    const name = photonAreaName(out.features ?? []);
    return await memo.keepArea(lat, lng, name ? tidy(name) : null);
  } catch {
    return await googleBackupReverse(lat, lng, deadline, who);
  }
}

// Last backup: both OpenStreetMap services refuse the Supabase servers (403 from 27 Nov 2026), so Google answers,
// with the server's key, at most places_backup_daily_cap calls a day (migration 243), and a share of them per caller (`who`: a person, or a
// guest's address key; migration 422), inside the shared Google total.
// Past the cap, or with no key, nothing is found and the app keeps the typed text and the map pin, as before.
function serviceDb() {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
}

async function googleBackupKey(who: string): Promise<string> {
  const admin = serviceDb();
  const key = await mapsKey(admin);
  if (!key) return "";
  const { data, error } = await admin.rpc("take_places_backup", { p_who: who });
  if (error) {
    await logServer("error", "places-search", "backup search cap unavailable", { error: error.message });
    return "";
  }
  return data === "ok" ? key : "";
}

async function googleBackupSearch(q: string, deadline: number, who: string): Promise<{ label: string; lat: number; lng: number; via?: string }[]> {
  // Checked before the backup's daily count is taken, so a call that will not be made is not counted.
  if (!hopMs(deadline)) return [];
  try {
    const key = await googleBackupKey(who);
    if (!key) return [];
    const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "places.displayName,places.formattedAddress,places.location" },
      body: JSON.stringify({ textQuery: q, maxResultCount: 6, regionCode: "IN" }),
      signal: AbortSignal.timeout(hopMs(deadline) || MIN_HOP_MS),
    });
    if (!res.ok) {
      await logServer("warn", "places-search", "Google backup search refused", { http_status: res.status });
      return [];
    }
    const out = (await res.json()) as { places?: GooglePlace[] };
    return googlePlaces(out.places ?? [], q, tidy);
  } catch (e) {
    await logServer("warn", "places-search", "Google backup unreachable", { error: e instanceof Error ? e.message : String(e) });
    return [];
  }
}

async function googleBackupReverse(lat: number, lng: number, deadline: number, who: string): Promise<string | null> {
  if (!hopMs(deadline)) return null;
  try {
    const key = await googleBackupKey(who);
    if (!key) return null;
    const res = await fetch("https://places.googleapis.com/v1/places:searchNearby", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "places.addressComponents" },
      body: JSON.stringify({ maxResultCount: 1, rankPreference: "DISTANCE", locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius: 1000 } } }),
      signal: AbortSignal.timeout(hopMs(deadline) || MIN_HOP_MS),
    });
    if (!res.ok) {
      await logServer("warn", "places-search", "Google backup area name refused", { http_status: res.status });
      return null;
    }
    const out = (await res.json()) as { places?: GooglePlace[] };
    return googleAreaName(out.places ?? []);
  } catch {
    return null;
  }
}
