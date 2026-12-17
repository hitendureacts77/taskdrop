import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2.116.0";
import { jsonObject } from "../_shared/body.ts";
import { background, captureSecurityEvent, captureServerError, guarded, logServer } from "../_shared/monitoring.ts";
import { outsideCall } from "../_shared/timeouts.ts";
import { signInRefusal } from "../_shared/signInSwitches.ts";
import { acceptsPhone } from "../_shared/indianMobile.ts";
import { accountFromMode, phoneCounterKey, smsRefusal } from "../_shared/sendCaps.ts";
import { FAILED_SEND_PAUSE_SEC, undoFailedSend } from "../_shared/smsUndo.ts";
import { spentCodePatch } from "../_shared/spentCode.ts";
import { codeMatches, hashCode } from "../_shared/codeHash.ts";
import { phoneAddress, phoneAddressForms } from "../_shared/phoneAddress.ts";
import { clientAddress, hashedKey, signInAddressKey } from "../_shared/clientIp.ts";
import {
  WA_FINISH_MIN,
  WA_TTL_MIN,
  cleanRef,
  cleanSecret,
  makeRef,
  makeSecret,
  safeEqual as waSafeEqual,
  sha256Hex,
  deviceLabel,
  signInText,
  waLink,
} from "../_shared/whatsapp.ts";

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
 * WhatsApp sign-in (plan S.6, docs/design/whatsapp-signin/DESIGN.md), where the
 * person sends the message and Meta tells whatsapp-webhook which number sent it:
 *   action "wa_start"  -> a ref, a poll secret (kept only on the device), the
 *                         message text and the wa.me link
 *   action "wa_status" -> waiting / expired / signed in (returning number) /
 *                         needs an account (new number, after the birth step)
 *   action "wa_finish" -> makes the new number's account and signs it in
 * These take no phone number: the number comes from WhatsApp, never the caller.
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
 *   WHATSAPP_APP_SECRET, WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID,
 *   WHATSAPP_NUMBER, WHATSAPP_VERIFY_TOKEN   WhatsApp sign-in; all five or it is off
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
/** Sends from one address that end in "no account", "already has one" or "staff", in the same window. */
const WRONG_DOORS_PER_IP_PER_WINDOW = 12;
/** Codes tried from one address, over all numbers, in the same window. */
const TRIES_PER_IP_PER_WINDOW = 60;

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
async function devCodesForAll(admin: SupabaseClient): Promise<boolean> {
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

/**
 * The key the per-address budgets store for the caller (`auth-send` for codes, `wa-start` for WhatsApp starts). The
 * address is read by _shared/clientIp.ts (cf-connecting-ip, then x-forwarded-for; never a header the caller can set),
 * counted by its /64 for IPv6, and stored only as a hash keyed with the server key (migration 373): the database never
 * holds the address itself.
 */
function addressKey(req: Request, label: "auth-send" | "wa-start" | "auth-door" | "auth-try" | "auth-asker"): Promise<string> {
  return signInAddressKey(label, clientAddress(req.headers), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
}

/**
 * Who is asking, for the tries of one code (migration 412): the app install where the app names one, so a change of
 * network changes nothing; else the address. Keyed, like every stored address.
 */
function askerKey(req: Request): Promise<string> {
  const install = (req.headers.get("x-taskdrop-install") ?? "").trim();
  return /^[A-Za-z0-9_-]{8,64}$/.test(install)
    ? hashedKey(`auth-asker-device|${install}`, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)
    : addressKey(req, "auth-asker");
}

/** Admin accounts sign in with Google or a username, never a text code (migration 078). */
const ADMIN_NO_SMS = "This number cannot sign in with a text code. Use Google or your username.";

/** A login code is a credential, so it comes from the CSPRNG, not Math.random. */
function sixDigits(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

type FoundUser = { id: string; email: string; email_confirmed_at?: string | null; is_admin?: boolean };

/**
 * The account of this phone number, if any: the address it signs in with today (an account made earlier may still be on
 * the earlier form, _shared/phoneAddress.ts), and whether it is an admin.
 *
 * One indexed lookup (phone_account_find, migration 410). If that function is not there yet (a deploy that ran ahead of
 * its migration), it falls back to GoTrue's admin list endpoint and the separate admin check.
 */
async function findAccount(admin: SupabaseClient, phone: string): Promise<FoundUser | null> {
  const { data, error } = await admin.rpc("phone_account_find", { p_phone: phone });
  if (!error) {
    const row = Array.isArray(data) ? data[0] : data;
    return row?.id ? { id: row.id, email: row.email, email_confirmed_at: row.email_confirmed_at, is_admin: row.is_admin === true } : null;
  }
  const found = await findAccountOverRest(phone);
  if (found) {
    const { data: isAdmin, error: adminErr } = await admin.rpc("phone_account_is_admin", { p_email: found.email });
    if (adminErr) throw new Error("Could not check that number. Try again in a moment.");
    found.is_admin = isAdmin === true;
  }
  return found;
}

/**
 * The fallback. GoTrue's admin list endpoint takes a filter, which supabase-js
 * does not expose, so this goes over REST. The filter is a partial match, hence
 * the exact comparison afterwards.
 */
async function findAccountOverRest(phone: string): Promise<FoundUser | null> {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const url = new URL(`${Deno.env.get("SUPABASE_URL")}/auth/v1/admin/users`);
  url.searchParams.set("filter", `p${phone}@`);
  url.searchParams.set("per_page", "50");

  const res = await fetch(url, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    signal: outsideCall(),
  });
  if (!res.ok) throw new Error(`Could not check that number (${res.status})`);

  const body = await res.json();
  const users: FoundUser[] = Array.isArray(body?.users) ? body.users : [];
  const own = phoneAddressForms(phone)
    .map((form) => users.find((u) => (u.email ?? "").toLowerCase() === form))
    .filter((u): u is FoundUser => !!u);
  return own.find((u) => u.email_confirmed_at) ?? own[0] ?? null;
}

/**
 * Make the account of a number that has none, for a person who has just proved the number. `found` is what findAccount
 * said: only a confirmed account is one this function made, so an unconfirmed one (hole H21) is removed first and the
 * person gets a fresh account of their own. When the account was made a moment ago by another request, this signs into
 * it (`isNew` false): the number is proved.
 */
async function makeAccount(
  admin: SupabaseClient,
  phone: string,
  found: FoundUser | null,
): Promise<{ email: string; isNew: boolean } | { refused: Response }> {
  if (found && !found.email_confirmed_at) {
    const { error: delErr } = await admin.auth.admin.deleteUser(found.id);
    if (delErr) return { refused: failed("remove unconfirmed account", delErr) };
    background(logServer("warn", "phone-auth", "removed an unconfirmed account squatting a phone address"));
    background(captureSecurityEvent("refused_login", "phone-auth"));
  }
  // email_confirm skips the confirmation mail that would otherwise block sign-in.
  const email = phoneAddress(phone);
  const created = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    password: crypto.randomUUID(),
    user_metadata: { phone },
  });
  if (!created.error) return { email, isNew: true };
  const now = await findAccount(admin, phone).catch(() => null);
  if (!now?.email_confirmed_at || now.is_admin) return { refused: failed("create user", created.error) };
  return { email: now.email, isNew: false };
}

/**
 * Hand the code to MSG91. We generate and verify it ourselves, so this uses
 * MSG91 purely as a transport: passing `otp` makes it send our value instead of
 * minting its own.
 */
/** MSG91 answered and said no. Only then is it certain no SMS went out (a timeout may still have delivered one). */
class SmsRefused extends Error {}

/** For the log: the provider may repeat the request, so every digit run long enough to be a number or a code goes. */
function providerError(e: unknown): string {
  if (!(e instanceof SmsRefused)) return e instanceof Error ? e.name : "unknown";
  return e.message.slice(0, 200).replace(/\d{4,}/g, "#");
}

/**
 * Writes the new code over the row that was read (`readSentAt` is its last_sent_at; undefined when there was none).
 * True when it was written, false when another request wrote first.
 */
async function storeCode(
  admin: SupabaseClient,
  row: { phone: string } & Record<string, unknown>,
  readSentAt: string | null | undefined,
): Promise<{ data: boolean; error: { message: string; code?: string } | null }> {
  if (readSentAt === undefined) {
    const { error } = await admin.from("auth_codes").insert(row);
    return error?.code === "23505" ? { data: false, error: null } : { data: !error, error };
  }
  const same = admin.from("auth_codes").update(row).eq("phone", row.phone);
  const { data, error } = await (readSentAt === null ? same.is("last_sent_at", null) : same.eq("last_sent_at", readSentAt)).select("phone");
  return { data: Boolean(data?.length), error };
}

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

// ---- WhatsApp sign-in (plan S.6) ------------------------------------------

type Admin = SupabaseClient;
type WaAction = "wa_start" | "wa_status" | "wa_finish";
type WaRow = { id: string; secret_hash: string; status: string; phone: string | null; expires_at: string; verified_at: string | null };

const WA_STARTS_PER_IP_PER_HOUR = 10;
/** One answer for an unknown ref, a wrong secret and a sign-in already used, so none can be told apart. */
const WA_START_AGAIN = "Start again";

/** The TaskDrop WhatsApp number when all five WhatsApp secrets are set, else null (not ready). */
function whatsappNumber(): string | null {
  const names = ["WHATSAPP_APP_SECRET", "WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_VERIFY_TOKEN"];
  const number = (Deno.env.get("WHATSAPP_NUMBER") ?? "").replace(/[^0-9]/g, "");
  return names.every((n) => (Deno.env.get(n) ?? "").trim()) && number.length >= 10 ? number : null;
}

const errText = (e: unknown) => ({ message: e instanceof Error ? e.message : String(e) });

/**
 * wa_start, wa_status and wa_finish (docs/design/whatsapp-signin/DESIGN.md). The phone number never appears in an
 * answer or a log; only its last four digits, for the screen. dev_otp_for_all and TEST_PHONES do not apply here.
 */
async function whatsappAction(
  admin: Admin,
  req: Request,
  action: WaAction,
  body: { ref?: unknown; secret?: unknown },
): Promise<Response> {
  // Off unless the admin switched it on (migration 281); a sign-in already started stops too when it is switched off.
  const refused = await signInRefusal(admin, req.headers, "whatsapp");
  if (refused) return json({ error: refused, switchedOff: true }, 403);

  // ---- wa_start ----
  if (action === "wa_start") {
    const number = whatsappNumber();
    if (!number) {
      background(logServer("error", "phone-auth", "WhatsApp sign-in is not configured"));
      return json({ error: "WhatsApp sign-in isn't ready yet" }, 503);
    }

    // 10 starts per network address an hour, counted from the table (index on ip, created_at). A count that cannot be
    // read refuses rather than lets everything by. The ip column holds the keyed hash, never the address.
    const ip = await addressKey(req, "wa-start");
    const { count, error: countErr } = await admin
      .from("whatsapp_signins")
      .select("id", { count: "exact", head: true })
      .eq("ip", ip)
      .gte("created_at", new Date(Date.now() - 60 * 60_000).toISOString());
    if (countErr) {
      background(logServer("error", "phone-auth", "WhatsApp start budget unavailable", { error: countErr.message }));
      return json({ error: "Could not start right now. Try again in a minute." }, 503);
    }
    if ((count ?? 0) >= WA_STARTS_PER_IP_PER_HOUR) {
      background(logServer("warn", "phone-auth", "per-IP WhatsApp start budget used up"));
      return json({ error: "Too many tries. Try again later." }, 429);
    }

    const secret = makeSecret();
    const secretHash = await sha256Hex(secret);
    const expiresAt = new Date(Date.now() + WA_TTL_MIN * 60_000).toISOString();
    // Named in the "Is this you?" question the webhook sends (migration 283). A hint for the person, never a check.
    const device = deviceLabel(req.headers.get("user-agent")).slice(0, 60);
    // A ref is about 40 bits, so a clash is rare; the unique index catches it and a new ref is drawn.
    for (let attempt = 0; attempt < 3; attempt++) {
      const ref = makeRef();
      const { error } = await admin.from("whatsapp_signins").insert({ ref, secret_hash: secretHash, ip, expires_at: expiresAt, device });
      if (!error) {
        const text = signInText(ref);
        return json({ ref, secret, text, waLink: waLink(number, text), expiresAt });
      }
      if (error.code !== "23505") return failed("store WhatsApp sign-in", error);
    }
    return failed("store WhatsApp sign-in", { message: "ref clashed three times" });
  }

  // ---- wa_status / wa_finish: the device proves it started this sign-in with the poll secret ----
  const ref = cleanRef(body.ref);
  const secret = cleanSecret(body.secret);
  if (!ref || !secret) return json({ error: WA_START_AGAIN }, 404);

  const { data, error: readErr } = await admin
    .from("whatsapp_signins")
    .select("id, secret_hash, status, phone, expires_at, verified_at")
    .eq("ref", ref)
    .maybeSingle();
  if (readErr) return failed("read WhatsApp sign-in", readErr);
  const row = data as WaRow | null;
  const hash = await sha256Hex(secret);
  if (!row || !waSafeEqual(hash, String(row.secret_hash))) return json({ error: WA_START_AGAIN }, 404);

  const now = Date.now();
  if (row.status === "used") return json({ error: WA_START_AGAIN }, 409);
  // Blocked: the number's owner tapped "No, block it", or two different numbers sent this code (migration 283).
  // Answered like an expired sign-in, so the app goes back to the start.
  if (row.status === "refused") {
    return action === "wa_status" ? json({ status: "expired" }) : json({ error: WA_START_AGAIN }, 409);
  }
  // "confirming": the message arrived and the sender has been asked "Is this you?". Nobody is signed in until they
  // tap Yes, so the app keeps waiting (the answer the app already knows).
  if (row.status === "waiting" || row.status === "confirming") {
    if (action === "wa_finish") return json({ error: WA_START_AGAIN }, 409);
    return json({ status: new Date(row.expires_at).getTime() > now ? "waiting" : "expired" });
  }

  // Verified: WhatsApp sent the number (never the caller) and its owner tapped "Yes, it's me". 15 minutes to be used.
  const phone = String(row.phone ?? "");
  const verifiedAt = row.verified_at ? new Date(row.verified_at).getTime() : 0;
  if (row.status !== "verified" || !/^[0-9]{10}$/.test(phone) || now - verifiedAt > WA_FINISH_MIN * 60_000) {
    return action === "wa_status" ? json({ status: "expired" }) : json({ error: WA_START_AGAIN }, 409);
  }

  /** verified -> used in one conditional update, so two polls (or a poll and a finish) cannot both sign in. */
  const markUsed = async (): Promise<boolean> => {
    const { data: used, error } = await admin
      .from("whatsapp_signins")
      .update({ status: "used" })
      .eq("id", row.id)
      .eq("status", "verified")
      .select("id");
    if (error) throw new Error(error.message);
    return Array.isArray(used) && used.length > 0;
  };

  let found: FoundUser | null;
  try {
    found = await findAccount(admin, phone);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Could not check that number" }, 503);
  }
  // Never a session for an admin account (migration 078), the same guard as SMS.
  if (found?.is_admin) {
    await markUsed().catch(() => false);
    return json({ error: ADMIN_NO_SMS }, 403);
  }

  // ---- wa_status, verified ----
  if (action === "wa_status") {
    // A new number: nothing is used yet; the app asks for the birth date, then calls wa_finish.
    // Only a confirmed account counts (see makeAccount).
    if (!found?.email_confirmed_at) return json({ status: "verified", needsAccount: true, phoneLast4: phone.slice(-4) });

    try {
      if (!(await markUsed())) return json({ error: WA_START_AGAIN }, 409);
    } catch (e) {
      return failed("use WhatsApp sign-in", errText(e));
    }
    const link = await admin.auth.admin.generateLink({ type: "magiclink", email: found.email });
    if (link.error) return failed("mint link", link.error);
    return json({ ok: true, isNew: false, token_hash: link.data.properties?.hashed_token, email: found.email });
  }

  // ---- wa_finish: the new number's account, after the birth step ----
  const closed = await signInRefusal(admin, req.headers, "signup");
  if (closed) return json({ error: closed, switchedOff: true }, 403);
  try {
    if (!(await markUsed())) return json({ error: WA_START_AGAIN }, 409);
  } catch (e) {
    return failed("use WhatsApp sign-in", errText(e));
  }

  // Today's sign-up path, as verify does it. An account made between wa_status and now is signed into: WhatsApp proved
  // the number.
  let email = found?.email ?? "";
  let isNew = false;
  if (!found?.email_confirmed_at) {
    const made = await makeAccount(admin, phone, found);
    if ("refused" in made) return made.refused;
    ({ email, isNew } = made);
  }

  const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (link.error) return failed("mint link", link.error);
  return json({ ok: true, isNew, token_hash: link.data.properties?.hashed_token, email });
}

Deno.serve(guarded("phone-auth", async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  let body: { action?: string; phone?: string; code?: string; mode?: "signin" | "signup"; ref?: string; secret?: string };
  try {
    const sent = await jsonObject(req);
    if (!sent) return json({ error: "Expected a JSON body" }, 400);
    body = sent;
  } catch {
    return json({ error: "Expected a JSON body" }, 400);
  }

  // WhatsApp sign-in takes no phone number, so it is answered before the number checks below.
  if (body?.action === "wa_start" || body?.action === "wa_status" || body?.action === "wa_finish") {
    return await whatsappAction(admin, req, body.action, body);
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
    const refused = (await signInRefusal(admin, req.headers, "phone")) ??
      (body.action === "send" && body.mode === "signup" ? await signInRefusal(admin, req.headers, "signup") : null);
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
        p_ip: await addressKey(req, "auth-send"),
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

      // Sends that met the wrong door (below) have a smaller budget. Read before the lookup, so once it is used up
      // every number gets the same answer.
      const { data: doors, error: doorErr } = await admin
        .from("auth_send_log")
        .select("sends, window_started_at")
        .eq("ip", await addressKey(req, "auth-door"))
        .maybeSingle();
      if (doorErr) {
        background(logServer("error", "phone-auth", "door budget unavailable", { error: doorErr.message }));
        return json({ error: "Could not send a code right now. Try again in a minute." }, 503);
      }
      if (doors && doors.sends >= WRONG_DOORS_PER_IP_PER_WINDOW &&
        Date.now() - new Date(doors.window_started_at).getTime() < WINDOW_MIN * 60_000) {
        background(logServer("warn", "phone-auth", "wrong-door budget used up"));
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
    // The account (with its admin flag) and this number's code row are read
    // together; the checks below still run in the same order (finding F5).
    const [found, priorRead] = await Promise.all([
      findAccount(admin, phone).then(
        (a) => ({ ok: true as const, a }),
        () => ({ ok: false as const, a: null }),
      ),
      admin
        .from("auth_codes")
        .select("attempts, other_attempts, asked_from, sends_in_window, window_started_at, last_sent_at, code, expires_at")
        .eq("phone", phone)
        .maybeSingle(),
    ]);
    if (!found.ok) return json({ error: "Could not check that number. Try again in a moment." }, 503);
    const exists = !!found.a?.email_confirmed_at;
    if (!skipSms && ((body.mode === "signup" && exists) || (body.mode === "signin" && !exists) || found.a?.is_admin)) {
      const { error: countErr } = await admin.rpc("hit_auth_send_ip", {
        p_ip: await addressKey(req, "auth-door"),
        p_max: WRONG_DOORS_PER_IP_PER_WINDOW,
        p_window_min: WINDOW_MIN,
      });
      if (countErr) return json({ error: "Could not check that number. Try again in a moment." }, 503);
    }
    if (body.mode === "signup" && exists) {
      return json(
        { error: "An account with this number already exists. Sign in instead.", accountExists: true },
        409,
      );
    }
    if (body.mode === "signin" && !exists) {
      return json({ error: "No account found for that number. Create one instead.", noAccount: true }, 404);
    }
    // No code is ever sent to an admin account (migration 078).
    if (found.a?.is_admin) return json({ error: ADMIN_NO_SMS }, 403);

    const { data: prior } = priorRead;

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
        // No door named (an old app): the lookup above already answered it.
        hasAccount = exists;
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
    // Only the hash is written down (H48); the digits go to the phone and nowhere else.
    const codeHash = await hashCode(phone, code, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const askedFrom = await askerKey(req);
    const row = {
      phone,
      code: codeHash,
      // The guess budget carries across a resend to the same asker. Resetting it here is what made MAX_ATTEMPTS
      // bypassable by alternating resend and guess. Used up, a new code gives new tries (the sends are capped).
      attempts: fresh && prior!.asked_from === askedFrom && prior!.attempts < MAX_ATTEMPTS ? prior!.attempts : 0,
      // Tries from anywhere else carry across every resend in the window.
      other_attempts: fresh ? prior!.other_attempts : 0,
      asked_from: askedFrom,
      expires_at: new Date(now + CODE_TTL_MIN * 60_000).toISOString(),
      sends_in_window: fresh ? prior!.sends_in_window + 1 : 1,
      window_started_at: fresh ? prior!.window_started_at : new Date(now).toISOString(),
      last_sent_at: sentAt,
    };
    // Written only over the row read above. Of several requests that arrive together one wins; the others are told to
    // wait, so they cannot all pass the wait and the hourly count.
    const { data: stored, error } = await storeCode(admin, row, prior?.last_sent_at);
    // A code that was counted but never sent is taken back, so only real sends use up the allowance.
    const releaseCount = () => {
      if (counted) background(Promise.resolve(admin.rpc("release_sms_send", { p_phone_key: counted })).catch(() => {}));
    };
    if (error) {
      releaseCount();
      return failed("store code", error);
    }
    if (!stored) {
      releaseCount();
      return json({ error: `Wait ${SEND_COOLDOWN_SEC}s before asking for another code` }, 429);
    }

    if (skipSms) return json({ ok: true, devCode: code });

    // The per-address and per-number budgets above are already counted, so a provider outage cannot be
    // used to hammer MSG91 for free.
    try {
      await sendSms(phone, code);
      background(captureSecurityEvent("sms_code_sent", "phone-auth"));
    } catch (e) {
      releaseCount();
      background(logServer("error", "phone-auth", "SMS provider failed", { error: providerError(e) }));
      // A timeout or dropped connection may still have delivered the SMS, so only a clear refusal from MSG91 gives the
      // count and the wait back; otherwise both stay, and a slow MSG91 cannot be used to flood a number every 10 s.
      if (!(e instanceof SmsRefused)) return json({ error: "We could not send the code. Try again in a minute." }, 502);
      // Nothing reached the phone: give back the per-number count and most of the 60-second wait (review F4,
      // _shared/smsUndo.ts). Only where the row is still this send's, so a send that worked meanwhile stays.
      const undo = undoFailedSend(prior ?? null, fresh, now, SEND_COOLDOWN_SEC);
      const { error: undoErr } = await admin
        .from("auth_codes")
        // The earlier code comes back with whoever asked for it, and their tries.
        .update(undo.code && prior ? { ...undo, asked_from: prior.asked_from, attempts: prior.attempts } : undo)
        .eq("phone", phone)
        .eq("code", codeHash)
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

    // Tries from one address over all numbers. Not counted where codes are not sent by SMS (test numbers, staging).
    if (!(TEST_PHONES.has(phone) || DEV_BYPASS || (await devCodesForAll(admin)))) {
      const { data: allowed, error: budgetErr } = await admin.rpc("hit_auth_send_ip", {
        p_ip: await addressKey(req, "auth-try"),
        p_max: TRIES_PER_IP_PER_WINDOW,
        p_window_min: WINDOW_MIN,
      });
      if (budgetErr) return failed("count tries", budgetErr);
      if (allowed !== true) {
        background(logServer("warn", "phone-auth", "per-address tries used up"));
        return json({ error: "Too many attempts. Try again later." }, 429);
      }
    }

    // Count this guess and enforce the cap in ONE statement (migration 077). Whoever asked for the code has their own
    // tries; everyone else shares separate ones, so nobody can use up another person's (migration 412).
    // Reading the counter, comparing, then writing it back let concurrent guesses
    // all see the same low number and run past MAX_ATTEMPTS.
    const { data: taken, error: takeErr } = await admin.rpc("take_code_guess", {
      p_phone: phone,
      p_from: await askerKey(req),
      p_max: MAX_ATTEMPTS,
    });
    if (takeErr) return failed("count guess", takeErr);
    const row = (Array.isArray(taken) ? taken[0] : taken) as
      | { out_code: string; out_expires: string }
      | undefined;

    if (!row) {
      // No row came back: either nothing was requested, or the cap is reached.
      const { data: existing } = await admin
        .from("auth_codes")
        .select("attempts")
        .eq("phone", phone)
        .maybeSingle();
      if (!existing) return json({ error: "Request a code first" }, 400);
      // The code stays as it is for the other side; this side is done until a new code is sent.
      background(logServer("warn", "phone-auth", "code guess limit reached"));
      return json({ error: "Too many attempts. Request a new code." }, 429);
    }
    if (new Date(row.out_expires).getTime() < Date.now()) {
      await admin.from("auth_codes").update(spentCodePatch()).eq("phone", phone);
      return json({ error: "That code expired. Request a new one." }, 400);
    }
    if (!(await codeMatches(String(row.out_code), phone, code, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!))) {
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
    let isNew = false;

    // This has to be an explicit lookup. generateLink("magiclink") creates the
    // user when it does not find one -- verified against the live project --
    // so leaning on it to fail for an unknown number silently registers
    // exactly the person we meant to turn away.
    //
    // Checked before the code is burned, so someone who picked the wrong door
    // can switch to sign-up and reuse the code they already have instead of
    // waiting out the resend cooldown.
    // One lookup answers the door, the admin guard and the squatter check (finding F5).
    let found: FoundUser | null;
    try {
      found = await findAccount(admin, phone);
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : "Could not check that number" }, 503);
    }
    const exists = !!found?.email_confirmed_at;
    if (wantsSignIn && !exists) {
      return json(
        { error: "No account found for that number. Create one instead.", noAccount: true },
        404,
      );
    }

    // And the reverse: "Create account" with a number that already has one
    // must not quietly sign into it.
    if (!wantsSignIn && exists) {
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
      // The admin flag comes from the lookup above, made at this verify.
      if (found?.is_admin) {
        await admin.from("auth_codes").delete().eq("phone", phone);
        return json({ error: ADMIN_NO_SMS }, 403);
      }
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : "Could not check that number" }, 503);
    }

    // Good code, and we are about to act on it - burn it.
    await admin.from("auth_codes").delete().eq("phone", phone);

    let email = found?.email ?? "";
    if (!wantsSignIn) {
      const made = await makeAccount(admin, phone, found);
      if ("refused" in made) return made.refused;
      ({ email, isNew } = made);
    }

    // Mint a one-time token the client exchanges for a session.
    const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
    if (link.error) return failed("mint link", link.error);

    return json({ ok: true, isNew, token_hash: link.data.properties?.hashed_token, email });
  }

  return json({ error: "Unknown action" }, 400);
}));
