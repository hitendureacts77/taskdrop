/**
 * Where the website sends people who want the Android app (design D17).
 *
 * `/get` is the one fixed address everything points at (the banner, the sheet,
 * the QR code, anything printed). Later, when the app is on Google Play, only
 * ANDROID_APK_URL changes (to the Play listing); no link anywhere else moves.
 *
 * This file is plain TypeScript with no React Native imports so the unit tests
 * can run it directly. Anything that touches the browser takes it as an
 * argument or is wrapped in try/catch (storage can be blocked or throw).
 */

/**
 * The Download button opens the `app-download` Edge Function, which sends the phone to the newest
 * finished Android build from Expo (supabase/functions/app-download). No build address is kept here,
 * so a new build never needs a code change. `base` is EXPO_PUBLIC_SUPABASE_URL (staging or production).
 */
export function apkDownloadUrl(base: string | null | undefined): string {
  return `${(base ?? '').replace(/\/+$/, '')}/functions/v1/app-download`;
}

/** The newest Android build this site can give: its version (may be unknown), or null when there is none. */
export type ApkBuild = { version: string | null };

/**
 * Asks once whether there is an Android app to download. The real site had none on 23 Dec 2026 and its
 * "Get app" button led to an error, so nothing offers the app until this says yes. No answer counts as none.
 */
export async function askApkBuild(base: string | null | undefined, ask: typeof fetch = fetch): Promise<ApkBuild | null> {
  if (!base) return null;
  try {
    const r = await ask(`${apkDownloadUrl(base)}?json=1`);
    if (!r.ok) return null;
    const j = (await r.json()) as { version?: string | null } | null;
    return { version: j?.version ? String(j.version).slice(0, 20) : null };
  } catch {
    return null;
  }
}

let build: Promise<ApkBuild | null> | null = null;
/** The same answer for the bar, the sheet and /get: one request a page load. */
export function apkBuild(): Promise<ApkBuild | null> {
  build ??= askApkBuild(process.env.EXPO_PUBLIC_SUPABASE_URL);
  return build;
}

/** The fixed address of the download page on the website. */
export const GET_PATH = '/get';

/** How long the top bar stays hidden after the visitor closes it. */
export const BANNER_HIDE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

const KEY_BANNER_DISMISSED = 'taskdrop.getApp.bannerDismissedAt';
const KEY_SHEET_SHOWN = 'taskdrop.getApp.sheetShown';
const KEY_VISITS = 'taskdrop.getApp.visits';
const KEY_VISIT_COUNTED = 'taskdrop.getApp.visitCounted';

/** An Android phone (or tablet) browser. */
export function isAndroidWeb(ua: string | null | undefined): boolean {
  return /\bAndroid\b/i.test(ua ?? '');
}

/**
 * An iPhone or iPad. iPadOS asks for the desktop site and reports a Mac, so a
 * "Macintosh" with a touch screen counts as an iPad (a real Mac has no touch points).
 */
export function isAppleMobile(ua: string | null | undefined, maxTouchPoints = 0): boolean {
  const s = ua ?? '';
  if (/\b(iPhone|iPad|iPod)\b/i.test(s)) return true;
  return /\bMacintosh\b/i.test(s) && maxTouchPoints > 1;
}

/** The download page itself, with or without a trailing slash. */
export function isGetPath(pathname: string | null | undefined): boolean {
  return pathname === GET_PATH || pathname === `${GET_PATH}/`;
}

/** Which top bar a browser gets: the Android phone bar, the desktop bar (with a QR code), or none. */
export type BannerKind = 'android' | 'desktop';

/**
 * The "Get the Android app" top bar shows on every browser (Android phones and
 * desktops alike) except iPhones and iPads (the app is Android-only for now)
 * and the download page itself.
 */
export function bannerKind(
  ua: string | null | undefined,
  maxTouchPoints: number,
  pathname: string | null | undefined,
): BannerKind | null {
  if (isGetPath(pathname)) return null;
  if (isAppleMobile(ua, maxTouchPoints)) return null;
  return isAndroidWeb(ua) ? 'android' : 'desktop';
}

/**
 * The top bar shows unless it was closed in the last 14 days. A time in the
 * future (a clock that moved, or a damaged value) never hides it.
 */
export function shouldShowBanner(now: number, dismissedAt: number | null | undefined): boolean {
  if (dismissedAt == null || !Number.isFinite(dismissedAt)) return true;
  if (dismissedAt > now) return true;
  return now - dismissedAt >= BANNER_HIDE_DAYS * DAY_MS;
}

/** How far someone has to scroll on their first visit before the bar comes in. */
export const BANNER_SCROLL_PX = 24;
/** Under this width it is a phone (the same line as TABLET_MIN_WIDTH in widthClass.ts). */
export const BANNER_PHONE_WIDTH = 600;

/**
 * On a phone-width screen the bar waits for the first scroll or the second visit (full app review J4): five strips
 * stood above the post box. Wider screens show it at once.
 */
export function bannerWaits(width: number, visit: number): boolean {
  return width < BANNER_PHONE_WIDTH && visit < 2;
}

/**
 * Which visit this is, counted once per browser tab session. Blocked storage counts as a later visit, so the bar
 * is never lost for good.
 */
export function countVisit(): number {
  try {
    const seen = Number(localStorage.getItem(KEY_VISITS)) || 0;
    if (sessionStorage.getItem(KEY_VISIT_COUNTED) === '1') return Math.max(1, seen);
    localStorage.setItem(KEY_VISITS, String(seen + 1));
    sessionStorage.setItem(KEY_VISIT_COUNTED, '1');
    return seen + 1;
  } catch {
    return 2;
  }
}

/**
 * The one-time sheet: Android browsers only, once per browser, and not while
 * the visitor has said no thanks by closing the top bar.
 */
export function shouldShowSheet(input: {
  ua: string | null | undefined;
  now: number;
  bannerDismissedAt: number | null | undefined;
  sheetShown: boolean;
}): boolean {
  if (!isAndroidWeb(input.ua)) return false;
  if (input.sheetShown) return false;
  return shouldShowBanner(input.now, input.bannerDismissedAt);
}

// ---- browser storage (always guarded) ---------------------------------------

function read(key: string): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    // Blocked or full: the prompt may come back on the next visit, which is harmless.
  }
}

export function readBannerDismissedAt(): number | null {
  const raw = read(KEY_BANNER_DISMISSED);
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export function writeBannerDismissedAt(now: number): void {
  write(KEY_BANNER_DISMISSED, String(now));
}

export function readSheetShown(): boolean {
  return read(KEY_SHEET_SHOWN) === '1';
}

export function writeSheetShown(): void {
  write(KEY_SHEET_SHOWN, '1');
}

/** The browser's user agent and touch points, or empty values outside a browser. */
export function browserInfo(): { ua: string; touch: number } {
  if (typeof navigator === 'undefined') return { ua: '', touch: 0 };
  return { ua: navigator.userAgent ?? '', touch: navigator.maxTouchPoints ?? 0 };
}
