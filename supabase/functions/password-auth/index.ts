import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2.116.0";
import { jsonObject } from "../_shared/body.ts";
import { background, captureSecurityEvent, captureServerError, guarded, logServer } from "../_shared/monitoring.ts";
import { signInRefusal } from "../_shared/signInSwitches.ts";
import { secretKey, signInKey } from "../_shared/forwardedFor.ts";
import { clientAddress, passwordAddressKey } from "../_shared/clientIp.ts";
import { MOVED, passwordCode } from "../_shared/passwordDoor.ts";
import { freshNonPasswordSignIn, passwordProblem, tokenAmr } from "../_shared/passwordRules.ts";

/**
 * Username + password sign-in.
 *
 * TaskDrop accounts are created by phone OTP (on a placeholder address, _shared/phoneAddress.ts)
 * or Google, so a person never learns the email their account sits on. Once
 * they set a password (Settings -> Security, supabase.auth.updateUser) they can
 * sign in with their public @username instead: this function resolves the
 * username to the account server-side, signs in exactly as the client would
 * (with the person's address forwarded, task 2.8b), and hands back the session
 * for supabase.auth.setSession().
 *
 * The account email is never returned, so a username cannot be turned into a
 * phone number. Tries are counted before the password is looked at, per username
 * and address together, per address, and (wider) per username, over 15 minutes
 * and over a day (take_password_attempt, migration 412); when that cannot be
 * reached the attempt is refused, never waved through. The owner is told when
 * wrong passwords pile up (settle_password_attempt).
 *
 * Supabase Auth has a public password door of its own, where these counts are not kept. So Auth never holds the
 * password a person types, only a code this function makes from it with the account's key (_shared/passwordDoor.ts,
 * migration 429). An account from before that moves to the code here, the next time its password is right.
 *
 * Public endpoint (verify_jwt = false): signing in cannot require a session.
 *
 * Setting or changing the password (hole H30, OWASP ASVS 2.1.1, 2.1.6, 2.1.8, 2.2.3) is
 * `{ action: "change", new_password, current_password? }` with the person's session in
 * Authorization. The new password must pass passwordRules.ts (12 characters and more). Once
 * the person has a password of their own, the current one is needed, unless they signed in
 * by text code or Google in the last 15 minutes: that is the forgotten-password path. A first
 * password always needs such a sign-in. Wrong
 * current passwords count towards the same lock as sign-in. After a change the person gets a
 * security notice. Supabase's own "require current password" setting is on as well, so the
 * app cannot skip this door by calling updateUser itself (accounts made by phone code hold a
 * random password nobody knows; this function changes it with the service key). Supabase then
 * ends every session, so the function signs the asking device back in and returns its new session.
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-taskdrop-platform, x-taskdrop-app-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });

// One sentence for every failure that is the caller's fault, so the response
// never reveals whether a username exists.
const WRONG = "That username and password do not match";

Deno.serve(guarded("password-auth", async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let body: Record<string, unknown>;
  try {
    const sent = await jsonObject(req);
    if (!sent) return json({ error: "Bad request" }, 400);
    body = sent;
  } catch {
    return json({ error: "Bad request" }, 400);
  }

  if (body.action === "change") return await changePassword(req, body);

  const username = String(body.username ?? "").trim().replace(/^@/, "").toLowerCase();
  const password = String(body.password ?? "");
  if (!/^[a-z0-9_]{3,20}$/.test(username) || password.length < 1) {
    return json({ error: WRONG }, 400);
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  // The admin panel's password sign-in switch (migration 092).
  const refused = await signInRefusal(admin, req.headers, "password");
  if (refused) return json({ error: refused, switchedOff: true }, 403);

  // The address goes to GoTrue (Sb-Forwarded-For, below) and, as a keyed hash only, to the lockout counter.
  const ip = callerIp(req);
  const ipKey = await callerIpKey(ip);

  // The try is counted before the password is looked at (migration 412). Fail closed: not counted, not tried.
  const gate = await takeAttempt(admin, username, ipKey);
  if (gate.error !== null) {
    background(logServer("error", "password-auth", "sign-in gate unavailable", { error: gate.error }));
    background(captureServerError(new Error(gate.error), { fn: "password-auth", step: "sign_in_gate" }));
    return json({ error: "Sign-in is busy. Try again in a minute." }, 503);
  }
  if (gate.wait > 0) {
    const waitMin = gate.wait;
    // Someone is guessing passwords; the username stays out of the log.
    background(logServer("warn", "password-auth", "locked out after too many attempts", { wait_minutes: waitMin }));
    const wait = waitMin >= 60 ? `${Math.round(waitMin / 60)} ${Math.round(waitMin / 60) === 1 ? "hour" : "hours"}` : `${waitMin} ${waitMin === 1 ? "minute" : "minutes"}`;
    return json({ error: `Too many attempts. Try again in ${wait}, or sign in with your phone number.` }, 429);
  }

  const record = (ok: boolean) => {
    if (!ok) background(captureSecurityEvent("refused_login", "password-auth"));
    return settleAttempt(admin, gate.id, ok ? "ok" : "wrong");
  };

  const { data: profile } = await admin
    .from("profiles")
    .select("id")
    .eq("username", username)
    .maybeSingle();
  if (!profile) {
    await record(false);
    return json({ error: WRONG }, 401);
  }

  const { data: found, error: lookupErr } = await admin.auth.admin.getUserById(profile.id);
  const email = found?.user?.email;
  if (lookupErr || !email) {
    await record(false);
    return json({ error: WRONG }, 401);
  }

  const door = await openDoor(admin, profile.id);
  if (!door) {
    await settleAttempt(admin, gate.id, "void");
    return json({ error: "Sign-in is busy. Try again in a minute." }, 503);
  }
  const { data: signedIn, error: signInErr } = await checkPassword(admin, ip, { id: profile.id, email }, door, password);
  if (signInErr?.status === 429) {
    // GoTrue's own limit, not a wrong password: say so, and do not count it as a failed try.
    background(logServer("warn", "password-auth", "auth rate limit reached", { forwarded: "sb-forwarded-for" in signerKey(ip).headers }));
    await settleAttempt(admin, gate.id, "void");
    return json({ error: "Too many tries. Please wait a minute and try again." }, 429);
  }
  if (signInErr || !signedIn.session) {
    // GoTrue answers this for a closed account before it looks at the password, so it says nothing about the
    // password. It counts as a try like any other.
    if (signInErr?.code === "user_banned") {
      await record(false);
      return json({ error: "This account is closed. Contact support." }, 403);
    }
    await record(false);
    return json({ error: WRONG }, 401);
  }

  await record(true);
  return json({
    access_token: signedIn.session.access_token,
    refresh_token: signedIn.session.refresh_token,
  });
}));

/**
 * The caller's address, read by _shared/clientIp.ts (cf-connecting-ip, then the first x-forwarded-for entry; never a
 * header the caller can set, audit F-08). Null when the platform reports none.
 */
function callerIp(req: Request): string | null {
  return clientAddress(req.headers) || null;
}

/**
 * What password_attempts stores for the address (migration 373): a hash of the address (IPv6 by /64) keyed with
 * the server key, so the table never holds the address itself.
 */
function callerIpKey(ip: string | null): Promise<string | null> {
  return passwordAddressKey("pw-ip", ip, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
}

type Gate = { error: string } | { error: null; wait: number; id: number | null };

/** May a password be tried for this name from this address? Counts the try as it answers (migration 412). */
async function takeAttempt(admin: SupabaseClient, username: string, ipKey: string | null): Promise<Gate> {
  const { data, error } = await admin.rpc("take_password_attempt", { p_username: username, p_ip: ipKey });
  const row = (Array.isArray(data) ? data[0] : data) as { wait_minutes?: unknown; attempt_id?: unknown } | null | undefined;
  if (error || typeof row?.wait_minutes !== "number") return { error: error?.message ?? "no answer" };
  return { error: null, wait: row.wait_minutes, id: typeof row.attempt_id === "number" ? row.attempt_id : null };
}

/** How a counted try went. If this cannot be written the try stays counted as a wrong one. */
async function settleAttempt(admin: SupabaseClient, id: number | null, result: "ok" | "wrong" | "void"): Promise<void> {
  if (id === null) return;
  const { error } = await admin.rpc("settle_password_attempt", { p_id: id, p_result: result });
  if (error) background(logServer("error", "password-auth", "could not record attempt", { error: error.message }));
}

/**
 * Signs in as the person's own app would, so GoTrue applies its own checks (banned users, unconfirmed
 * emails) exactly as for any sign-in. With the secret key and the person's address in Sb-Forwarded-For, GoTrue's
 * per-address limit counts this person, not this server (task 2.8b); without a secret key it is the anon key.
 * Gives back the sign-in part only, so nothing reads data through it.
 */
function signer(ip: string | null): SupabaseClient["auth"] {
  const { key, headers } = signerKey(ip);
  const client = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false }, global: { headers } });
  return client.auth;
}

function signerKey(ip: string | null) {
  return signInKey(ip, secretKey(Deno.env.get("SUPABASE_SECRET_KEYS")), Deno.env.get("SUPABASE_ANON_KEY")!);
}

type Door = { key: string; moved: boolean };

/** The account's key, and whether Auth already holds the code (migration 429). Null when it cannot be read: no try is made. */
async function openDoor(admin: SupabaseClient, userId: string): Promise<Door | null> {
  const { data, error } = await admin.rpc("password_door", { p_user: userId });
  const row = (Array.isArray(data) ? data[0] : data) as { user_key?: unknown; moved?: unknown } | null | undefined;
  if (!error && typeof row?.user_key === "string" && typeof row.moved === "boolean") return { key: row.user_key, moved: row.moved };
  const why = error?.message ?? "no answer";
  background(logServer("error", "password-auth", "password door unavailable", { error: why }));
  background(captureServerError(new Error(why), { fn: "password-auth", step: "password_door" }));
  return null;
}

/** Is this the account's password? Asks GoTrue; an account that still holds the typed one moves to the code when it is right. */
async function checkPassword(admin: SupabaseClient, ip: string | null, user: { id: string; email: string }, door: Door, password: string) {
  const code = await passwordCode(door.key, password);
  const answer = await signer(ip).signInWithPassword({ email: user.email, password: door.moved ? code : password });
  // Two sign-ins at once: the other one has just moved the account, so ask again with the code.
  if (!door.moved && answer.error?.code === "invalid_credentials") {
    const now = await openDoor(admin, user.id);
    if (now?.moved) return await checkPassword(admin, ip, user, now, password);
  }
  if (!door.moved && !answer.error && answer.data.session) {
    const { error } = await admin.rpc("move_password_behind_door", { p_user: user.id, p_code: code });
    // The person is signed in either way; the account moves at the next sign-in instead.
    if (error) background(captureServerError(new Error(error.message), { fn: "password-auth", step: "move_password" }));
  }
  return answer;
}

/** Set or change the signed-in person's password (H30). See the header comment for the rules. */
async function changePassword(req: Request, body: Record<string, unknown>): Promise<Response> {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!jwt) return json({ error: "Sign in first." }, 401);

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const refused = await signInRefusal(admin, req.headers, "password");
  if (refused) return json({ error: refused, switchedOff: true }, 403);

  const { data: got, error: userErr } = await admin.auth.getUser(jwt);
  const user = got?.user;
  if (userErr || !user?.email) return json({ error: "Sign in again, then try once more." }, 401);

  const { data: profile } = await admin
    .from("profiles")
    .select("username, deleted_at")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile || profile.deleted_at) return json({ error: "Sign in again, then try once more." }, 401);
  const username = String(profile.username ?? "");
  if (!username) return json({ error: "Pick a username first. It is what you sign in with." }, 400);

  const next = String(body.new_password ?? "");
  const current = String(body.current_password ?? "");
  const problem = passwordProblem(next, username);
  if (problem) return json({ error: problem }, 400);

  // Does the person already have a password of their own? Accounts made by text code hold a random one
  // nobody knows. password_set_at is written below; accounts that set a password before it existed are
  // found by a successful password sign-in.
  const meta = (user.app_metadata ?? {}) as Record<string, unknown>;
  let hasOwn = typeof meta.password_set_at === "string";
  if (!hasOwn) {
    const { data: ok } = await admin
      .from("password_attempts")
      .select("ok")
      .eq("username", username)
      .eq("ok", true)
      .limit(1);
    hasOwn = Boolean(ok?.length);
  }

  const door = await openDoor(admin, user.id);
  if (!door) return json({ error: "Busy. Try again in a minute." }, 503);

  const ip = callerIp(req);
  const ipKey = await callerIpKey(ip);
  // An account with an authenticator app types its current password even after a fresh sign-in: that sign-in was only
  // the first of its two steps.
  const twoStep = (user.factors ?? []).some((f) => f.status === "verified");
  const fresh = freshNonPasswordSignIn(tokenAmr(jwt), Math.floor(Date.now() / 1000)) && !(twoStep && hasOwn);
  if (!hasOwn && !fresh) {
    // Nothing to type that proves who this is, so it takes a sign-in from the last 15 minutes.
    return json({
      error: "To set a password, sign out, sign in again with your mobile number or Google, then set it within 15 minutes.",
      needSignIn: true,
    }, 403);
  }
  if (hasOwn && !fresh) {
    if (!current) {
      return json({ error: "Enter your current password.", needCurrent: true }, 400);
    }
    // The same lock as sign-in: someone with an open session cannot guess the old password for ever.
    const gate = await takeAttempt(admin, username, ipKey);
    if (gate.error !== null) {
      background(captureServerError(new Error(gate.error), { fn: "password-auth", step: "change_gate" }));
      return json({ error: "Busy. Try again in a minute." }, 503);
    }
    if (gate.wait > 0) {
      return json({
        error: "Too many wrong passwords. Sign in again with your mobile number, then set a new password within 15 minutes.",
        needCurrent: true,
      }, 429);
    }
    const { data: proof, error: proofErr } = await checkPassword(admin, ip, { id: user.id, email: user.email }, door, current);
    if (proofErr?.status === 429) {
      await settleAttempt(admin, gate.id, "void");
      return json({ error: "Too many tries. Please wait a minute and try again." }, 429);
    }
    if (proofErr || !proof.session) {
      background(captureSecurityEvent("refused_login", "password-auth"));
      await settleAttempt(admin, gate.id, "wrong");
      return json({ error: "That is not your current password.", needCurrent: true }, 401);
    }
    await settleAttempt(admin, gate.id, "void");
    // The check made a session of its own; end it so it is not left signed in somewhere.
    background(admin.auth.admin.signOut(proof.session.access_token, "local").then(() => {}, () => {}));
    if (current === next) return json({ error: "Choose a password different from the current one." }, 400);
  }

  const nextCode = await passwordCode(door.key, next);
  // The database lets Auth change a password only when told so first (migration 435).
  const { error: allowErr } = await admin.rpc("allow_password_change", { p_user: user.id });
  if (allowErr) {
    background(captureServerError(new Error(allowErr.message), { fn: "password-auth", step: "allow_password_change" }));
    return json({ error: "Busy. Try again in a minute." }, 503);
  }
  const { error: updErr } = await admin.auth.admin.updateUserById(user.id, {
    password: nextCode,
    app_metadata: { ...meta, ...MOVED, password_set_at: new Date().toISOString() },
  });
  if (updErr) {
    if (updErr.code === "weak_password") return json({ error: "Choose a stronger password." }, 400);
    background(captureServerError(new Error(updErr.message), { fn: "password-auth", step: "change_update" }));
    return json({ error: "Could not set the password. Try again." }, 500);
  }

  // ASVS 2.2.3: tell the person. The plain line suits a locked screen (decision 26).
  const { error: noteErr } = await admin.from("notifications").insert({
    user_id: user.id,
    kind: "security",
    title: hasOwn ? "Your password was changed" : "A password was set on your account",
    body: "Not you? Sign in with your mobile number, set a new password and sign out of all devices.",
  });
  if (noteErr) background(logServer("error", "password-auth", "could not send the change notice", { error: noteErr.message }));
  background(logServer("info", "password-auth", hasOwn ? "password changed" : "password set", { fresh }));

  // Supabase ends EVERY session when the service key changes a password, the device asking included.
  // Sign this device straight back in with the new password and hand it the session, so only the
  // other devices are signed out (as before H30). If that fails the password is still set: the app
  // then asks the person to sign in again.
  const { data: back, error: backErr } = await signer(ip).signInWithPassword({ email: user.email, password: nextCode });
  await keepPushOnlyHere(admin, user.id, tokenSession(jwt), back?.session ? tokenSession(back.session.access_token) : null);
  if (backErr || !back.session) {
    background(logServer("warn", "password-auth", "could not sign the device back in after a change", { error: backErr?.message ?? "no session" }));
    return json({ ok: true, signedOut: true });
  }
  return json({ ok: true, access_token: back.session.access_token, refresh_token: back.session.refresh_token });
}

/** The session a Supabase access token belongs to (the caller has already checked the token). */
function tokenSession(jwt: string): string | null {
  try {
    const part = (jwt.split(".")[1] ?? "").replace(/-/g, "+").replace(/_/g, "/");
    const sid = (JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, "="))) as { session_id?: unknown }).session_id;
    return typeof sid === "string" ? sid : null;
  } catch {
    return null;
  }
}

/**
 * The change ended every session, so notifications stop on every phone but this one (migration 413): this device's
 * token moves to its new session, the rest go. With no new session, all go; the app registers again at sign-in.
 */
async function keepPushOnlyHere(admin: SupabaseClient, userId: string, before: string | null, now: string | null): Promise<void> {
  if (before && now) {
    await admin.from("push_tokens").update({ session_id: now }).eq("user_id", userId).eq("session_id", before);
  }
  const rest = admin.from("push_tokens").delete().eq("user_id", userId);
  const { error } = await (now ? rest.or(`session_id.is.null,session_id.neq.${now}`) : rest);
  if (error) background(logServer("error", "password-auth", "could not stop notifications elsewhere", { error: error.message }));
}
