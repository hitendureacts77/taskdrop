/**
 * Web only: "Continue with Google" through our own address (plan 2.22 (e)).
 *
 * Supabase's redirect sends Google back to <project>.supabase.co, so that is the name Google's screen shows. Here
 * Google comes back to this site instead, with an ID token in the URL fragment, which Supabase checks
 * (signInWithIdToken). Off until EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID is set and `<site>/` is a return address of that
 * Google client; until then the app keeps using the Supabase redirect.
 *
 * What stops a made-up return link: `state` must match the one this tab saved, used once, and the token must carry
 * the hash of the nonce only this tab holds. The token is never logged, and leaves the address bar before
 * monitoring starts (index.ts).
 */
const PENDING_KEY = 'td:google-oidc';
const MAX_AGE_MS = 10 * 60 * 1000;

export type GoogleReturn = { idToken: string; nonce: string } | { error: string };

type Pending = { state: string; nonce: string; at: number };

let captured: GoogleReturn | null = null;

function parsePending(raw: string | null): Pending | null {
  try {
    const p = JSON.parse(raw ?? '') as Partial<Pending> | null;
    return p && typeof p.state === 'string' && typeof p.nonce === 'string' && typeof p.at === 'number' ? (p as Pending) : null;
  } catch {
    return null;
  }
}

/** Whether this fragment is a return from our Google request (a Supabase error fragment has no `state`). */
function isGoogleReturn(params: URLSearchParams): boolean {
  return params.has('id_token') || (params.has('state') && params.has('error'));
}

/** The answer in the fragment, or null when the fragment is not Google's. One this tab did not ask for is an error. */
export function readGoogleReturn(hash: string, pendingRaw: string | null, now: number): GoogleReturn | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  if (!isGoogleReturn(params)) return null;
  const pending = parsePending(pendingRaw);
  if (!pending || params.get('state') !== pending.state) return { error: 'state' };
  const error = params.get('error');
  if (error) return { error };
  const idToken = params.get('id_token');
  if (!idToken || now - pending.at > MAX_AGE_MS) return { error: 'expired' };
  return { idToken, nonce: pending.nonce };
}

/** Called first thing on the web: keeps the answer in memory and takes the token out of the address bar. */
export function captureGoogleReturn(): void {
  if (typeof window === 'undefined' || !window.location?.hash) return;
  const { hash, pathname, search } = window.location;
  if (!isGoogleReturn(new URLSearchParams(hash.slice(1)))) return;
  window.history.replaceState(window.history.state, '', pathname + search);
  try {
    const pendingRaw = window.sessionStorage.getItem(PENDING_KEY);
    window.sessionStorage.removeItem(PENDING_KEY);
    captured = readGoogleReturn(hash, pendingRaw, Date.now());
  } catch {
    captured = null; // storage blocked: nothing to match the answer against
  }
}

/** The captured answer, once. */
export function takeGoogleReturn(): GoogleReturn | null {
  const out = captured;
  captured = null;
  return out;
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = () => hex(crypto.getRandomValues(new Uint8Array(32)));

/**
 * Leaves for Google's account chooser. False when this way is not set up or cannot work here; the caller then uses
 * the Supabase redirect.
 */
export async function startGoogleRedirect(clientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID): Promise<boolean> {
  if (!clientId || typeof window === 'undefined') return false;
  let url: string;
  try {
    const state = randomHex();
    const nonce = randomHex();
    // Google gets the hash, Supabase gets the raw value and compares.
    const hashed = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce))));
    window.sessionStorage.setItem(PENDING_KEY, JSON.stringify({ state, nonce, at: Date.now() } satisfies Pending));
    url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: clientId,
      redirect_uri: `${window.location.origin}/`,
      response_type: 'id_token',
      scope: 'openid email profile',
      nonce: hashed,
      state,
      prompt: 'select_account',
    })}`;
  } catch {
    return false;
  }
  window.location.assign(url);
  return true;
}
