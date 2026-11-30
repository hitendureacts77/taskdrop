import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.116.0";
import { background, captureSecurityEvent, captureServerError, guarded, logServer } from "../_shared/monitoring.ts";
import { outsideCall } from "../_shared/timeouts.ts";
import { signInRefusal } from "../_shared/signInSwitches.ts";
import { acceptsPhone } from "../_shared/indianMobile.ts";
import { accountFromMode, phoneCounterKey, smsRefusal } from "../_shared/sendCaps.ts";
import { FAILED_SEND_PAUSE_SEC, undoFailedSend } from "../_shared/smsUndo.ts";

/**
 * Phone sign-in for TaskDrop.
 *
 * The project has no Supabase SMS provider and anonymous sign-in is disabled,
 * so this function owns the whole phone flow using the service role:
 *   action "send"   -> store a 6-digit code and text it through MSG91
 *   action "verify" -> check it, create/find the user (already confirmed), and
 *                      hand back a magic-link token the client swaps for a real
 *                      session via supabase.auth.verifyOtp().
 *
 * The code is never returned to the caller. This endpoint is public
 * (verify_jwt = false — requiring a session to sign in would be circular), so
 * anything in the response body is readable by anyone who knows a phone number.
 * The one exception is TEST_PHONES, an explicit allowlist for development.
 *
 * Secrets this needs:
 *   MSG91_AUTHKEY      MSG91 auth key
 *   MSG91_TEMPLATE_ID  DLT-approved OTP template id, which must contain ##OTP##
 *   TEST_PHONES        optional, comma-separated 10-digit numbers that skip SMS
 *
 * Development codes for every number: while SMS is not configured, setting
 * public.settings key 'dev_otp_for_all' to true makes every number get a fresh
 * code back in the response (the app fills it in). That lets anyone who knows
 * a number sign in as it, so it only arms with no MSG91 keys present, and it
 * must be switched off before real people use the app:
 *   update public.settings set value = 'false' where key = 'dev_otp_for_all';
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-taskdrop-platform, x-taskdrop-app-version, x-taskdrop-install",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });

/** A server-side failure: logged in full, answered without table or provider details. */
const failed = (step: string, err: { message?: string }) => {
  background(logServer("error", "phone-auth", `${step} failed`, { step, error: err?.message }));
  background(captureServerError(new Error(err?.message ?? `${step} failed`), { fn: "phone-auth", step }));
  return json({ error: "Something went wrong. Try again in a moment." }, 500);
};

const CODE_TTL_MIN = 10;
const MAX_ATTEMPTS = 5;
const SEND_COOLDOWN_SEC = 60;
const SENDS_PER_PHONE_PER_WINDOW = 5;
const SENDS_PER_IP_PER_WINDOW = 30;
const SENDS_PER_DEVICE_PER_WINDOW = 8;
const WINDOW_MIN = 60;

const MSG91_AUTHKEY = Deno.env.get("MSG91_AUTHKEY") ?? "";
const MSG91_TEMPLATE_ID = Deno.env.get("MSG91_TEMPLATE_ID") ?? "";

// Development escape hatch: a single fixed code that works for ANY number.
//
// This is a universal account-takeover switch by definition, so it is wired
// with two independent locks and it defaults OFF:
//   1. It only arms when ALLOW_ANY_OTP is explicitly set to "1".
//   2. Even then it refuses to arm if real SMS is configured -- the instant
//      MSG91 is wired up for launch, no flag can turn this back on.
// So on any server that can actually send SMS to real users, this is dead
// code. Never set ALLOW_ANY_OTP on a project that holds real accounts.
const DEV_OTP = "000000";
const DEV_BYPASS =
  (Deno.env.get("ALLOW_ANY_OTP") ?? "") === "1" && !MSG91_AUTHKEY && !MSG91_TEMPLATE_ID;

if (DEV_BYPASS) {
  console.warn(
    `[phone-auth] ALLOW_ANY_OTP is ON: every number is accepted with code ${DEV_OTP}. ` +
      `This is a development-only bypass and must never run against real users.`,
  );
}

/**
 * The development switch in public.settings. Read per request so it can be
 * flipped off without a redeploy, and never armed once real SMS is set up.
 */
async function devCodesForAll(admin: ReturnType<typeof createClient>): Promise<boolean> {
  if (MSG91_AUTHKEY || MSG91_TEMPLATE_ID) return false;
  const { data } = await admin.from("settings").select("value").eq("key", "dev_otp_for_all").maybeSingle();
  return data?.value === true;
}

function normalise(phone: string): string {
  return String(phone ?? "").replace(/[^0-9]/g, "").slice(-10);
}

const TEST_PHONES = new Set(
  (Deno.env.get("TEST_PHONES") ?? "")
    .split(",")
    .map(normalise)
    .filter((p) => p.length === 10),
);

/** Constant-time comparison, so response time does not reveal how many leading digits matched. */
function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

/**
 * The caller's address, for the per-IP send budget. Cloudflare sets
 * cf-connecting-ip and refuses any request that tries to supply it, so it cannot
 * be forged; the platform also rewrites x-forwarded-for, whose first entry is the
 * fallback. Never read true-client-ip or forwarded: both pass straight through
 * from the caller (verified against this project, audit F-08).
 */
function clientIp(req: Request): string {
  return (
    (req.headers.get("cf-connecting-ip") ?? "").trim() ||
    (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() ||
    "unknown"
  );
}

/** Admin accounts sign in with Google or a username, never a text code (migration 078). */
const ADMIN_NO_SMS = "This number cannot sign in with a text code. Use Google or your username.";

async function isAdminAccount(admin: ReturnType<typeof createClient>, email: string): Promise<boolean> {
  const { data, error } = await admin.rpc("phone_account_is_admin", { p_email: email });
  if (error) throw new Error("Could not check that number. Try again in a moment.");
  return data === true;
}

/** A login code is a credential, so it comes from the CSPRNG, not Math.random. */
function sixDigits(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

type FoundUser = { id: string; email?: string; email_confirmed_at?: string | null };

/**
 * The account on this phone-derived email, if any.
 *
 * GoTrue's admin list endpoint takes a filter, which supabase-js does not
 * expose, so this goes over REST. The filter is a partial match, hence the
 * exact comparison afterwards.
 */
async function findAccount(email: string): Promise<FoundUser | null> {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const url = new URL(`${Deno.env.get("SUPABASE_URL")}/auth/v1/admin/users`);
  url.searchParams.set("filter", email);
  url.searchParams.set("per_page", "50");

  const res = await fetch(url, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    signal: outsideCall(),
  });
  if (!res.ok) throw new Error(`Could not check that number (${res.status})`);

  const body = await res.json();
  const users: FoundUser[] = Array.isArray(body?.users) ? body.users : [];
  return users.find((u) => (u.email ?? "").toLowerCase() === email.toLowerCase()) ?? null;
}

/**
 * Is there already an account for this phone-derived email? Only one this
 * function made counts: it always creates the email confirmed. An unconfirmed
 * one was signed up directly at Supabase by someone squatting the number
 * (hole H21); signing into it would hand the person an account whose password
 * the squatter chose, so it is treated as no account.
 */
async function accountExists(email: string): Promise<boolean> {
  return !!(await findAccount(email))?.email_confirmed_at;
}

/**
 * Hand the code to MSG91. We generate and verify it ourselves, so this uses
 * MSG91 purely as a transport: passing `otp` makes it send our value instead of
 * minting its own.
 */
/** MSG91 answered and said no. Only then is it certain no SMS went out (a timeout may still have delivered one). */
class SmsRefused extends Error {}

async function sendSms(phone: string, code: string): Promise<void> {
  // v5/otp takes its parameters on the query string; the JSON body is only for
  // extra template variables, which our template does not have.
  const url = new URL("https://control.msg91.com/api/v5/otp");
  url.searchParams.set("template_id", MSG91_TEMPLATE_ID);
  url.searchParams.set("mobile", `91${phone}`);
  url.searchParams.set("otp", code);

  const res = await fetch(url, {
    method: "POST",
    headers: { authkey: MSG91_AUTHKEY, "Content-Type": "application/json" },
    body: "{}",
    signal: outsideCall(),
  });

  // MSG91 answers 200 with {"type":"error"} for a bad template or a number
  // outside the DLT scrub list, so the status line alone proves nothing.
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || body.type !== "success") {
    throw new SmsRefused(String(body.message ?? `MSG91 refused the send (${res.status})`));
  }
}

Deno.serve(guarded("phone-auth", async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  let body: { action?: string; phone?: string; code?: string; mode?: "signin" | "signup" };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Expected a JSON body" }, 400);
  }

  // A number may carry spaces, dashes, dots, brackets and a leading +; anything else (letters, SQL, "; drop table")
  // is not a phone number and is refused instead of being quietly cleaned into one (break-it test, 2026-10-25).
  if (/[^0-9\s+().-]/.test(String(body.phone ?? ""))) return json({ error: "Enter a 10-digit mobile number" }, 400);
  const phone = normalise(body.phone ?? "");
  if (phone.length !== 10) return json({ error: "Enter a 10-digit mobile number" }, 400);
  // Indian mobile numbers start with 6, 7, 8 or 9, and are not one digit repeated. Anything else would be a code sent abroad or into nothing:
  // SMS pumping sends to numbers like these (task 2.8). A number on the TEST_PHONES allowlist is let through: it never gets an SMS.
  if (!acceptsPhone(phone, TEST_PHONES)) return json({ error: "Enter a valid Indian mobile number" }, 400);

  // The admin panel's sign-in and sign-up switches (migration 092). A code
  // already sent can still be used; a new one is not sent while its door is shut.
  if (body.action === "send" || body.action === "verify") {
    const refused = await signInRefusal(admin, req.headers, body.action === "send" && body.mode === "signup" ? "signup" : "phone");
    if (refused) return json({ error: refused, switchedOff: true }, 403);
  }

  const now = Date.now();
  const windowMs = WINDOW_MIN * 60_000;

  // ---- send ---------------------------------------------------------------
  if (body.action === "send") {
    // A number on the allowlist, or a dev switch, skips the SMS gateway and
    // gets its code back in the response instead of over the air.
    const isTest = TEST_PHONES.has(phone);
    const devForAll = await devCodesForAll(admin);
    const skipSms = isTest || DEV_BYPASS || devForAll;

    // Refuse rather than fall back to returning the code. An unconfigured
    // server that answers with the OTP is worse than one that answers "not yet".
    if (!skipSms && (!MSG91_AUTHKEY || !MSG91_TEMPLATE_ID)) {
      background(logServer("error", "phone-auth", "SMS is not configured"));
      return json({ error: "SMS is not set up on this server yet" }, 503);
    }

    // Per-IP budget first: it is the only check that survives an attacker
    // rotating phone numbers, which is the attack that costs real money. It
    // also runs before the account lookups below, which say whether a number
    // has an account -- without it, anyone could test numbers as fast as they
    // liked. Counted and checked in one statement (migration 088), and a
    // limiter that cannot be reached refuses rather than lets everything by.
    if (!skipSms) {
      const { data: allowed, error: budgetErr } = await admin.rpc("hit_auth_send_ip", {
        p_ip: clientIp(req),
        p_max: SENDS_PER_IP_PER_WINDOW,
        p_window_min: WINDOW_MIN,
      });
      if (budgetErr) {
        background(logServer("error", "phone-auth", "send budget unavailable", { error: budgetErr.message }));
        return json({ error: "Could not send a code right now. Try again in a minute." }, 503);
      }
      if (allowed !== true) {
        // Many of these in a row is someone trying numbers in bulk.
        background(logServer("warn", "phone-auth", "per-IP code budget used up"));
        background(captureSecurityEvent("sms_budget_hit", "phone-auth"));
        return json({ error: "Too many codes requested. Try again later." }, 429);
      }

      // The same budget per install of the app (a header the app sends; a script that leaves it out still meets the
      // per-IP, per-number and daily limits).
      const install = (req.headers.get("x-taskdrop-install") ?? "").trim();
      if (/^[A-Za-z0-9_-]{8,64}$/.test(install)) {
        const { data: deviceOk } = await admin.rpc("hit_auth_send_ip", {
          p_ip: `device:${install}`,
          p_max: SENDS_PER_DEVICE_PER_WINDOW,
          p_window_min: WINDOW_MIN,
        });
        if (deviceOk === false) {
          background(logServer("warn", "phone-auth", "per-device code budget used up"));
          return json({ error: "Too many codes requested from this device. Try again later." }, 429);
        }
      }

      // The day's total and the per-number daily cap are NOT counted here. They are counted at the last moment before a
      // real SMS goes out (take_sms_send, below; migration 153), so lookups that end in "no account", the 60-second wait
      // and the like do not use up the allowance that real people need.
    }

    // Right door? Checked before a code is made, so nobody types a code only
    // to be told afterwards. Creating an account for a number that already
    // has one would silently sign them into it; signing in with a number that
    // has none has nowhere to go.
    const email = `p${phone}@phone.taskdrop.app`;
    if (body.mode === "signup" && (await accountExists(email))) {
      return json(
        { error: "An account with this number already exists. Sign in instead.", accountExists: true },
        409,
      );
    }
    if (body.mode === "signin" && !(await accountExists(email))) {
      return json({ error: "No account found for that number. Create one instead.", noAccount: true }, 404);
    }
    // No code is ever sent to an admin account (migration 078).
    try {
      if (await isAdminAccount(admin, email)) return json({ error: ADMIN_NO_SMS }, 403);
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : "Could not check that number" }, 503);
    }

    const { data: prior } = await admin
      .from("auth_codes")
      .select("attempts, sends_in_window, window_started_at, last_sent_at, code, expires_at")
      .eq("phone", phone)
      .maybeSingle();

    const fresh = !!prior && now - new Date(prior.window_started_at).getTime() < windowMs;

    if (fresh && prior!.last_sent_at) {
      const since = (now - new Date(prior!.last_sent_at).getTime()) / 1000;
      if (since < SEND_COOLDOWN_SEC) {
        const wait = Math.ceil(SEND_COOLDOWN_SEC - since);
        return json({ error: `Wait ${wait}s before asking for another code` }, 429);
      }
    }
    if (fresh && prior!.sends_in_window >= SENDS_PER_PHONE_PER_WINDOW) {
      return json({ error: "Too many codes for this number. Try again in an hour." }, 429);
    }

    // The last gate before a real SMS (migration 153, findings H40): this number's daily cap, and the day's total, of
    // which a part is held back for numbers that already have an account. It counts only here, after every other check
    // has passed, and a counter that cannot be reached refuses rather than lets a billed SMS through. The counter
    // is keyed by a one-way hash; the number itself never reaches it.
    let counted: string | null = null;
    if (!skipSms) {
      let hasAccount = accountFromMode(body.mode);
      if (hasAccount === null) {
        // No door named (an old app): look the number up, and on a failed lookup take the stricter side.
        hasAccount = await accountExists(email).catch(() => false);
      }
      const phoneKey = await phoneCounterKey(phone, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const { data: taken, error: takeErr } = await admin.rpc("take_sms_send", {
        p_phone_key: phoneKey,
        p_has_account: hasAccount,
      });
      if (takeErr) background(logServer("error", "phone-auth", "send caps unavailable", { error: takeErr.message }));
      const refusal = smsRefusal(takeErr ? null : taken);
      if (refusal) {
        if (!takeErr) {
          background(logServer("warn", "phone-auth", "SMS cap reached", { cap: taken as string }));
          background(captureSecurityEvent("sms_budget_hit", "phone-auth"));
        }
        return json(refusal.body, refusal.status);
      }
      counted = phoneKey;
    }

    // Under the bypass, store the fixed code so the normal verify path matches
    // it with no special-casing downstream.
    const code = DEV_BYPASS ? DEV_OTP : sixDigits();
    const sentAt = new Date(now).toISOString();

    const { error } = await admin.from("auth_codes").upsert(
      {
        phone,
        code,
        // The guess budget carries across a resend. Resetting it here is what
        // made MAX_ATTEMPTS bypassable by alternating resend and guess.
        attempts: fresh ? prior!.attempts : 0,
        expires_at: new Date(now + CODE_TTL_MIN * 60_000).toISOString(),
        sends_in_window: fresh ? prior!.sends_in_window + 1 : 1,
        window_started_at: fresh ? prior!.window_started_at : new Date(now).toISOString(),
        last_sent_at: sentAt,
      },
      { onConflict: "phone" },
    );
    // A code that was counted but never sent is taken back, so only real sends use up the allowance.
    const releaseCount = () => {
      if (counted) background(Promise.resolve(admin.rpc("release_sms_send", { p_phone_key: counted })).catch(() => {}));
    };
    if (error) {
      releaseCount();
      return failed("store code", error);
    }

    if (skipSms) return json({ ok: true, devCode: code });

    // The per-address and per-number budgets above are already counted, so a provider outage cannot be
    // used to hammer MSG91 for free.
    try {
      await sendSms(phone, code);
      background(captureSecurityEvent("sms_code_sent", "phone-auth"));
    } catch (e) {
      releaseCount();
      background(logServer("error", "phone-auth", "SMS provider failed", { error: e instanceof Error ? e.message : String(e) }));
      // A timeout or dropped connection may still have delivered the SMS, so only a clear refusal from MSG91 gives the
      // count and the wait back; otherwise both stay, and a slow MSG91 cannot be used to flood a number every 10 s.
      if (!(e instanceof SmsRefused)) return json({ error: "We could not send the code. Try again in a minute." }, 502);
      // Nothing reached the phone: give back the per-number count and most of the 60-second wait (review F4,
      // _shared/smsUndo.ts). Only where the row is still this send's, so a send that worked meanwhile stays.
      const undo = undoFailedSend(prior ?? null, fresh, now, SEND_COOLDOWN_SEC);
      const { error: undoErr } = await admin
        .from("auth_codes")
        .update(undo)
        .eq("phone", phone)
        .eq("code", code)
        .eq("last_sent_at", sentAt);
      if (undoErr) background(logServer("warn", "phone-auth", "could not undo a failed send", { error: undoErr.message }));
      // The provider's own words stay in the log above; the person gets a plain sentence (S1-18).
      return json({ error: `We could not send the code. Try again in ${FAILED_SEND_PAUSE_SEC} seconds.` }, 502);
    }

    return json({ ok: true });
  }

  // ---- verify -------------------------------------------------------------
  if (body.action === "verify") {
    const code = String(body.code ?? "").replace(/[^0-9]/g, "");

    // Count this guess and enforce the cap in ONE statement (migration 077).
    // Reading the counter, comparing, then writing it back let concurrent guesses
    // all see the same low number and run past MAX_ATTEMPTS.
    const { data: taken, error: takeErr } = await admin.rpc("consume_auth_attempt", {
      p_phone: phone,
      p_max: MAX_ATTEMPTS,
    });
    if (takeErr) return failed("count guess", takeErr);
    const row = (Array.isArray(taken) ? taken[0] : taken) as
      | { out_code: string; out_expires: string; out_attempts: number }
      | undefined;

    if (!row) {
      // No row came back: either nothing was requested, or the cap is reached.
      const { data: existing } = await admin
        .from("auth_codes")
        .select("attempts")
        .eq("phone", phone)
        .maybeSingle();
      if (!existing) return json({ error: "Request a code first" }, 400);
      await admin.from("auth_codes").delete().eq("phone", phone);
      background(logServer("warn", "phone-auth", "code guess limit reached"));
      return json({ error: "Too many attempts. Request a new code." }, 429);
    }
    if (new Date(row.out_expires).getTime() < Date.now()) {
      await admin.from("auth_codes").delete().eq("phone", phone);
      return json({ error: "That code expired. Request a new one." }, 400);
    }
    if (!safeEqual(String(row.out_code), code)) {
      background(captureSecurityEvent("refused_login", "phone-auth"));
      return json({ error: "That code is not right" }, 400);
    }

    // A code that was used: counted against the day's codes sent, so the watch (run_sms_pumping_watch) can tell real
    // sign-ins from bulk requests whose codes nobody reads. Best effort; it never blocks a sign-in.
    background(Promise.resolve(admin.rpc("record_sms_verified")).catch(() => {}));

    // To the server, signing in and signing up are the same exchange. To the
    // person they are not: someone who chose "Sign in" and mistyped a digit
    // should be told no such account exists, not quietly handed a new empty
    // one under the wrong number. So only the sign-up path may create.
    const wantsSignIn = body.mode === "signin";
    const email = `p${phone}@phone.taskdrop.app`;
    let isNew = false;

    // This has to be an explicit lookup. generateLink("magiclink") creates the
    // user when it does not find one -- verified against the live project --
    // so leaning on it to fail for an unknown number silently registers
    // exactly the person we meant to turn away.
    //
    // Checked before the code is burned, so someone who picked the wrong door
    // can switch to sign-up and reuse the code they already have instead of
    // waiting out the resend cooldown.
    if (wantsSignIn && !(await accountExists(email))) {
      return json(
        { error: "No account found for that number. Create one instead.", noAccount: true },
        404,
      );
    }

    // And the reverse: "Create account" with a number that already has one
    // must not quietly sign into it.
    if (!wantsSignIn && (await accountExists(email))) {
      return json(
        { error: "An account with this number already exists. Sign in instead.", accountExists: true },
        409,
      );
    }

    // A new account is about to be made. The sign-ups switch is decided here, by
    // what the server is about to do, not by the `mode` the request claims: a
    // send or verify that leaves `mode` out would otherwise skip it (round 8, S1-2).
    if (!wantsSignIn) {
      const closed = await signInRefusal(admin, req.headers, "signup");
      if (closed) return json({ error: closed, switchedOff: true }, 403);
    }

    // And never a session for an admin account, even if the role was granted
    // after the code was sent (migration 078).
    try {
      if (await isAdminAccount(admin, email)) {
        await admin.from("auth_codes").delete().eq("phone", phone);
        return json({ error: ADMIN_NO_SMS }, 403);
      }
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : "Could not check that number" }, 503);
    }

    // Good code, and we are about to act on it - burn it.
    await admin.from("auth_codes").delete().eq("phone", phone);

    if (!wantsSignIn) {
      // A squatter's unconfirmed account on this address (hole H21) is removed
      // first, so the person gets a fresh account of their own.
      const squatter = await findAccount(email);
      if (squatter && !squatter.email_confirmed_at) {
        const { error: delErr } = await admin.auth.admin.deleteUser(squatter.id);
        if (delErr) return failed("remove unconfirmed account", delErr);
        background(logServer("warn", "phone-auth", "removed an unconfirmed account squatting a phone address"));
        background(captureSecurityEvent("refused_login", "phone-auth"));
      }
      // email_confirm skips the confirmation mail that would otherwise block
      // sign-in. An existing user comes back as an "already registered" error,
      // which is how we tell a new account from a returning one.
      const created = await admin.auth.admin.createUser({
        email,
        email_confirm: true,
        password: crypto.randomUUID(),
        user_metadata: { phone },
      });
      if (created.error && !/already|registered|exists/i.test(created.error.message)) {
        return failed("create user", created.error);
      }
      isNew = !created.error;
    }

    // Mint a one-time token the client exchanges for a session.
    const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
    if (link.error) return failed("mint link", link.error);

    return json({ ok: true, isNew, token_hash: link.data.properties?.hashed_token, email });
  }

  return json({ error: "Unknown action" }, 400);
}));
