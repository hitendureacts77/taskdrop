// Signs a seed person in on the STAGING project the way the app does, for the security scripts
// (scripts/security-storage.mjs, scripts/security-round2.mjs). Never used against anything else.
//
// On staging the sign-in code comes back in the reply (`dev_otp_for_all`); this is refused for any other project.
import { createClient } from '@supabase/supabase-js';
import { takeStagingSlot } from './staging-slot.mjs';

export const URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
export const KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
if (!URL || !KEY) throw new Error('Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY (public values).');
// The whole host must be staging's: a substring test would let `https://wjxvingpfbfvkfqhrguj.evil.example` through.
if (new globalThis.URL(URL).hostname !== 'wjxvingpfbfvkfqhrguj.supabase.co') throw new Error('These tests only run against the staging project.');
// One-shot local scripts hold the slot until process exit. CI queues separately.
await takeStagingSlot();

export const headers = { apikey: KEY, 'Content-Type': 'application/json', 'x-taskdrop-platform': 'web', 'x-taskdrop-app-version': '1.0.0' };

export const phoneAuth = (body, extra = {}) =>
  fetch(`${URL}/functions/v1/phone-auth`, {
    method: 'POST',
    headers: { ...headers, Authorization: `Bearer ${KEY}`, ...extra },
    body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

/**
 * phoneAuth that never throws and gives up on one call after 60 s: a staging backend under load (2 Dec 23:00 to 3 Dec 04:10
 * UTC 2026, statement timeouts on the test database) left phone-auth hanging until the 150 s idle limit, or answering 500/503.
 */
async function phoneAuthOnce(body) {
  try {
    const r = await fetch(`${URL}/functions/v1/phone-auth`, {
      method: 'POST',
      headers: { ...headers, Authorization: `Bearer ${KEY}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  } catch (e) {
    return { status: 0, body: { error: e instanceof Error ? e.name : 'fetch failed' } };
  }
}

/**
 * Waits out the one-code-a-minute cooldown when the number was used a moment ago, and retries a slow or failing
 * backend (a 5xx, a timeout or no answer) a few times before giving up.
 */
export async function signIn(phone) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const sent = await phoneAuthOnce({ action: 'send', phone, mode: 'signin' });
    // The answer that decides what happens next: the verify when a code came back, else the send.
    const answer = sent.body.devCode ? await phoneAuthOnce({ action: 'verify', phone, code: sent.body.devCode, mode: 'signin' }) : sent;
    if (answer.body.token_hash) {
      const client = createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data, error } = await client.auth.verifyOtp({ token_hash: answer.body.token_hash, type: 'magiclink' });
      if (error || !data.session) throw new Error(`session for ${phone}: ${error?.message}`);
      return { client, userId: data.session.user.id, token: data.session.access_token };
    }
    const transient = answer.status === 0 || answer.status >= 500;
    if (sent.body.devCode && !transient) throw new Error(`could not verify ${phone}`);
    if (answer.status !== 429 && !transient) throw new Error(`no test code for ${phone}: ${JSON.stringify(answer.body).slice(0, 120)}`);
    if (transient) console.log(`note: phone-auth answered ${answer.status} (${String(answer.body.error ?? answer.body.code ?? '').slice(0, 60)}); trying again`);
    // A send that failed half way may still have started the 60 s cooldown, so a retry waits it out either way.
    await new Promise((r) => setTimeout(r, 61_000));
  }
  throw new Error(`could not sign in ${phone}`);
}

/** One call to the app's single door, as a signed-in person. Never throws. */
export async function api(token, op, args = {}) {
  try {
    const res = await fetch(`${URL}/functions/v1/api`, {
      method: 'POST',
      headers: { ...headers, Authorization: `Bearer ${token}` },
      body: JSON.stringify({ op, args }),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: res.status, json, text };
  } catch (e) {
    return { status: 0, json: null, text: String(e) };
  }
}
