import { ACCOUNT_CLOSED, apiError, friendlyMessage, reportError } from '../lib/errors';
import React, { createContext, useContext, useEffect, useMemo, useState, useCallback } from 'react';
import { Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { startGoogleRedirect, takeGoogleReturn } from '../lib/googleRedirect';
import { clientHeaders, installId } from '../lib/appInfo';
import { postSignInRoute } from '../data/api';
import type { SignInRoute } from '../lib/username';
import { GUEST_DRAFTS_OWNER, clearGuestHandoff, clearStaleGuestHandoff, dropGuestHandoffMark, guestHandoffLive, loadGuestChoice, saveGuestChoice, saveGuestHandoffMark, takeGuestHandoff } from '../lib/guest';
import { clearDrafts, moveGuestDrafts } from '../lib/drafts';
import { clearTemplates } from '../lib/postTemplatesStore';
import { clearBigDays, moveGuestBigDays } from '../lib/bigDayStore';
import { allowGuestSaves, dropGuestSaves } from '../lib/guestSaves';
import { adoptGuestWizard, clearWizard, dropGuestWizard } from '../lib/postWizardStore';
import { count, log, setMonitoringUser } from '../lib/monitoring';
import { forgetEverything } from '../lib/freshness';
import { cancelScheduledReminders, currentPushTokenWithoutAsking, forgetPushRegistration } from '../lib/push';
import { forgetPlacesOnDevice } from '../lib/recentPlaces';
import { callApi } from '../lib/gateway';
import { signOutScope, type SignOutOptions } from '../lib/signOutScope';

/**
 * Real Supabase auth: phone OTP via the phone-auth Edge Function, or Google
 * OAuth straight through Supabase.
 *
 * The OTP code arrives by SMS (MSG91, sent server-side). `devCode` comes back
 * only for numbers on the server's TEST_PHONES allowlist, or for every number
 * while the server's development switch is on and SMS is not configured. Verifying swaps a one-time token for a
 * genuine session, which supabase-js then persists and refreshes on its own.
 */

export type WhatsAppStart = { ref: string; secret: string; text: string; waLink: string; expiresAt: string };

export type WhatsAppStatus =
  | { status: 'waiting' }
  | { status: 'expired' }
  | { status: 'needsAccount'; phoneLast4: string | null }
  | { status: 'signedIn'; isNew: boolean };

type AuthCtx = {
  session: Session | null;
  userId: string | null;
  ready: boolean;
  startupFailed: boolean;
  /**
   * Set once, right when a Google sign-in completes on web -- the redirect
   * back is a full page load, so nothing in SignupScreen survives it to route
   * onward the way verifyCode's caller does. Consumed once by Routes(); a
   * restored session on a normal cold start leaves this null.
   */
  postAuthRoute: SignInRoute | null;
  /**
   * Ask for a code. `mode` lets the server stop at the wrong door before any
   * code is made: 'signup' with a number that has an account, or 'signin'
   * with one that has none, rejects with an AuthError saying which. Hands a
   * code back only in development (see phone-auth).
   */
  requestCode: (phone: string, mode?: 'signin' | 'signup') => Promise<{ devCode?: string }>;
  /**
   * Verify the code and start a session. `mode` decides whether an unknown
   * number may be registered: 'signup' creates, 'signin' refuses. Resolves
   * with whether the account was created just now.
   */
  verifyCode: (
    phone: string,
    code: string,
    mode?: 'signin' | 'signup',
  ) => Promise<{ isNew: boolean }>;
  /** WhatsApp sign-in (plan S.6): ask for a message to send. `secret` stays on this device and is the only way to poll. */
  startWhatsApp: () => Promise<WhatsAppStart>;
  /** Poll once. 'signedIn' means a session now exists (isNew is false); 'needsAccount' means the birth-date step comes next. */
  whatsAppStatus: (ref: string, secret: string) => Promise<WhatsAppStatus>;
  /** After the birth-date step: make the account for a verified WhatsApp number and sign in. */
  finishWhatsApp: (ref: string, secret: string) => Promise<{ isNew: boolean }>;
  /** Start Google sign-in. Resolves on native once a session exists; on web
   *  the page navigates away and this never resolves. `intent` is which
   *  door was used: from "Create account", an account that already existed
   *  is signed in with a notice saying so. */
  signInWithGoogle: (intent?: 'signin' | 'signup') => Promise<void>;
  /** Native "Sign in with Apple" (iOS only). Resolves once a session exists;
   *  rejects with "Sign-in was cancelled" if the sheet is dismissed. */
  signInWithApple: () => Promise<void>;
  /** Add Google to the signed-in account (Supabase manual linking). On web the
   *  page navigates away and comes back signed in to the same account with a
   *  notice; on native it resolves once Google is linked. */
  linkGoogle: () => Promise<void>;
  /** A one-off message for the person, e.g. "account already exists". */
  notice: string | null;
  clearNotice: () => void;
  /** Signs out this device only; `{ everywhere: true }` ends the account's sessions on every device. */
  signOut: (opts?: SignOutOptions) => Promise<void>;
  /**
   * Guest mode (D15): no session, and this device chose "Continue as guest". The app then opens on
   * Home with every tab; anything that needs an account opens the "Make your account" pop-up.
   */
  guest: boolean;
  continueAsGuest: () => void;
};

const Ctx = createContext<AuthCtx | null>(null);

const FN_URL = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/phone-auth`;
const ANON = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

/** A phone-auth refusal, with which wrong door it was. */
export class AuthError extends Error {
  accountExists: boolean;
  noAccount: boolean;
  constructor(message: string, flags: { accountExists?: unknown; noAccount?: unknown }) {
    super(message);
    this.accountExists = flags.accountExists === true;
    this.noAccount = flags.noAccount === true;
  }
}

async function callFn(body: Record<string, unknown>) {
  let res: Response;
  try {
    res = await fetch(FN_URL, {
      method: 'POST',
      headers: { apikey: ANON, 'Content-Type': 'application/json', ...clientHeaders(), 'x-taskdrop-install': await installId() },
      body: JSON.stringify(body),
    });
  } catch (e) {
    // No answer at all ("Failed to fetch", "Network request failed"): say it in plain words.
    reportError(e, 'phone-auth');
    throw new Error(friendlyMessage({ message: e instanceof Error ? e.message : '' }));
  }
  // A gateway error (502/503) answers with an HTML page, not JSON.
  let json: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === 'object') json = parsed as Record<string, unknown>;
  } catch {
    json = null;
  }
  if (!res.ok) {
    if (typeof json?.error === 'string' && json.error) throw new AuthError(json.error, json);
    reportError(new Error(`phone-auth answered ${res.status}`), 'phone-auth');
    throw new AuthError(friendlyMessage({ message: '', status: res.status }), json ?? {});
  }
  if (!json) {
    reportError(new Error('phone-auth answered with no JSON'), 'phone-auth');
    throw new Error(friendlyMessage({ message: '' }));
  }
  return json;
}

const GOOGLE_INTENT_KEY = 'td:google-intent';
const EXISTING_GOOGLE =
  'You already have a TaskDrop account with this Google ID, so we signed you in.';
const GOOGLE_LINKED = 'Google is now linked to your account. You can sign in with it.';

/** Made more than a minute ago: an account that existed before this sign-in. */
function existedBefore(createdAt: string | undefined): boolean {
  return Boolean(createdAt) && Date.now() - new Date(createdAt!).getTime() > 60_000;
}

/** The account signed in on this device, as last heard from supabase-js (for clearing its drafts at sign-out). */
let signedInAs: string | null = null;
/** Guest hand-overs and clean-ups, one after another, so a second auth event never races the first. */
let guestSettling: Promise<void> = Promise.resolve();

/**
 * A session appeared. If it is the guest's own sign-in from the pop-up (lib/guestHandoff.ts), what they made as a
 * guest becomes the account's: drafts, saved tasks (moved when Home opens) and a half-made post. Otherwise someone
 * else signed in on this phone, and the guest's things are dropped, never shown to them (hunt round 2, B31).
 *
 * This runs for every session event, also when the app opens already signed in or the token is renewed. The places
 * (recent addresses, the guest's area, recent searches) are kept under one name for guest and account alike, so they
 * go only when this device was in guest mode until now (T27): the account's own places are never wiped.
 */
async function settleGuestThings(userId: string, live: boolean): Promise<void> {
  const wasGuest = await loadGuestChoice();
  try {
    await settleGuestLeftovers(userId, live, wasGuest);
  } finally {
    // An account now: guest mode is over on this device (a later sign-out shows the sign-in page). Last, so the next
    // session event sees that the guest's things are already settled.
    await saveGuestChoice(false);
  }
}

async function settleGuestLeftovers(userId: string, live: boolean, wasGuest: boolean): Promise<void> {
  if (await takeGuestHandoff(live)) {
    // The half-made post first: "Post my request" resumes right after this sign-in (lib/postWizardStore).
    await adoptGuestWizard(userId);
    await moveGuestDrafts(userId);
    await moveGuestBigDays(userId);
    await allowGuestSaves(userId);
    return;
  }
  if (wasGuest) await forgetPlacesOnDevice();
  await clearDrafts(GUEST_DRAFTS_OWNER);
  await clearBigDays(GUEST_DRAFTS_OWNER);
  await dropGuestSaves(userId);
  await dropGuestWizard();
}

/** Anything a guest left on this device goes, and no hand-off is pending. Safe after every sign-out, however it came. */
async function forgetGuestThingsOnDevice(): Promise<void> {
  await clearDrafts(GUEST_DRAFTS_OWNER);
  await clearBigDays(GUEST_DRAFTS_OWNER);
  await dropGuestSaves();
  // The recent places and the saved area too (B147): the next person here must not see where the last one lives.
  await forgetPlacesOnDevice();
  clearGuestHandoff();
}

/** The person chose to sign out: their drafts go too, and anything a guest left. */
async function forgetDraftsOnDevice(userId: string | null): Promise<void> {
  if (userId) {
    await clearDrafts(userId);
    await clearTemplates(userId);
    await clearBigDays(userId);
  }
  await forgetGuestThingsOnDevice();
}

/**
 * Everything one account kept on this device: the half-made post, drafts, templates, big days, what a guest left,
 * the reminders waiting to show, and the push registration memo. Each step on its own (account sweep, 2 Dec): one
 * failing (storage full) must never stop the rest, nor the sign-out that follows. Used by sign-out and by account
 * deletion. Returns the push token that was registered, so sign-out can tell the server to stop sending to it.
 */
export async function forgetAccountOnDevice(userId: string | null): Promise<string | null> {
  const step = async (what: string, run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (e) {
      reportError(e, `forget-${what}`);
    }
  };
  await step('wizard', () => clearWizard());
  await step('drafts', () => forgetDraftsOnDevice(userId));
  await step('reminders', () => within(cancelScheduledReminders(), 3000));
  try {
    return forgetPushRegistration();
  } catch (e) {
    reportError(e, 'forget-push');
    return null;
  }
}

/** Settles within `ms`: a hung network must not keep the Sign out button spinning. */
function within<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  return Promise.race([p, new Promise<undefined>((done) => setTimeout(() => done(undefined), ms))]);
}

WebBrowser.maybeCompleteAuthSession();

/**
 * exchangeCodeForSession, with a couple of retries kept as a defensive
 * margin against a `flow_state_not_found` 404.
 *
 * The actual bug that produced this error on every attempt was passing the
 * whole page URL as the auth code instead of just the `?code=` value --
 * exchangeCodeForSession posts its argument to GoTrue as `auth_code`
 * verbatim, it does not parse a URL, so the lookup was for a flow_state row
 * that could never exist. Fixed at both call sites. This retry stays as
 * cheap insurance against a genuine transient miss, not the primary fix.
 */
async function exchangeCodeForSessionWithRetry(code: string, attempts = 3, delayMs = 600) {
  let last: Awaited<ReturnType<typeof supabase.auth.exchangeCodeForSession>>;
  for (let i = 0; i < attempts; i++) {
    last = await supabase.auth.exchangeCodeForSession(code);
    if (!last.error || last.error.code !== 'flow_state_not_found') return last;
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  return last!;
}

/**
 * Codes already sent for redemption. A Google code is single-use, and on
 * native it can reach the app twice -- through the auth session's result and
 * through the deep link that reopens the app -- so whichever path sees it
 * first claims it, synchronously, before anything is awaited.
 */
const claimedCodes = new Set<string>();

/** The one-time code from a Google return link, if this is one. */
function authCodeFrom(url: string | null | undefined): string | null {
  if (!url || !url.includes('auth-callback')) return null;
  try {
    return new URL(url).searchParams.get('code');
  } catch {
    return null;
  }
}

/** Why a claimed code could not be redeemed, so the path that waited on another one can say so. */
const failedCodes = new Map<string, Error>();

/** The `error_description` / `error` Google's return link carries instead of a code, if any. */
function returnErrorFrom(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const hash = new URLSearchParams(u.hash.replace(/^#/, ''));
    return (
      u.searchParams.get('error_description') ?? u.searchParams.get('error') ??
      hash.get('error_description') ?? hash.get('error')
    );
  } catch {
    return null;
  }
}

/**
 * What to tell the person when Google comes back with an error instead of a
 * code. null means they simply backed out, which needs no message.
 */
function googleReturnProblem(raw: string): string | null {
  if (/banned/i.test(raw)) return ACCOUNT_CLOSED;
  if (/access_denied|cancel/i.test(raw)) return null;
  return 'Google sign-in did not finish. Please try again.';
}

/**
 * Redeem a Google return link once. Resolves with the signed-in user's
 * creation time, or null when another path already claimed this code.
 */
async function redeemAuthUrl(url: string): Promise<{ createdAt: string | undefined } | null> {
  const code = authCodeFrom(url);
  if (!code) {
    const raw = returnErrorFrom(url);
    if (raw) {
      const problem = googleReturnProblem(raw);
      throw new Error(problem ?? 'Sign-in was cancelled');
    }
    throw new Error('Google did not return a code');
  }
  if (claimedCodes.has(code)) return null;
  claimedCodes.add(code);
  const { data, error } = await exchangeCodeForSessionWithRetry(code);
  if (error) {
    const failure = apiError(error);
    failedCodes.set(code, failure);
    throw failure;
  }
  return { createdAt: data.user?.created_at };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [startupFailed, setStartupFailed] = useState(false);
  const [postAuthRoute, setPostAuthRoute] = useState<SignInRoute | null>(null);
  const [guestChosen, setGuestChosen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const clearNotice = useCallback(() => setNotice(null), []);

  useEffect(() => {
    let alive = true;
    // A guest hand-off mark kept on the device counts only for the return from Google (the URL carries a code); any
    // other start clears it (B31). Not awaited: the code is stripped from the URL synchronously below, and a mark is
    // only read when a session appears, after this has been queued.
    // Google's answer on our own address (lib/googleRedirect.ts), read from memory: index.ts took it off the URL.
    const google = Platform.OS === 'web' ? takeGoogleReturn() : null;
    void clearStaleGuestHandoff(
      Boolean(google && 'idToken' in google) ||
        (Platform.OS === 'web' && typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('code')),
    );
    // What follows a finished web sign-in with Google, whichever way Google came back.
    const arrivedFromGoogle = async () => {
      const { data } = await supabase.auth.getUser();
      let intent: string | null = null;
      try {
        intent = window.sessionStorage.getItem(GOOGLE_INTENT_KEY);
        window.sessionStorage.removeItem(GOOGLE_INTENT_KEY);
      } catch {
        /* storage blocked: no notice, still signed in */
      }
      if (intent === 'signup' && existedBefore(data.user?.created_at)) setNotice(EXISTING_GOOGLE);
      if (intent === 'link') setNotice(GOOGLE_LINKED);
      setPostAuthRoute(await postSignInRoute(data.user?.id ?? ''));
    };
    void (async () => {
      if (google && 'error' in google) {
        const problem = googleReturnProblem(google.error);
        if (problem) log.warn('Google sign-in failed', { step: 'redirect' });
        if (problem) setNotice(problem);
      } else if (google) {
        const { error } = await supabase.auth.signInWithIdToken({ provider: 'google', token: google.idToken, nonce: google.nonce });
        if (error) {
          log.warn('Google sign-in failed', { step: 'id-token' });
          setNotice(apiError(error).message);
        } else if (alive) {
          await arrivedFromGoogle();
        }
      }
      // Google lands back here on the web with a one-time `?code=` in the
      // URL -- detectSessionInUrl is off (see createBrowserClient, which
      // otherwise has no URL to detect on native), so it has to be picked up
      // by hand. Scrubbed from the URL immediately after, or a page refresh
      // or a "back" tap would try to redeem the same code twice and fail.
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const code = params.get('code');
        const oauthError = params.get('error_description') ?? params.get('error');
        if (oauthError || code) {
          // Strip the code from the URL before awaiting anything below. A
          // GoTrue authorization code is single-use -- a second effect firing
          // (React 18/19 double-invoke Google's redirect back into in dev
          // mode, a duplicate provider left behind by Fast Refresh) must find
          // nothing left to resend, or its retry 404s with
          // flow_state_not_found and races the real exchange. This runs
          // synchronously, before the first `await` below, so it always wins
          // that race.
          window.history.replaceState({}, '', window.location.pathname);
        }
        if (oauthError) {
          // GoTrue redirects errors back as query params rather than raising
          // in the client -- there is nothing here to catch, so this is the
          // only place that ever sees a rejected redirect_to, a cancelled
          // consent, or a provider-side failure.
          // Said out loud (a closed account, a failure), except when the person just backed out.
          const problem = googleReturnProblem(oauthError);
          if (problem) log.warn('Google sign-in failed', { step: 'oauth' });
          if (problem) setNotice(problem);
        } else if (code) {
          // exchangeCodeForSession posts this argument as-is as `auth_code`
          // -- it does not parse a URL, so this must be the bare code, not
          // the page's href. Passing the full URL here (an earlier bug) sent
          // GoTrue a lookup for a flow_state whose auth_code was literally
          // the whole "http://localhost:.../?code=..." string, which could
          // never match any row -- every attempt failed with
          // flow_state_not_found for this reason alone, not a timing issue.
          const { error } = await exchangeCodeForSessionWithRetry(code);
          if (error) {
            log.warn('Google sign-in failed', { step: 'exchange' });
            setNotice(apiError(error).message);
          } else if (alive) {
            await arrivedFromGoogle();
          }
        }
      }
      // Native cold start from Google's return link (Expo Go can reload the
      // app on the way back): sign in before the first screen is chosen, so
      // it opens signed in rather than on the splash.
      if (Platform.OS !== 'web') {
        const initial = await Linking.getInitialURL().catch(() => null);
        if (authCodeFrom(initial)) {
          try {
            const redeemed = await redeemAuthUrl(initial!);
            if (redeemed && alive) {
              const { data } = await supabase.auth.getUser();
              setPostAuthRoute(await postSignInRoute(data.user?.id ?? ''));
            }
          } catch (e) {
            log.error('Google return link failed', { step: 'cold-start' });
            if (e instanceof Error) setNotice(e.message);
          }
        }
      }
      // Read together (the Google return link above has to come first: it can create the session).
      const [{ data }, savedGuest] = await Promise.all([supabase.auth.getSession(), loadGuestChoice()]);
      // Decision 19: a device that chose "Continue as guest" opens straight on Home next time.
      const chosen = data.session ? false : savedGuest;
      if (!alive) return;
      setGuestChosen(chosen);
      setSession(data.session);
      setMonitoringUser(data.session?.user.id ?? null);
      setReady(true);
    })().catch(() => {
      if (!alive) return;
      log.error('Could not restore the sign-in session');
      setStartupFailed(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (s) {
        // An account now: guest mode is over (settleGuestThings also forgets it on the device).
        setGuestChosen(false);
        // Read now, while the pop-up's sign-in page may still be showing; settled one sign-in at a time.
        const live = guestHandoffLive();
        const userId = s.user.id;
        signedInAs = userId;
        guestSettling = guestSettling.then(() => settleGuestThings(userId, live)).catch(() => {});
      } else if (event === 'SIGNED_OUT') {
        // However the session ended (sign-out, sign-out everywhere, a refresh race between tabs, a closed account):
        // what a guest left goes. The person's own drafts go only when they chose to sign out (signOut below clears
        // them first); a forced sign-out must not delete text they wrote and will find again after signing in.
        signedInAs = null;
        guestSettling = guestSettling.then(() => forgetGuestThingsOnDevice()).catch(() => {});
        // A reminder names the person it is about (R14): not for whoever uses this phone next.
        void cancelScheduledReminders().catch(() => {});
      }
      // Sentry sees the account id only, so a report can be matched to a person without naming them.
      setMonitoringUser(s?.user.id ?? null);
    });

    // Native: Google's return link can reopen the app on its own -- Android
    // closes the sign-in tab as the app comes forward, and Expo Go may even
    // reload the app -- so the link is also caught here, not only as the
    // auth session's result. redeemAuthUrl makes sure a code is spent once.
    const onLink = (url: string | null) => {
      if (!authCodeFrom(url)) return;
      redeemAuthUrl(url!).catch(() => log.error('Google return link failed', { step: 'resume' }));
    };
    const linkSub = Platform.OS === 'web' ? null : Linking.addEventListener('url', ({ url }) => onLink(url));

    return () => {
      alive = false;
      sub.subscription.unsubscribe();
      linkSub?.remove();
    };
  }, []);

  const requestCode = useCallback(async (phone: string, mode?: 'signin' | 'signup') => {
    const out = await callFn({ action: 'send', phone, mode });
    return { devCode: typeof out.devCode === 'string' ? out.devCode : undefined };
  }, []);

  // The one place a minted link becomes a session, shared by the code and WhatsApp doors.
  const exchangeLink = useCallback(async (out: Record<string, unknown>, method: 'phone' | 'whatsapp') => {
    const tokenHash = String(out.token_hash ?? '');
    if (!tokenHash) throw new Error('Could not start a session');
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'email' });
    // An admin can suspend an account; Supabase then answers "User is banned".
    if (error) {
      log.warn('session exchange failed after a valid sign-in', { method, banned: /banned/i.test(error.message), code: error.code ?? null });
      throw apiError(error);
    }
    log.info('signed in with ' + method, { isNew: out.isNew === true });
    count(out.isNew === true ? 'auth.signed_up' : 'auth.signed_in', { method });
    return { isNew: out.isNew === true };
  }, []);

  const startWhatsApp = useCallback<AuthCtx['startWhatsApp']>(async () => {
    const out = await callFn({ action: 'wa_start' });
    const ref = String(out.ref ?? '');
    const secret = String(out.secret ?? '');
    const waLink = String(out.waLink ?? '');
    if (!ref || !secret || !waLink) throw new Error('Could not start WhatsApp sign-in');
    return { ref, secret, text: String(out.text ?? ''), waLink, expiresAt: String(out.expiresAt ?? '') };
  }, []);

  const whatsAppStatus = useCallback<AuthCtx['whatsAppStatus']>(
    async (ref, secret) => {
      const out = await callFn({ action: 'wa_status', ref, secret });
      if (out.token_hash && out.email) return { status: 'signedIn', ...(await exchangeLink(out, 'whatsapp')) };
      if (out.status === 'expired') return { status: 'expired' };
      if (out.needsAccount === true) return { status: 'needsAccount', phoneLast4: typeof out.phoneLast4 === 'string' ? out.phoneLast4 : null };
      return { status: 'waiting' };
    },
    [exchangeLink],
  );

  const finishWhatsApp = useCallback<AuthCtx['finishWhatsApp']>(
    async (ref, secret) => {
      const out = await callFn({ action: 'wa_finish', ref, secret });
      return exchangeLink(out, 'whatsapp');
    },
    [exchangeLink],
  );

  const verifyCode = useCallback<AuthCtx['verifyCode']>(async (phone, code, mode = 'signup') => {
    // The mode matters server-side: only 'signup' is allowed to create an
    // account, so verifying in 'signin' mode against an unknown number fails
    // with "No account found" instead of silently registering it.
    const out = await callFn({ action: 'verify', phone, code, mode });
    const tokenHash = String(out.token_hash ?? '');
    if (!tokenHash) throw new Error('Could not start a session');
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'email' });
    // An admin can suspend an account; Supabase then answers "User is banned".
    if (error) {
      log.warn('session exchange failed after a valid code', { banned: /banned/i.test(error.message), code: error.code ?? null });
      throw apiError(error);
    }
    log.info('signed in with phone code', { isNew: out.isNew === true });
    count(out.isNew === true ? 'auth.signed_up' : 'auth.signed_in', { method: 'phone' });
    return { isNew: out.isNew === true };
  }, []);

  const signInWithGoogle = useCallback(async (intent: 'signin' | 'signup' = 'signin') => {
    const isWeb = Platform.OS === 'web' && typeof window !== 'undefined';
    const redirectTo = isWeb ? window.location.origin : Linking.createURL('auth-callback');

    if (isWeb) {
      // The page reloads on the way back, so the door used is carried over.
      try {
        window.sessionStorage.setItem(GOOGLE_INTENT_KEY, intent);
      } catch {
        /* storage blocked: no notice later, sign-in still works */
      }
      // A same-tab redirect to Google and back, same as any "Continue with
      // Google" button -- this app reloads from scratch when it lands.
      // The guest hand-off mark goes to the device only now, as the redirect starts (B31).
      await saveGuestHandoffMark();
      // Through our own address when set up, so Google's screen names this site; else Supabase's redirect.
      if (await startGoogleRedirect()) return;
      const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } });
      if (error) {
        await dropGuestHandoffMark();
        throw apiError(error);
      }
      return;
    }

    // Native has no browser chrome to redirect within, so the OAuth page
    // opens in a system browser tab that hands control back via `redirectTo`
    // once Google is done -- the app itself never navigates away.
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo, skipBrowserRedirect: true },
    });
    if (error) throw apiError(error);
    if (!data?.url) throw new Error('Could not start Google sign-in');

    // On Android the tab often reports "dismiss" even when Google finished:
    // the return link reopens the app and closes the tab on the way. So the
    // link is also listened for directly while the tab is open.
    let linked: string | null = null;
    const linkSub = Linking.addEventListener('url', ({ url }) => {
      if (authCodeFrom(url)) linked = url;
    });
    let returnedUrl: string | null = null;
    try {
      const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
      if (result.type === 'success' && 'url' in result) returnedUrl = result.url;
      // The link can land a moment after the tab reports back. A plain "cancel" (the person closed the
      // tab) gets a short grace, so the Google button is usable again within about a second (P1-22);
      // "dismiss" is what Android reports when the return link closed the tab, so it keeps the longer wait.
      const waits = result.type === 'cancel' ? 5 : 15;
      for (let i = 0; !returnedUrl && !linked && i < waits; i++) await new Promise((r) => setTimeout(r, 200));
      returnedUrl = returnedUrl ?? linked;
    } finally {
      linkSub.remove();
    }

    if (!returnedUrl) {
      // The provider-level listener may already have redeemed it.
      const { data: now } = await supabase.auth.getSession();
      if (now.session) return;
      throw new Error('Sign-in was cancelled');
    }
    const redeemed = await redeemAuthUrl(returnedUrl);
    if (!redeemed) {
      // Claimed by the provider-level listener; wait for it to finish.
      for (let i = 0; i < 25; i++) {
        const { data: now } = await supabase.auth.getSession();
        if (now.session) return;
        // The other path failed (a closed account, say): say why instead of waiting it out.
        const failed = failedCodes.get(authCodeFrom(returnedUrl) ?? '');
        if (failed) throw failed;
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new Error('Could not finish Google sign-in. Please try again.');
    }
    if (intent === 'signup' && existedBefore(redeemed.createdAt)) setNotice(EXISTING_GOOGLE);
  }, []);

  const linkGoogle = useCallback(async () => {
    // The server accepts a new sign-in way only within 15 minutes of signing in (migration 413). Said here first, so
    // nobody goes through Google to be refused at the end; if it cannot be read, the server still decides.
    const { data: level } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    const signedInAt = Math.max(
      0,
      ...(level?.currentAuthenticationMethods ?? []).flatMap((m) =>
        typeof m === 'string' || /^(totp|mfa.*|token_refresh|anonymous)$/.test(m.method) ? [] : [m.timestamp]),
    );
    if (signedInAt > 0 && Date.now() / 1000 - signedInAt > 15 * 60) {
      throw new Error('To link Google, sign out, sign in again, then link it within 15 minutes.');
    }
    const isWeb = Platform.OS === 'web' && typeof window !== 'undefined';
    const redirectTo = isWeb ? window.location.origin : Linking.createURL('auth-callback');
    // Linking is a Supabase Auth setting ("Allow manual linking"); when it is
    // off the server refuses, and the person gets a plain message.
    const refused = (message: string) =>
      /manual linking|already/i.test(message)
        ? new Error(
            /already/i.test(message)
              ? 'That Google account is already used by another TaskDrop account.'
              : 'Linking Google is not switched on yet. Please try again later.',
          )
        : null;

    if (isWeb) {
      try {
        window.sessionStorage.setItem(GOOGLE_INTENT_KEY, 'link');
      } catch {
        /* storage blocked: no notice later, linking still works */
      }
      const { error } = await supabase.auth.linkIdentity({ provider: 'google', options: { redirectTo } });
      if (error) throw refused(error.message) ?? apiError(error);
      return;
    }

    const { data, error } = await supabase.auth.linkIdentity({
      provider: 'google',
      options: { redirectTo, skipBrowserRedirect: true },
    });
    if (error) throw refused(error.message) ?? apiError(error);
    if (!data?.url) throw new Error('Could not start Google linking');

    // Same return-link handling as signInWithGoogle: the tab may report
    // "dismiss" even when Google finished, so the deep link is also watched.
    let linked: string | null = null;
    const linkSub = Linking.addEventListener('url', ({ url }) => {
      if (authCodeFrom(url)) linked = url;
    });
    let returnedUrl: string | null = null;
    try {
      const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
      if (result.type === 'success' && 'url' in result) returnedUrl = result.url;
      for (let i = 0; !returnedUrl && !linked && i < 15; i++) await new Promise((r) => setTimeout(r, 200));
      returnedUrl = returnedUrl ?? linked;
    } finally {
      linkSub.remove();
    }
    if (!returnedUrl) throw new Error('Linking was cancelled');
    await redeemAuthUrl(returnedUrl);
    setNotice(GOOGLE_LINKED);
  }, []);

  const signInWithApple = useCallback(async () => {
    if (Platform.OS !== 'ios') throw new Error('Sign in with Apple is only available on iPhone and iPad');
    // Loaded here so Android and web bundles never touch the native module.
    const AppleAuthentication = await import('expo-apple-authentication');
    const Crypto = await import('expo-crypto');
    // Apple gets the hash of a random nonce, Supabase gets the raw one, so a
    // stolen token cannot be replayed against another sign-in.
    const rawNonce = Crypto.randomUUID();
    const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
    let credential;
    try {
      credential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
        nonce: hashedNonce,
      });
    } catch (e) {
      if ((e as { code?: string })?.code === 'ERR_REQUEST_CANCELED') throw new Error('Sign-in was cancelled');
      throw e;
    }
    if (!credential.identityToken) throw new Error('Apple did not return a sign-in token. Please try again.');
    const { error } = await supabase.auth.signInWithIdToken({
      provider: 'apple',
      token: credential.identityToken,
      nonce: rawNonce,
    });
    if (error) throw apiError(error);
  }, []);

  const signOut = useCallback(async (opts?: SignOutOptions) => {
    // Emptied now, and again when the sign-out is heard (lib/gateway.ts): nothing is kept for the next person.
    forgetEverything();
    // A half-made post stays with its account: the next person on this device never sees it. Nor this person's
    // drafts, nor anything a guest left on the device (B31). A failing step never stops the sign-out below.
    const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    const remembered = await forgetAccountOnDevice(data.session?.user.id ?? signedInAs);
    // This phone stops getting the signed-out person's alerts. Needs the session, so before signOut; never blocks it.
    try {
      const me = data.session?.user.id;
      // Nothing registered in this run (signed out before setupPush finished): the row an earlier run made still
      // points at this account, so read this phone's token, only if alerts are already allowed (never asks).
      const token = remembered ?? (me ? ((await within(currentPushTokenWithoutAsking(), 3000)) ?? null) : null);
      if (token && me) {
        await within(callApi('forgetPushToken', { token }), 5000);
      }
    } catch (e) {
      reportError(e, 'signout-push-token');
    }
    // Always say which sessions end: supabase-js ends every device's session when no scope is given.
    await supabase.auth.signOut({ scope: signOutScope(opts) });
  }, []);

  const continueAsGuest = useCallback(() => {
    setGuestChosen(true);
    void saveGuestChoice(true);
  }, []);
  const guest = !session && guestChosen;

  const value = useMemo<AuthCtx>(
    () => ({
      session,
      userId: session?.user?.id ?? null,
      ready,
      startupFailed,
      postAuthRoute,
      requestCode,
      verifyCode,
      startWhatsApp,
      whatsAppStatus,
      finishWhatsApp,
      signInWithGoogle,
      signInWithApple,
      linkGoogle,
      signOut,
      guest,
      continueAsGuest,
      notice,
      clearNotice,
    }),
    [session, ready, startupFailed, postAuthRoute, requestCode, verifyCode, startWhatsApp, whatsAppStatus, finishWhatsApp, signInWithGoogle, signInWithApple, linkGoogle, signOut, guest, continueAsGuest, notice, clearNotice],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth must be used inside AuthProvider');
  return c;
}
