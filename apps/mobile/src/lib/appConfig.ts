import { AppState } from 'react-native';
import { appPlatform, appVersion } from './appInfo';
import { reportError } from './errors';
import { log } from './monitoring';
import { isTransient, retryWhile } from './retry';
import { parseEnvironment, type AppEnvironment } from './environment';
import { setPublicCache } from './freshness';
import { LAUNCH_AREAS_OFF, normaliseLaunchAreas, type LaunchAreas } from './launchAreas';

/**
 * What the admin panel has switched for this app: maintenance, a newer
 * version required, an announcement banner, and which features are on.
 *
 * Read from the public `app-config` function at start-up, whenever the app
 * comes back to the foreground, every few minutes, and straight away when a
 * server call comes back refused because of a switch. The server enforces
 * every switch itself; this only decides what the screens show. If the answer
 * cannot be fetched, the last good one stays, and at first everything is on --
 * an outage of the switches must not lock people out.
 *
 * Mirrors AppConfig in supabase/functions/_shared/controls.ts.
 *
 * `environment` says whether this is the staging copy (fake money, fake data) or
 * production. Until the backend sends it, and for any value but "production", it
 * is "staging" (see environment.ts).
 */
export type AppConfig = {
  environment: AppEnvironment;
  maintenance: { on: boolean; message: string | null };
  update: { required: boolean; minVersion: string | null; url: string | null };
  features: {
    signups: boolean;
    signInPhone: boolean;
    signInGoogle: boolean;
    signInApple: boolean;
    signInPassword: boolean;
    /** WhatsApp sign-in (plan S.6). Unlike the other sign-in switches, missing means OFF. */
    signInWhatsApp: boolean;
    posting: boolean;
    bidding: boolean;
    promotions: boolean;
    chatPhotos: boolean;
    /** Migration 358 (admin switches): while one is off the app hides its way in; the api refuses it anyway. */
    hunt: boolean;
    bigDays: boolean;
    crew: boolean;
    repeatTasks: boolean;
    emergency: boolean;
    reviews: boolean;
    /** Plan 3.5b layer A: may the app reuse the same-for-everyone lists for a short time? Off unless the server says true. */
    publicCache: boolean;
  };
  banner: { text: string; level: 'info' | 'warning' | 'critical'; link: string | null } | null;
  /** The "How TaskDrop works" YouTube link set in the admin (migration 261), or null. */
  walkthroughUrl: string | null;
  /** Where people can post jobs (migration 260). Off, or no area, means everywhere (lib/launchAreas.ts). */
  launchAreas: LaunchAreas;
};


export const OPEN_CONFIG: AppConfig = {
  environment: 'staging',
  maintenance: { on: false, message: null },
  update: { required: false, minVersion: null, url: null },
  features: {
    signups: true,
    signInPhone: true,
    signInGoogle: true,
    signInApple: true,
    signInPassword: true,
    signInWhatsApp: false,
    posting: true,
    bidding: true,
    promotions: true,
    chatPhotos: true,
    hunt: true,
    bigDays: true,
    crew: true,
    repeatTasks: true,
    emergency: true,
    reviews: true,
    publicCache: false,
  },
  banner: null,
  walkthroughUrl: null,
  launchAreas: LAUNCH_AREAS_OFF,
};


const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/** Whatever came back, made safe: anything missing or odd means "on", never "off". */
export function normaliseConfig(raw: unknown): AppConfig {
  if (!raw || typeof raw !== 'object') return OPEN_CONFIG;
  const r = raw as Record<string, unknown>;
  const obj = (k: string) => (r[k] && typeof r[k] === 'object' ? (r[k] as Record<string, unknown>) : {});
  const m = obj('maintenance');
  const u = obj('update');
  const f = obj('features');
  const feature = (k: keyof AppConfig['features']) => (typeof f[k] === 'boolean' ? (f[k] as boolean) : true);
  const b = r.banner && typeof r.banner === 'object' ? (r.banner as Record<string, unknown>) : null;
  const level = b?.level === 'warning' || b?.level === 'critical' ? b.level : 'info';
  return {
    environment: parseEnvironment(r.environment),
    maintenance: { on: m.on === true, message: text(m.message) },
    update: { required: u.required === true, minVersion: text(u.minVersion), url: text(u.url) },
    features: {
      signups: feature('signups'),
      signInPhone: feature('signInPhone'),
      signInGoogle: feature('signInGoogle'),
      signInApple: feature('signInApple'),
      signInPassword: feature('signInPassword'),
      signInWhatsApp: f.signInWhatsApp === true,
      posting: feature('posting'),
      bidding: feature('bidding'),
      promotions: feature('promotions'),
      chatPhotos: feature('chatPhotos'),
      hunt: feature('hunt'),
      bigDays: feature('bigDays'),
      crew: feature('crew'),
      repeatTasks: feature('repeatTasks'),
      emergency: feature('emergency'),
      reviews: feature('reviews'),
      // Unlike the others, missing or odd means OFF: reusing answers is the thing that must be opted into.
      publicCache: f.publicCache === true,
    },
    banner: b && text(b.text) ? { text: text(b.text)!, level, link: text(b.link) } : null,
    walkthroughUrl: text(r.walkthroughUrl),
    launchAreas: normaliseLaunchAreas(r.launchAreas),
  };
}

let current: AppConfig = OPEN_CONFIG;
const listeners = new Set<() => void>();

export const getAppConfig = () => current;

export function subscribeAppConfig(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

let inflight: Promise<void> | null = null;

/**
 * A good answer is not asked for again within this long (the server marks it good for the same 60 s). One start
 * used to ask twice: as the script loads, then again when AppGate mounted after the first answer was in.
 */
const REUSE_MS = 60_000;
let answeredAt: number | null = null;

/** A fetch that never got an answer: no network, our own 8-second timeout, or the page being left. */
function isReachFailure(e: unknown): boolean {
  const name = e instanceof Error ? e.name : '';
  const msg = e instanceof Error ? e.message : '';
  return name === 'AbortError' || /network request failed|failed to fetch|fetch failed|load failed|networkerror|aborted/i.test(msg);
}

/** Ask again. `fresh` skips the one-minute reuse and the browser's cache (used after a server refusal). */
export function refreshAppConfig(fresh = false): Promise<void> {
  if (inflight) return inflight;
  const age = answeredAt === null ? null : Date.now() - answeredAt;
  if (!fresh && age !== null && age >= 0 && age < REUSE_MS) return Promise.resolve();
  inflight = (async () => {
    try {
      const base = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
      if (!base) return;
      const q = new URLSearchParams({ forceFunctionRegion: 'ap-south-1' });
      if (appPlatform) q.set('platform', appPlatform);
      if (appVersion) q.set('version', appVersion);
      // One try, with the blip rule from retry.ts: a deploy or a dropped connection is asked again.
      type Try = { res: Response } | { err: unknown };
      const out = await retryWhile<Try>(
        async () => {
          const ctl = new AbortController();
          const timer = setTimeout(() => ctl.abort(), 8000);
          try {
            return {
              res: await fetch(`${base}/functions/v1/app-config?${q}`, {
                headers: { apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '' },
                cache: fresh ? 'no-store' : 'default',
                signal: ctl.signal,
              }),
            };
          } catch (err) {
            return { err };
          } finally {
            clearTimeout(timer);
          }
        },
        (r) => ('err' in r ? true : isTransient({ status: r.res.status })),
      );
      if ('err' in out) throw out.err;
      if (!out.res.ok) return;
      const next = normaliseConfig(await out.res.json());
      answeredAt = Date.now();
      // Before anything else: the reuse helpers read this switch (lib/freshness.ts), and turning it off forgets what was kept.
      setPublicCache(next.features.publicCache);
      if (!sameJson(next, current)) {
        current = next;
        for (const fn of [...listeners]) fn();
      }
    } catch (e) {
      // Not reaching the server (offline, a deploy, a page being left) is not an app bug: a log line, not an issue.
      // Anything else (an unreadable answer) is.
      if (isReachFailure(e)) log.warn('app config not reachable');
      else reportError(e, 'app-config');
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

const POLL_MS = 5 * 60_000;

/** Fetch now, then keep it fresh. Returns a stop function. */
export function startAppConfig(): () => void {
  void refreshAppConfig();
  const timer = setInterval(() => void refreshAppConfig(), POLL_MS);
  const sub = AppState.addEventListener('change', (state) => {
    if (state === 'active') void refreshAppConfig();
  });
  return () => {
    clearInterval(timer);
    sub.remove();
  };
}
