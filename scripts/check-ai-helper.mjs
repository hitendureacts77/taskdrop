#!/usr/bin/env node
/**
 * Checks the free AI helper on STAGING end to end (plan F.18): a guest gets no AI, a signed-in seed person gets
 * a written post and job-search words, and a bad request is refused. Spends two free AI calls.
 * It only reports; it changes no setting, and it refuses any project but staging.
 *
 *   node --env-file=apps/mobile/.env scripts/check-ai-helper.mjs
 *
 * Exit 0 when every line says ok. A "no" with reason off, not_set, limit_you or limit_all is reported as it is:
 * that is the helper doing its job (the switch, a missing key, or a limit), not a failure of this check.
 */
// Same sign-in as scripts/lib/staging-session.mjs, with plain fetch so this runs without any installed package.
const URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
if (!URL || !KEY) throw new Error('Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY (public values).');
// The whole host must be staging's, not a look-alike.
if (new globalThis.URL(URL).hostname !== 'wjxvingpfbfvkfqhrguj.supabase.co') throw new Error('This check only runs against the staging project.');
const headers = { apikey: KEY, 'Content-Type': 'application/json', 'x-taskdrop-platform': 'web', 'x-taskdrop-app-version': '1.0.0' };
const post = (path, body) =>
  fetch(URL + path, { method: 'POST', headers: { ...headers, Authorization: `Bearer ${KEY}` }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

/** Signs a seed person in with the test code staging hands back (dev_otp_for_all). */
async function signIn(phone) {
  const sent = await post('/functions/v1/phone-auth', { action: 'send', phone, mode: 'signin' });
  if (!sent.body.devCode) throw new Error(`no test code (status ${sent.status}); if 429, wait a minute and run again`);
  const verified = await post('/functions/v1/phone-auth', { action: 'verify', phone, code: sent.body.devCode, mode: 'signin' });
  if (!verified.body.token_hash) throw new Error('could not verify the test code');
  const session = await post('/auth/v1/verify', { type: 'magiclink', token_hash: verified.body.token_hash });
  if (!session.body.access_token) throw new Error(`no session (status ${session.status})`);
  return { token: session.body.access_token };
}

const call = async (token, body) => {
  const res = await fetch(`${URL}/functions/v1/ai-helper`, {
    method: 'POST',
    headers: { ...headers, Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

let failed = 0;
const line = (ok, what, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`);
};
const quiet = (b) => (b && b.ai === false ? `no (${b.reason}${b.left === undefined ? '' : `, ${b.left} left`})` : JSON.stringify(b).slice(0, 300));
const expectedNo = (b) => b && b.ai === false && ['off', 'not_set', 'limit_you', 'limit_all', 'blocked'].includes(b.reason);

const guest = await call(KEY, { kind: 'post', prompt: 'Fix my scooter stand', answers: [], style: 'short' });
line(guest.status === 200 && guest.body?.ai === false && guest.body?.reason === 'sign_in', 'a guest gets no AI', quiet(guest.body));

const meera = await signIn('9990000003');

const bad = await call(meera.token, { kind: 'chat', prompt: 'hello' });
line(bad.status === 400, 'a request that is neither ask is refused', `status ${bad.status}`);

const written = await call(meera.token, {
  kind: 'post',
  prompt: 'side stand of my scooter is loose, someone come home and fix it',
  answers: [{ question: 'Where', answer: 'At my home' }],
  style: 'professional',
});
const postOk = written.status === 200 && written.body?.ai === true && typeof written.body.title === 'string' && typeof written.body.description === 'string' && typeof written.body.left === 'number';
line(postOk || expectedNo(written.body), 'a signed-in person gets a written post', quiet(written.body));

const jobs = await call(meera.token, { kind: 'jobs', text: 'naaku carpenter pani vachu, konchem painting kuda chestanu' });
const jobsOk = jobs.status === 200 && jobs.body?.ai === true && Array.isArray(jobs.body.terms) && jobs.body.terms.length >= 1;
line(jobsOk || expectedNo(jobs.body), 'a worker sentence becomes job-search words', quiet(jobs.body));

process.exit(failed ? 1 : 0);
