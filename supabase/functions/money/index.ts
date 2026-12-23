import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2.116.0";
import { secret } from "../_shared/secrets.ts";
import { guardKey, readEnvironment } from "../_shared/keyGuard.ts";
import { TOO_FAST, withinRate } from "../_shared/rateLimit.ts";
import { safeReturnUrl } from "../_shared/returnUrl.ts";
import { jsonObject } from "../_shared/body.ts";
import { checkCaller } from "../_shared/caller.ts";
import { freshSignIn, tokenAmr } from "../_shared/passwordRules.ts";
import { ownEmail } from "../_shared/phoneAddress.ts";
import { PROVIDER_SLOW, PROVIDER_SLOW_CODE, refuse, refuseDb } from "../_shared/refusal.ts";
import { guarded, captureSecurityEvent, captureServerError, logServer } from "../_shared/monitoring.ts";
import { PLATFORM_HEADER, VERSION_HEADER } from "../_shared/controls.ts";
import {
  AMOUNT_TOO_BIG_CODE, AMOUNT_TOO_BIG_MESSAGE, AmountTooBig, MONEY_PAUSED_CODE, MONEY_PAUSED_MESSAGE, refusedWhilePaused,
  type Environment, fundSyncStatus, holdSyncStatus, makeProvider, type MoneyProvider, mustSignInAgain, payeeChangeRefusal, readPayee, runCapture, runMoves, UnknownOutcome,
  SIGN_IN_AGAIN_CODE, SIGN_IN_AGAIN_MESSAGE, SIGN_IN_AGAIN_REMOVE_MESSAGE, usesRazorpayKeys,
} from "../_shared/money/index.ts";

/**
 * Plan B money for signed-in people (task 2.21, migration 195). Pay per task: Razorpay Route holds each
 * task's money until the poster approves; TaskDrop never holds a balance. Design:
 * docs/design/plan-b-money/DESIGN.md.
 *
 *   checkout       the poster's payment page for a hired task (one Razorpay Order per hire, re-used)
 *   sync           ask the provider whether that payment arrived (the webhook usually got there first);
 *                  on staging with the simulated provider, `simulate: true` is the test payment itself
 *   payout-setup   a worker's "Get paid": name and UPI or bank, kept in a private table only the server reads (341)
 *   payout-remove  (442) remove those details, unless money still needs them
 *   payout-status  re-read a pending payee account
 *   settle         run a task's waiting release or refund now, so people see it happen (Inngest retries)
 *   fund-checkout  (292) the poster's payment for an invite round: authorised now, collected on accept
 *   fund-sync      (292) ask whether that payment was authorised; simulate: true on staging is the test payment
 *   capture        (292) right after an accept: collect the payment and hold the winner's share now
 *
 * Postgres decides every amount and state; this function only carries out outside calls. The money stop
 * (admin) is enforced in the database: checkout is refused and releases are not claimed while it is on.
 *
 * Secrets: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET (shared with the razorpay function). None for simulated.
 *
 * Speed (full app review F3, F12): the caller check (auth, standing, speed limit), the body, the money switches
 * and the environment are read at the same time, once; a call to the payment company that a person waits on
 * gives up after 7 s (_shared/money/util.ts) and answers PROVIDER_SLOW with retryable: true.
 * Refusals (F15): { ok: false, error: "<plain words>", code: "<WORD>", retryable? } from _shared/refusal.ts.
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-region, " + PLATFORM_HEADER + ", " + VERSION_HEADER,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

type Body = {
  action?: string;
  taskId?: string;
  returnUrl?: string;
  simulate?: boolean;
  name?: string;
  pan?: string;
  method?: string;
  upi?: string;
  accountNumber?: string;
  ifsc?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The answer for a payment company that did not answer in time: nothing was charged, the same tap may be sent again. */
const slow = () => json(refuse(PROVIDER_SLOW, PROVIDER_SLOW_CODE, { retryable: true }), 503);

async function providerFor(admin: SupabaseClient, name: string, environment: Environment): Promise<MoneyProvider | Response> {
  // Current Plan B (taskdrop_account) and Razorpay Plan B (razorpay_route) both call Razorpay with our keys.
  if (usesRazorpayKeys(name)) {
    const keyId = await secret("RAZORPAY_KEY_ID");
    const keySecret = await secret("RAZORPAY_KEY_SECRET");
    if (!keyId || !keySecret) {
      await logServer("error", "money", "Razorpay keys are not configured");
      return json(refuse("Payments are not set up yet. Nothing was charged.", "NOT_CONFIGURED", { extra: { configured: false } }), 503);
    }
    // A live key on staging (or a test key in production) stops everything before Razorpay is called.
    // The environment this request already read: the admin switches are read once (F3).
    const wrongKey = await guardKey(admin, "money", keyId, environment);
    if (wrongKey) return json(refuse(wrongKey.body.error, wrongKey.body.code), wrongKey.status);
    return makeProvider(name, { environment, razorpay: { keyId, keySecret, webhookSecret: "" } });
  }
  try {
    return makeProvider(name, { environment, supabaseUrl: Deno.env.get("SUPABASE_URL") });
  } catch (e) {
    await logServer("error", "money", "provider refused to start", { provider: name, error: e instanceof Error ? e.message : String(e) });
    return json(refuse("Payments are not available right now. Nothing was charged.", "UNAVAILABLE", { retryable: true }), 503);
  }
}

Deno.serve(guarded("money", async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(refuse("POST only", "BAD_REQUEST"), 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  // F3: everything this request needs before its own work, at once. The switches are read once here and the
  // environment is handed to guardKey, so get_app_controls is asked one time per request. A refused caller's
  // switch reads are simply dropped. readEnvironment never throws; the body read is caught here.
  const [caller, body, cfgRead, environment] = await Promise.all([
    checkCaller(admin, req, "money", { bucket: "payments", perMinute: 30 }),
    jsonObject(req).then((b) => b as Body | null).catch(() => null),
    admin.rpc("plan_b_config"),
    readEnvironment(admin, "money"),
  ]);
  if ("refusal" in caller) return json(caller.refusal, caller.status);
  const user = caller.user;
  const userId = user.id;
  if (!body) return json(refuse("Expected a JSON body", "BAD_JSON"), 400);
  if (cfgRead.error) return json(refuse("Payments are not available right now.", "UNAVAILABLE", { retryable: true }), 503);
  const cfg = cfgRead.data as { provider: string; paused: boolean };
  // M1: money paused (launch day, or an emergency stop). Nothing is charged or saved, and no payment company is
  // called, so the pay step never ends in a provider error.
  if (refusedWhilePaused(body.action, cfg.paused)) return json(refuse(MONEY_PAUSED_MESSAGE, MONEY_PAUSED_CODE), 409);

  // ---- Get paid ----------------------------------------------------------------------------
  if (body.action === "payout-setup") {
    // Typing bank details again and again is not a normal flow: 5 a minute is plenty.
    if (!(await withinRate(admin, userId, "payee", 5))) return json(refuse(TOO_FAST, "RATE_LIMITED", { retryable: true }), 429);
    const input = readPayee(userId, body as Record<string, unknown>, { needsPan: cfg.provider === "razorpay_route" });
    if ("error" in input) return json(refuse(input.error, "INVALID"), 400);
    input.email = ownEmail(user.email);
    input.phone = user.phone ? `+${user.phone.replace(/^\+/, "")}` : null;

    // Changing details that already work: not while a customer's payment is open on them (payeeChangeRefusal).
    const [acc, open, collecting] = await Promise.all([
      admin.from("payout_accounts").select("status").eq("user_id", userId).maybeSingle(),
      admin.from("task_holds").select("id").eq("worker_id", userId).eq("status", "awaiting_payment")
        .not("provider_order_id", "is", null).limit(1),
      admin.from("task_funds").select("id").eq("winner_id", userId).eq("status", "capture_asked").limit(1),
    ]);
    const unread = acc.error ?? open.error ?? collecting.error;
    if (unread) {
      await captureServerError(unread, { fn: "money", step: "payout-setup-check" });
      return json(refuse("Could not check your account. Nothing was changed. Please try again.", "UNAVAILABLE", { retryable: true }), 503);
    }
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (mustSignInAgain(acc.data?.status ?? null, freshSignIn(tokenAmr(jwt), Math.floor(Date.now() / 1000)))) {
      return json(refuse(SIGN_IN_AGAIN_MESSAGE, SIGN_IN_AGAIN_CODE), 409);
    }
    const wait = payeeChangeRefusal({
      status: acc.data?.status ?? null, openPayments: open.data?.length ?? 0, collecting: collecting.data?.length ?? 0,
    });
    if (wait) return json(refuse(wait, "PAYMENT_OPEN"), 409);

    const provider = await providerFor(admin, cfg.provider, environment);
    if (provider instanceof Response) return provider;
    let result;
    try {
      result = await provider.setupPayee(input);
    } catch (e) {
      // Only the provider's refusal text goes back; never the details that were typed.
      const unknown = e instanceof UnknownOutcome;
      await logServer(unknown ? "error" : "warn", "money", "payee setup failed", { user_id: userId, provider: provider.name, unknown });
      if (unknown) {
        await captureServerError(e, { fn: "money", step: "payout-setup" });
        // Same details again give the same Idempotency-Key, so a retry re-uses an account Razorpay may have made.
        return json(refuse("The payment company is slow to answer. Nothing was saved. Please try again.", PROVIDER_SLOW_CODE, { retryable: true }), 503);
      }
      return json(refuse(`The payment company said: ${e instanceof Error ? e.message : "no"}`, "PROVIDER_REFUSED"), 400);
    }
    // Current Plan B: TaskDrop pays the worker itself, so the details go to a private table only the server reads
    // (migration 341), before the payee row says they are set up. Never logged, not even in an error.
    if (result.destination) {
      const d = result.destination;
      const saved = await admin.rpc("plan_b_save_destination", {
        p_user: userId, p_method: d.method, p_upi: d.upi ?? null, p_account_number: d.accountNumber ?? null,
        p_ifsc: d.ifsc ?? null, p_name: d.name,
      });
      if (saved.error) {
        await captureServerError(new Error("plan_b_save_destination failed"), { fn: "money", step: "save_destination", code: saved.error.code ?? "" });
        return json(refuse("Could not save your details. Nothing was changed. Please try again.", "SAVE_FAILED", { retryable: true }), 500);
      }
    }
    const { error } = await admin.rpc("plan_b_save_payee", {
      p_user: userId, p_provider: provider.name, p_account_id: result.accountId,
      p_status: result.status, p_method: input.method, p_hint: result.hint, p_note: result.note ?? null,
    });
    if (error) {
      await captureServerError(error, { fn: "money", step: "save_payee" });
      return json(refuse("Saved at the payment company, but not here yet. Please try again.", "SAVE_FAILED", { retryable: true }), 500);
    }
    await logServer("info", "money", "payee account saved", { user_id: userId, provider: provider.name, status: result.status });
    return json({ ok: true, status: result.status, hint: result.hint });
  }

  // Works while money is paused: taking your own details back moves no money.
  if (body.action === "payout-remove") {
    if (!(await withinRate(admin, userId, "payee", 5))) return json(refuse(TOO_FAST, "RATE_LIMITED", { retryable: true }), 429);
    // Always a fresh sign-in: adding new details after a removal counts as a first set-up, which needs none.
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!freshSignIn(tokenAmr(jwt), Math.floor(Date.now() / 1000))) {
      return json(refuse(SIGN_IN_AGAIN_REMOVE_MESSAGE, SIGN_IN_AGAIN_CODE), 409);
    }
    const { data: why, error } = await admin.rpc("plan_b_remove_payee", { p_user: userId });
    if (error) {
      await captureServerError(error, { fn: "money", step: "payout-remove" });
      return json(refuse("Could not remove your details. Nothing was changed. Please try again.", "SAVE_FAILED", { retryable: true }), 500);
    }
    if (typeof why === "string") return json(refuse(why, "PAYMENT_OPEN"), 409);
    await logServer("info", "money", "payee details removed", { user_id: userId });
    return json({ ok: true });
  }

  if (body.action === "payout-status") {
    const { data: acc } = await admin.from("payout_accounts").select("provider, provider_account_id, status, method_hint")
      .eq("user_id", userId).maybeSingle();
    if (!acc) return json({ status: null });
    if (acc.status !== "pending") return json({ status: acc.status, hint: acc.method_hint });
    const provider = await providerFor(admin, acc.provider, environment);
    if (provider instanceof Response) return json({ status: acc.status, hint: acc.method_hint });
    try {
      const s = await provider.payeeStatus(acc.provider_account_id);
      if (s.status !== acc.status) {
        await admin.rpc("plan_b_payee_status", { p_provider: acc.provider, p_account_id: acc.provider_account_id, p_status: s.status, p_note: s.note ?? null });
      }
      return json({ status: s.status, hint: acc.method_hint });
    } catch {
      return json({ status: acc.status, hint: acc.method_hint });
    }
  }

  // Everything below is about one task.
  if (!body.taskId || !UUID.test(body.taskId)) return json(refuse("Which task is this for?", "BAD_REQUEST"), 400);
  const taskId = body.taskId;

  // ---- checkout ----------------------------------------------------------------------------
  if (body.action === "checkout") {
    const { data: terms, error: termsErr } = await admin.rpc("plan_b_checkout_terms", { p_task_id: taskId, p_user: userId });
    if (termsErr) return json(refuseDb(termsErr), 409);
    const t = terms as Record<string, unknown>;
    if (t.status === "held") return json({ ok: true, status: "held" });

    const provider = await providerFor(admin, String(t.provider), environment);
    if (provider instanceof Response) return provider;
    const returnUrl = safeReturnUrl(body.returnUrl, Deno.env.get("ALLOWED_ORIGINS"));
    const ctx = { chargedMinor: Number(t.charged_minor), title: String(t.task_title ?? "TaskDrop task"), returnUrl };

    let orderId = typeof t.provider_order_id === "string" ? t.provider_order_id : null;
    let ref = typeof t.checkout_url === "string" ? t.checkout_url : null;
    if (!orderId || !ref) {
      try {
        const made = await provider.startPayment({
          holdId: String(t.hold_id), taskId, title: ctx.title, chargedMinor: ctx.chargedMinor,
          workerShareMinor: Number(t.worker_share_minor), payeeAccountId: String(t.payee_account_id),
          posterId: userId, posterPhone: user.phone ? `+${user.phone.replace(/^\+/, "")}` : null,
          posterEmail: ownEmail(user.email), returnUrl,
        });
        // The first order kept for this hold wins, so two taps never show two orders to pay.
        const { data: kept, error: keepErr } = await admin.rpc("plan_b_set_order", {
          p_hold_id: String(t.hold_id), p_order_id: made.orderId, p_checkout_url: made.ref,
        });
        if (keepErr) throw new Error(keepErr.message);
        const k = kept as { order_id?: string; checkout_url?: string; status?: string };
        if (k.status !== "awaiting_payment" || !k.order_id) return json(refuse("This hire is no longer waiting for payment.", "NOT_AWAITING_PAYMENT"), 409);
        orderId = k.order_id;
        ref = k.checkout_url ?? made.ref;
      } catch (e) {
        await logServer("error", "money", "could not start the payment", { task_id: taskId, provider: provider.name, error: e instanceof Error ? e.message : String(e) });
        // F12: a slow Razorpay is answered within the app's wait. The order is kept per hold (plan_b_set_order),
        // so a second tap re-uses whichever order was made; an order made after we gave up is simply never paid.
        if (e instanceof UnknownOutcome) return slow();
        // 1.31 E: above the account's most for one payment. Trying again will not help, so say so plainly.
        if (e instanceof AmountTooBig) return json(refuse(AMOUNT_TOO_BIG_MESSAGE, AMOUNT_TOO_BIG_CODE), 422);
        await captureServerError(e, { fn: "money", step: "checkout" });
        return json(refuse("The payment company did not open the payment. Nothing was charged. Please try again.", "PROVIDER_ERROR", { retryable: true }), 502);
      }
    }
    const page = provider.checkoutPage(ref!, { ...ctx, orderId: orderId! });
    return json({
      ok: true, status: "awaiting_payment", holdId: t.hold_id, provider: provider.name,
      chargedMinor: ctx.chargedMinor, workerShareMinor: Number(t.worker_share_minor),
      simulated: provider.name === "simulated", checkout: page,
    });
  }

  // ---- invite rounds (292) ------------------------------------------------------------------
  if (body.action === "fund-checkout") {
    const { data: terms, error: termsErr } = await admin.rpc("plan_b_fund_terms", { p_task_id: taskId, p_user: userId });
    if (termsErr) return json(refuseDb(termsErr), 409);
    const t = terms as Record<string, unknown>;
    if (t.status !== "awaiting_payment") return json({ ok: true, status: t.status });

    const provider = await providerFor(admin, String(t.provider), environment);
    if (provider instanceof Response) return provider;
    const returnUrl = safeReturnUrl(body.returnUrl, Deno.env.get("ALLOWED_ORIGINS"));
    const ctx = { chargedMinor: Number(t.amount_minor), title: String(t.task_title ?? "TaskDrop task"), returnUrl, tag: "fund_order" as const };
    let orderId = typeof t.provider_order_id === "string" ? t.provider_order_id : null;
    let ref = typeof t.checkout_url === "string" ? t.checkout_url : null;
    if (!orderId || !ref) {
      try {
        const made = await provider.startFunding({
          fundId: String(t.fund_id), taskId, title: ctx.title, amountMinor: ctx.chargedMinor,
          acceptMinutes: Number(t.accept_minutes), posterId: userId, returnUrl,
        });
        const { data: kept, error: keepErr } = await admin.rpc("plan_b_set_fund_order", {
          p_fund_id: String(t.fund_id), p_order_id: made.orderId, p_checkout_url: made.ref,
        });
        if (keepErr) throw new Error(keepErr.message);
        const k = kept as { order_id?: string; checkout_url?: string; status?: string };
        if (k.status !== "awaiting_payment" || !k.order_id) return json(refuse("These invites are no longer waiting for payment.", "NOT_AWAITING_PAYMENT"), 409);
        orderId = k.order_id;
        ref = k.checkout_url ?? made.ref;
      } catch (e) {
        await logServer("error", "money", "could not start the invite payment", { task_id: taskId, provider: provider.name, error: e instanceof Error ? e.message : String(e) });
        if (e instanceof UnknownOutcome) return slow();
        if (e instanceof AmountTooBig) return json(refuse(AMOUNT_TOO_BIG_MESSAGE, AMOUNT_TOO_BIG_CODE), 422);
        await captureServerError(e, { fn: "money", step: "fund-checkout" });
        return json(refuse("The payment company did not open the payment. Nothing was charged. Please try again.", "PROVIDER_ERROR", { retryable: true }), 502);
      }
    }
    return json({
      ok: true, status: "awaiting_payment", fundId: t.fund_id, provider: provider.name,
      chargedMinor: ctx.chargedMinor, simulated: provider.name === "simulated",
      checkout: provider.checkoutPage(ref!, { ...ctx, orderId: orderId! }),
    });
  }

  if (body.action === "fund-sync" || body.action === "capture") {
    const { data: fund } = await admin.from("task_funds")
      .select("id, status, provider, poster_id, winner_id, provider_order_id, amount_minor")
      .eq("task_id", taskId).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!fund || (fund.poster_id !== userId && fund.winner_id !== userId)) return json(refuse("No invites found for this task", "NOT_FOUND"), 404);
    const provider = await providerFor(admin, fund.provider, environment);
    if (provider instanceof Response) return body.action === "capture" ? json({ ok: true, status: fund.status, later: true }) : provider;

    if (body.action === "capture") {
      if (fund.status !== "capture_asked") return json({ ok: true, status: fund.status });
      try {
        const o = await runCapture(admin, provider, fund.id);
        await logServer("info", "money", "capture ran", { task_id: taskId, done: o.done });
        if (o.done === "held" && o.note) {
          await captureServerError(new Error("invite extra refund refused"), { fn: "money", step: "capture_extra", record: String(fund.id) });
        }
      } catch (e) {
        // The hourly money-moves run retries; the person needs no error here.
        await captureServerError(e, { fn: "money", step: "capture", record: String(fund.id) });
      }
      const { data: after } = await admin.from("task_funds").select("status").eq("id", fund.id).maybeSingle();
      return json({ ok: true, status: after?.status ?? fund.status });
    }

    if (fund.poster_id !== userId) return json(refuse("Only the poster pays for a task", "FORBIDDEN"), 403);
    if (fund.status !== "awaiting_payment" || !fund.provider_order_id) return json({ ok: true, status: fund.status });
    let auth: { authorized: boolean; paymentId?: string | null; amountMinor?: number | null };
    if (provider.name === "simulated") {
      if (!body.simulate) return json({ ok: true, status: fund.status });
      auth = { authorized: true, paymentId: `simpay_${fund.id}`, amountMinor: Number(fund.amount_minor) };
    } else {
      try {
        auth = await provider.readAuthorization(fund.provider_order_id);
      } catch (e) {
        await logServer("warn", "money", "could not read the invite payment", { task_id: taskId, error: e instanceof Error ? e.message : String(e) });
        return json({ ok: true, status: fund.status, checked: false });
      }
    }
    if (!auth.authorized) return json({ ok: true, status: fund.status });
    const { data: res, error } = await admin.rpc("plan_b_fund_authorized", {
      p_order_id: fund.provider_order_id, p_payment_id: auth.paymentId ?? null, p_amount_minor: auth.amountMinor ?? null,
    });
    if (error) {
      await captureServerError(error, { fn: "money", step: "fund_authorized" });
      return json(refuse("Paid, but not recorded yet. It will be, shortly.", "RECORD_PENDING", { retryable: true }), 500);
    }
    if (res === "amount_mismatch") {
      await logServer("error", "money", "invite payment differs from the round, kept for staff", { task_id: taskId });
      await captureSecurityEvent("amount_mismatch", "money", String(taskId));
    }
    // 'already' is not "the invites went out": read the round again (a wrong amount also sets its payment).
    const after = res === "already"
      ? (await admin.from("task_funds").select("status, note").eq("id", fund.id).maybeSingle()).data
      : null;
    return json({ ok: true, status: fundSyncStatus(res, after) });
  }

  // Both the sync and the settle actions read the task's newest hold with the service role.
  const { data: hold } = await admin.from("task_holds")
    .select("id, status, provider, poster_id, worker_id, provider_order_id, charged_minor, note")
    .eq("task_id", taskId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!hold || (hold.poster_id !== userId && hold.worker_id !== userId)) return json(refuse("No payment found for this task", "NOT_FOUND"), 404);

  // ---- sync --------------------------------------------------------------------------------
  if (body.action === "sync") {
    if (hold.poster_id !== userId) return json(refuse("Only the poster pays for a task", "FORBIDDEN"), 403);
    if (hold.status !== "awaiting_payment" || !hold.provider_order_id) return json({ ok: true, status: hold.status });
    const provider = await providerFor(admin, hold.provider, environment);
    if (provider instanceof Response) return provider;

    let paid: { paid: boolean; paymentId?: string | null; transferId?: string | null; amountMinor?: number | null };
    if (provider.name === "simulated") {
      // The test payment: only on staging (makeProvider refuses elsewhere) and only when asked for.
      if (!body.simulate) return json({ ok: true, status: hold.status });
      paid = { paid: true, paymentId: `simpay_${hold.id}`, transferId: `simtr_${hold.id}`, amountMinor: Number(hold.charged_minor) };
    } else {
      try {
        paid = await provider.readPayment(hold.provider_order_id);
      } catch (e) {
        await logServer("warn", "money", "could not read the payment", { task_id: taskId, error: e instanceof Error ? e.message : String(e) });
        return json({ ok: true, status: hold.status, checked: false });
      }
    }
    if (!paid.paid) return json({ ok: true, status: hold.status });
    const { data: res, error } = await admin.rpc("plan_b_mark_paid", {
      p_order_id: hold.provider_order_id, p_payment_id: paid.paymentId ?? null,
      p_transfer_id: paid.transferId ?? null, p_amount_minor: paid.amountMinor ?? null,
    });
    if (error) {
      await captureServerError(error, { fn: "money", step: "mark_paid" });
      return json(refuse("Paid, but not recorded yet. It will be, shortly.", "RECORD_PENDING", { retryable: true }), 500);
    }
    if (res === "amount_mismatch") {
      // The hold stays awaiting_payment, so the app keeps polling: alert staff the first time only.
      if (String(hold.note ?? "").startsWith("amount_mismatch")) return json({ ok: true, status: "amount_mismatch" });
      await logServer("error", "money", "paid amount differs from the hold, kept for staff", { task_id: taskId });
      await captureSecurityEvent("amount_mismatch", "money", String(taskId));
    }
    if (res === "refund") {
      // Paid for a hire that had ended: send it straight back.
      await runMoves(admin, provider, hold.id).catch((e) => captureServerError(e, { fn: "money", step: "late_refund", record: String(hold.id) }));
    }
    // 'already' is not "held": the webhook may have got there first and found the hire ended (sent back) or
    // the amount wrong (kept for staff). Read the hold again and say what it is.
    const after = res === "already"
      ? (await admin.from("task_holds").select("status, note, failed_from").eq("id", hold.id).maybeSingle()).data
      : null;
    return json({ ok: true, status: holdSyncStatus(res, after) });
  }

  // ---- settle ------------------------------------------------------------------------------
  if (body.action === "settle") {
    if (!["release_asked", "refund_asked", "split_asked"].includes(hold.status)) return json({ ok: true, status: hold.status });
    const provider = await providerFor(admin, hold.provider, environment);
    if (provider instanceof Response) return json({ ok: true, status: hold.status, later: true });
    try {
      const outcomes = await runMoves(admin, provider, hold.id);
      const last = outcomes[outcomes.length - 1];
      await logServer("info", "money", "settle ran", { task_id: taskId, done: last?.done ?? "nothing" });
    } catch (e) {
      // Inngest's money-moves job retries every 10 minutes; the person needs no error here.
      await captureServerError(e, { fn: "money", step: "settle" });
    }
    const { data: after } = await admin.from("task_holds").select("status").eq("id", hold.id).maybeSingle();
    return json({ ok: true, status: after?.status ?? hold.status });
  }

  return json(refuse("Unknown action", "BAD_REQUEST"), 400);
}));
