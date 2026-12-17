/**
 * App controls: the admin panel's remote switches (migration 092), as the api
 * and app-config functions use them.
 *
 * The merge itself is done in SQL (`get_app_controls`); this file only reads
 * the headers that say who is asking, turns a switch that is off into a plain
 * refusal, and shapes the public answer. No Deno imports on purpose, so it can
 * be exercised from Node.
 */

import { type Environment, parseEnvironment } from "./keyMode.ts";

export const PLATFORM_HEADER = "x-taskdrop-platform";
export const VERSION_HEADER = "x-taskdrop-app-version";

export const PLATFORMS = ["web", "android", "ios"] as const;
export type Platform = (typeof PLATFORMS)[number];

/** Who is asking. A request with no (or an unknown) platform is the old app. */
export type Client = { platform: Platform | null; appVersion: string | null };

// Each part must fit a Postgres int (version_lt casts to int[]); see migration 106.
const VERSION = /^[0-9]{1,6}(\.[0-9]{1,6}){0,2}$/;

export function readClient(headers: { get(name: string): string | null }): Client {
  const p = (headers.get(PLATFORM_HEADER) ?? "").trim().toLowerCase();
  const v = (headers.get(VERSION_HEADER) ?? "").trim();
  return {
    platform: (PLATFORMS as readonly string[]).includes(p) ? (p as Platform) : null,
    appVersion: VERSION.test(v) ? v : null,
  };
}

/**
 * Is this app version below the lowest one allowed? The same rule as private.version_lt (migration 092): part by part,
 * a missing part counts as 0. No version, or no minimum, never needs an update.
 */
export function needsUpdate(version: string | null, min: string | null): boolean {
  if (!version || !min || !VERSION.test(version) || !VERSION.test(min)) return false;
  const [a, b] = [version.split("."), min.split(".")];
  for (let i = 0; i < 3; i++) {
    const d = Number(a[i] ?? 0) - Number(b[i] ?? 0);
    if (d !== 0) return d < 0;
  }
  return false;
}

/** The merged controls for one caller, exactly as `get_app_controls` returns them. */
export type Controls = {
  platform: Platform | null;
  maintenance: boolean;
  maintenance_message: string | null;
  min_version: string | null;
  update_required: boolean;
  update_url: string | null;
  signups_open: boolean;
  signin_phone: boolean;
  signin_google: boolean;
  signin_apple: boolean;
  signin_password: boolean;
  signin_whatsapp: boolean;
  posting: boolean;
  bidding: boolean;
  topups: boolean;
  withdrawals: boolean;
  promotions: boolean;
  chat_photos: boolean;
  /**
   * Feature switches added in migration 358 (plan 1.41): on unless the database says exactly false. Each one stops
   * people STARTING that thing; what is already running finishes (a Hunt runs out, a crew keeps its chat).
   */
  hunt: boolean;
  big_days: boolean;
  crew: boolean;
  repeat_tasks: boolean;
  emergency: boolean;
  reviews: boolean;
  /** When on, posting, offers and withdrawals need a confirmed phone number (migration 097). */
  require_phone_verified: boolean;
  /** Which kind of project this is (migration 127); anything unreadable counts as staging. */
  environment: Environment;
  banner_text: string | null;
  banner_level: "info" | "warning" | "critical" | null;
  banner_link: string | null;
  /**
   * Admin switch "public cache: memo" (migration 149, plan 3.5b layer D): when on, the api shares the
   * same-for-everyone answers inside one server copy. Off unless the database says exactly true.
   * Server-only: not part of the app's public config.
   */
  public_cache_memo: boolean;
  /**
   * The other two public-cache switches (migration 149), read the same way and server-only too. The api does not
   * act on them: 'snapshots' is decided inside the three list functions (kept copy under 30 minutes old, else live),
   * and 'app' belongs to the app's own cache (layer A). Kept here so logs and tests see the whole row.
   */
  public_cache_snapshots: boolean;
  public_cache_app: boolean;
  /** The "How TaskDrop works" YouTube link the admin set (migration 261), or null. */
  walkthrough_url: string | null;
  /** Where people can post jobs (migrations 260/261). Off, or no area, means everywhere. */
  launch_areas: LaunchAreas;
};

/** One launch area: a circle around a centre (migration 260). */
export type LaunchArea = { name: string; lat: number; lng: number; radius_km: number };
export type LaunchAreas = { on: boolean; message: string | null; areas: LaunchArea[] };

export const LAUNCH_AREAS_OFF: LaunchAreas = { on: false, message: null, areas: [] };
export const OUTSIDE_AREA_FALLBACK = "TaskDrop is not open for posting in this area yet. It is coming soon.";

/** Read the launch_areas object; anything odd means off (an outage must not close the country). */
export function parseLaunchAreas(raw: unknown): LaunchAreas {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return LAUNCH_AREAS_OFF;
  const r = raw as Record<string, unknown>;
  const areas = (Array.isArray(r.areas) ? r.areas : [])
    .map((a) => (a && typeof a === "object" ? (a as Record<string, unknown>) : {}))
    .map((a) => ({ name: typeof a.name === "string" ? a.name : "", lat: Number(a.lat), lng: Number(a.lng), radius_km: Number(a.radius_km) }))
    .filter((a) => Number.isFinite(a.lat) && Number.isFinite(a.lng) && Number.isFinite(a.radius_km) && a.radius_km > 0);
  const message = typeof r.message === "string" && r.message.trim() ? r.message.trim() : null;
  return { on: r.on === true && areas.length > 0, message, areas };
}

/** Distance in km between two points (haversine). */
export function kmBetween(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Whether a point may post under the launch areas. True while they are off, and for a point we
 * do not know (a remote job has no place): only a known place outside every circle is refused.
 */
export function insideLaunchAreas(la: LaunchAreas, lat: unknown, lng: unknown): boolean {
  if (!la.on) return true;
  const y = typeof lat === "number" ? lat : Number.NaN;
  const x = typeof lng === "number" ? lng : Number.NaN;
  if (!Number.isFinite(y) || !Number.isFinite(x)) return true;
  return la.areas.some((a) => kmBetween(y, x, a.lat, a.lng) <= a.radius_km);
}

/** The switches the api can refuse an operation for. */
export type Feature =
  | "posting"
  | "bidding"
  | "promotions"
  | "chat_photos"
  | "hunt"
  | "big_days"
  | "crew"
  | "repeat_tasks"
  | "emergency"
  | "reviews";

const FEATURE_WORDS: Record<Feature, string> = {
  posting: "Posting new tasks",
  bidding: "Sending offers",
  promotions: "Promotions",
  chat_photos: "Sending photos in chat",
  hunt: "Starting a new Hunt",
  big_days: "Posting from Big Days",
  crew: "Posting a task for more than one worker",
  repeat_tasks: "Setting a task to repeat",
  emergency: "The Emergency button",
  reviews: "Writing reviews",
};

/**
 * Switches decided by what a request carries (migration 358). Only the start of something is refused: switching
 * repeat OFF on a task, a find on a Hunt that is already running, or a crew chat always go ahead.
 */
export function argFeatures(op: string, args: Record<string, unknown>): Feature[] {
  const out: Feature[] = [];
  if (op === "createTask") {
    if (args.huntWindow != null) out.push("hunt");
    if (args.idea === "big_day") out.push("big_days");
    if (typeof args.crewSize === "number" && args.crewSize > 1) out.push("crew");
    if (args.repeatEvery != null) out.push("repeat_tasks");
    if (args.flag === "emergency") out.push("emergency");
  }
  if (op === "setRepeat" && args.every != null) out.push("repeat_tasks");
  if (op === "submitReview") out.push("reviews");
  return out;
}

/** Which api operation sits behind which switch. Anything not listed is never switched off by a feature flag. */
const OP_FEATURE: Record<string, Feature> = {
  createTask: "posting",
  placeBid: "bidding",
  updateBid: "bidding",
  // A find is a Hunt's offer.
  huntSendFind: "bidding",
  startPromotion: "promotions",
};

/** What keeps working in maintenance and below the minimum version: harmless bookkeeping. */
const ALWAYS_ALLOWED = new Set(["recordDevice", "touchPresence"]);

/** The start of a chat message that is a photo (apps/mobile/src/data/api.ts CHAT_MEDIA_PREFIX). */
const CHAT_MEDIA_PREFIX = "::media::";

export const MAINTENANCE_FALLBACK = "TaskDrop is being updated. Please try again in a little while.";
export const UPDATE_REQUIRED_MESSAGE = "Please update TaskDrop to keep using it.";

export type Refusal = {
  message: string;
  code: "MAINTENANCE" | "UPDATE_REQUIRED" | "FEATURE_OFF" | "PHONE_REQUIRED";
  details: string | null;
};

/** The operations that need a confirmed phone while `require_phone_verified` is on: posting, and every way to take work. */
const PHONE_OPS = new Set(["createTask", "placeBid", "updateBid", "huntSendFind", "acceptInvite"]);
export const PHONE_REQUIRED_MESSAGE = "Please confirm your phone number first. You can do it in Settings.";

/** What the api knows about the caller, beyond the switches. */
export type Caller = { phoneVerified?: boolean };

export const featureOffMessage = (f: Feature) => `${FEATURE_WORDS[f]} is switched off for now. Please try again later.`;

/**
 * Whether `op` may run under these controls; null when it may.
 *
 * `details` carries the switch name for FEATURE_OFF so the app can react to
 * it without parsing words. Missing controls (the lookup failed) never refuse:
 * an outage of the switches must not become an outage of the app.
 */
export function refusalFor(
  op: unknown,
  controls: Controls | null,
  args: Record<string, unknown> = {},
  caller: Caller = {},
): Refusal | null {
  if (!controls || typeof op !== "string" || ALWAYS_ALLOWED.has(op)) return null;
  if (controls.maintenance) {
    return { message: controls.maintenance_message?.trim() || MAINTENANCE_FALLBACK, code: "MAINTENANCE", details: null };
  }
  if (controls.update_required) {
    return { message: UPDATE_REQUIRED_MESSAGE, code: "UPDATE_REQUIRED", details: controls.min_version };
  }
  let feature: Feature | undefined = Object.prototype.hasOwnProperty.call(OP_FEATURE, op) ? OP_FEATURE[op] : undefined;
  if (op === "createUpload" && args.purpose === "chat") feature = "chat_photos";
  if (op === "sendMessage" && typeof args.body === "string" && args.body.startsWith(CHAT_MEDIA_PREFIX)) feature = "chat_photos";
  if (feature && !controls[feature]) return { message: featureOffMessage(feature), code: "FEATURE_OFF", details: feature };
  for (const f of argFeatures(op, args)) {
    if (!controls[f]) return { message: featureOffMessage(f), code: "FEATURE_OFF", details: f };
  }
  // Launch areas (migration 260): a new job with a place outside every area. FEATURE_OFF so the app refreshes its config.
  if (op === "createTask" && controls.launch_areas && !insideLaunchAreas(controls.launch_areas, args.locLat, args.locLng)) {
    return { message: controls.launch_areas.message ?? OUTSIDE_AREA_FALLBACK, code: "FEATURE_OFF", details: "launch_areas" };
  }
  // Only a known "no": if we could not tell whether the phone is confirmed, the request goes ahead.
  if (controls.require_phone_verified && PHONE_OPS.has(op) && caller.phoneVerified === false) {
    return { message: PHONE_REQUIRED_MESSAGE, code: "PHONE_REQUIRED", details: null };
  }
  return null;
}

/** Read what `get_app_controls` returned; null if it is not the shape we expect. */
export function parseControls(data: unknown): Controls | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  const bool = (k: string, dflt: boolean) => (typeof d[k] === "boolean" ? (d[k] as boolean) : dflt);
  const text = (k: string) => (typeof d[k] === "string" && (d[k] as string).trim() ? (d[k] as string) : null);
  const level = d.banner_level === "info" || d.banner_level === "warning" || d.banner_level === "critical" ? d.banner_level : null;
  return {
    platform: (PLATFORMS as readonly string[]).includes(String(d.platform)) ? (d.platform as Platform) : null,
    maintenance: bool("maintenance", false),
    maintenance_message: text("maintenance_message"),
    min_version: text("min_version"),
    update_required: bool("update_required", false),
    update_url: text("update_url"),
    signups_open: bool("signups_open", true),
    signin_phone: bool("signin_phone", true),
    signin_google: bool("signin_google", true),
    signin_apple: bool("signin_apple", true),
    signin_password: bool("signin_password", true),
    signin_whatsapp: bool("signin_whatsapp", false),
    posting: bool("posting", true),
    bidding: bool("bidding", true),
    topups: bool("topups", true),
    withdrawals: bool("withdrawals", true),
    promotions: bool("promotions", true),
    chat_photos: bool("chat_photos", true),
    hunt: bool("hunt", true),
    big_days: bool("big_days", true),
    crew: bool("crew", true),
    repeat_tasks: bool("repeat_tasks", true),
    emergency: bool("emergency", true),
    reviews: bool("reviews", true),
    require_phone_verified: bool("require_phone_verified", false),
    environment: parseEnvironment(d.environment),
    banner_text: text("banner_text"),
    banner_level: level,
    banner_link: text("banner_link"),
    public_cache_memo: d.public_cache_memo === true,
    public_cache_snapshots: d.public_cache_snapshots === true,
    public_cache_app: d.public_cache_app === true,
    walkthrough_url: text("walkthrough_url"),
    launch_areas: parseLaunchAreas(d.launch_areas),
  };
}

/**
 * What the app-config function answers (and what the app reads). The admin
 * panel's preview should render exactly this.
 */
export type AppConfig = {
  platform: Platform | null;
  appVersion: string | null;
  maintenance: { on: boolean; message: string | null };
  update: { required: boolean; minVersion: string | null; url: string | null };
  features: {
    signups: boolean;
    signInPhone: boolean;
    signInGoogle: boolean;
    signInApple: boolean;
    signInPassword: boolean;
    signInWhatsApp: boolean;
    posting: boolean;
    bidding: boolean;
    topups: boolean;
    withdrawals: boolean;
    promotions: boolean;
    chatPhotos: boolean;
    /** Migration 358: the app hides the way in while one is off (the api refuses it either way). */
    hunt: boolean;
    bigDays: boolean;
    crew: boolean;
    repeatTasks: boolean;
    emergency: boolean;
    reviews: boolean;
    /** Plan 3.5b layer A: the app may reuse the same-for-everyone lists for a short time (admin switch "public cache: app"). Off unless set. */
    publicCache: boolean;
  };
  /** True when posting, offers and withdrawals need a confirmed phone number. */
  requirePhoneVerified: boolean;
  /** "staging" (fake money; the apps show the ribbon) or "production". Staging when it cannot be read. */
  environment: Environment;
  banner: { text: string; level: "info" | "warning" | "critical"; link: string | null } | null;
  /** The "How TaskDrop works" YouTube link (migration 261), or null. */
  walkthroughUrl: string | null;
  /** Where people can post jobs (migration 260). The api refuses createTask outside them while on. */
  launchAreas: { on: boolean; message: string | null; areas: { name: string; lat: number; lng: number; radiusKm: number }[] };
  /** How long the app may keep this before asking again. */
  ttlSeconds: number;
};

export const CONFIG_TTL_SECONDS = 60;

export function publicConfig(c: Controls, client: Client): AppConfig {
  return {
    platform: client.platform,
    appVersion: client.appVersion,
    maintenance: { on: c.maintenance, message: c.maintenance ? c.maintenance_message?.trim() || MAINTENANCE_FALLBACK : null },
    update: { required: c.update_required, minVersion: c.min_version, url: c.update_url },
    features: {
      signups: c.signups_open,
      signInPhone: c.signin_phone,
      signInGoogle: c.signin_google,
      signInApple: c.signin_apple,
      signInPassword: c.signin_password,
      signInWhatsApp: c.signin_whatsapp,
      posting: c.posting,
      bidding: c.bidding,
      topups: c.topups,
      withdrawals: c.withdrawals,
      promotions: c.promotions,
      chatPhotos: c.chat_photos,
      hunt: c.hunt,
      bigDays: c.big_days,
      crew: c.crew,
      repeatTasks: c.repeat_tasks,
      emergency: c.emergency,
      reviews: c.reviews,
      publicCache: c.public_cache_app,
    },
    requirePhoneVerified: c.require_phone_verified,
    environment: c.environment,
    banner: c.banner_text ? { text: c.banner_text, level: c.banner_level ?? "info", link: c.banner_link } : null,
    walkthroughUrl: c.walkthrough_url,
    launchAreas: {
      on: c.launch_areas.on,
      message: c.launch_areas.message,
      areas: c.launch_areas.areas.map((a) => ({ name: a.name, lat: a.lat, lng: a.lng, radiusKm: a.radius_km })),
    },
    ttlSeconds: CONFIG_TTL_SECONDS,
  };
}

/** What the app uses when it cannot reach app-config: everything on, and staging (the safe side on this project). */
export const OPEN_CONFIG: AppConfig = publicConfig(parseControls({})!, { platform: null, appVersion: null });

/**
 * A short-lived memo of controls per platform, kept in the function
 * instance. Every api call needs the controls; one lookup per half minute per
 * instance keeps that from becoming a database round trip per call. If a
 * refresh fails, the last good answer is used rather than failing the request.
 *
 * The caller's version decides one thing only, `update_required`, so `load` asks without a version and it is worked
 * out here for each caller: there are never more than four entries, however many versions are out there.
 */
export class ControlsCache {
  private entries = new Map<string, { at: number; value: Controls }>();
  private inflight = new Map<string, Promise<Controls | null>>();

  constructor(private ttlMs: number, private now: () => number = Date.now) {}

  async get(client: Client, load: () => Promise<Controls | null>): Promise<Controls | null> {
    const value = await this.forPlatform(client.platform, load);
    return value && { ...value, update_required: needsUpdate(client.appVersion, value.min_version) };
  }

  private forPlatform(platform: Platform | null, load: () => Promise<Controls | null>): Promise<Controls | null> {
    const key = platform ?? "-";
    const hit = this.entries.get(key);
    if (hit && this.now() - hit.at < this.ttlMs) return Promise.resolve(hit.value);
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const p = load()
      .catch(() => null)
      .then((value) => {
        this.inflight.delete(key);
        if (value) {
          this.entries.set(key, { at: this.now(), value });
          return value;
        }
        return hit?.value ?? null;
      });
    this.inflight.set(key, p);
    return p;
  }
}
