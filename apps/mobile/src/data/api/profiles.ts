import { reportError } from '../../lib/errors';
import { reviewsForRole } from '../../lib/reviewsByRole';
import { reuseWhileFresh } from '../../lib/freshness';
import { signInRouteFor, type SignInRoute } from '../../lib/username';
import type { Tables, Enums } from '@taskdrop/db-types';
import { type Profile, act } from './core';

export type Review = Tables<'reviews'> & { author: Profile | null };

export const listReviewsAbout = (userId: string, role: Enums<'app_role'>, limit = 10) =>
  act<Review[]>('listReviewsAbout', { userId, role, limit }).then((rows) => reviewsForRole(rows, role));

export type PosterStats = { profile: Profile | null; requestsPosted: number };

export const getPosterStats = (posterId: string) => act<PosterStats>('getPosterStats', { posterId });

/** The tab bar's badge. Recounted on every screen change, so a count from moments ago with nothing changed since is reused (lib/freshness.ts). */
export const countNeedsAttention = (_userId: string, mode: 'poster' | 'worker') =>
  reuseWhileFresh('countNeedsAttention', mode, () => act<number>('countNeedsAttention', { mode }));

/**
 * Profiles are read by many screens, often for the same person within the same
 * second, so they are kept briefly and concurrent reads share one request.
 */
export const PROFILE_TTL_MS = 20_000;
export const profileCache = new Map<string, { at: number; p: Promise<Profile | null> }>();

export function getProfile(userId: string, opts: { fresh?: boolean } = {}): Promise<Profile | null> {
  const hit = profileCache.get(userId);
  if (!opts.fresh && hit && Date.now() - hit.at < PROFILE_TTL_MS) return hit.p;
  const p = act<Profile | null>('getProfile', { userId });
  profileCache.set(userId, { at: Date.now(), p });
  p.catch(() => profileCache.delete(userId));
  return p;
}

/** Store a profile row the app just wrote, so the next read has it. */
export function primeProfile(row: Profile): void {
  profileCache.set(row.id, { at: Date.now(), p: Promise.resolve(row) });
}

/** Drop a cached profile after a write that did not return the row. */
export function forgetProfile(userId: string): void {
  profileCache.delete(userId);
}

/**
 * Where a freshly-signed-in user should land: setup for a first run, the "Pick a username" page for a finished
 * setup with no username (plan 1.18), home otherwise.
 */
export async function postSignInRoute(userId: string): Promise<SignInRoute> {
  try {
    return signInRouteFor(await getProfile(userId));
  } catch (e) {
    // Reads already retry on a blip (lib/retry.ts). If the profile still cannot be read, a returning
    // person is far more likely than a new one, and putting them through onboarding again risks
    // overwriting what they set up. A brand-new person who lands on Home can finish from Profile.
    reportError(e, 'sign-in-route');
    return 'home';
  }
}

// ------------------------------------------------------------- analytics ---

