import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.116.0";
import { secret } from "../_shared/secrets.ts";
import { gatewayHeaders } from "../_shared/gateway.ts";
import { guardKey } from "../_shared/keyGuard.ts";
import { safeReturnUrl } from "../_shared/returnUrl.ts";
import { outsideCall } from "../_shared/timeouts.ts";
import { checkCaller } from "../_shared/caller.ts";
import { inRefusalShape, refuseDb } from "../_shared/refusal.ts";
import { isDuplicateReference, linkReference } from "../_shared/linkReference.ts";
import { guarded, captureSecurityEvent, captureServerError, logServer } from "../_shared/monitoring.ts";
import { paidAmountMatches } from "../_shared/paymentAmount.ts";
import { AMOUNT_TOO_BIG_CODE, AMOUNT_TOO_BIG_MESSAGE, isAmountTooBigAnswer, topupRefusal } from "../_shared/money/index.ts";
import { PLATFORM_HEADER, VERSION_HEADER, parseControls, readClient, featureOffMessage } from "../_shared/controls.ts";

/**
 * Razorpay money-in for TaskDrop.
 *
 *   create-link -> opens a Razorpay Payment Link for either funding a task's
 *                  escrow or topping the wallet up, and records it in payments.
 *   sync        -> re-reads the link from Razorpay and settles our side:
 *                  a paid top-up becomes task credits (never withdrawable).
 *   refund-escrow -> sends a cancelled task's escrow back to the poster.
 *                  How much is owed is decided in Postgres, never by the
 *                  caller, and the refund is written down only after Razorpay
 *                  has accepted it.
 *   refund-promotion -> staff only: sends the unused part of a promotion staff
 *                  stopped back to the advertiser's payment (migration 257).
 *                  Since 309 (owner, 3 Dec: promotion money never comes
 *                  back) a stop owes nothing, so this only sends a refund
 *                  owed by a stop made before 309.
 *
 * Payment Links are used deliberately: the same flow works in the browser and
 * in Expo Go, with no native SDK or custom dev build.
 *
 * Needs RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET set as function secrets.
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-region, " + PLATFORM_HEADER + ", " + VERSION_HEADER,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Every refusal leaves in one shape: { ok: false, error, code, retryable? } (full app review F15).
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(inRefusalShape(body, status)), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });

const RZP = "https://api.razorpay.com/v1";

function rzpHeaders(id: string, key: string) {
  return {
    Authorization: `Basic ${btoa(`${id}:${key}`)}`,
    "Content-Type": "application/json",
  };
}

/**
 * Ask the database to fund the task behind a paid escrow payment. fund_task_from_payment does nothing if the task is
 * already funded, so this is safe to call from the webhook, from sync and again later (task 2.14, B16).
 */
async function fundTask(admin: ReturnType<typeof createClient>, paymentId: string, taskId: string): Promise<void> {
  const { error } = await admin.rpc("fund_task_from_payment", { p_payment_id: paymentId });
  if (error) {
    await logServer("error", "razorpay", "paid but could not fund task", { payment_id: paymentId, task_id: taskId, error: error.message });
    await captureServerError(error, { fn: "razorpay", step: "fund_task" });
  }
}

/** Credit a paid top-up. credit_topup is idempotent per payment (it checks credited_at under a row lock). */
async function creditTopup(admin: ReturnType<typeof createClient>, paymentId: string, step: string): Promise<void> {
  const { error } = await admin.rpc("credit_topup", { p_payment_id: paymentId });
  if (error) {
    await logServer("error", "razorpay", "paid but could not credit top-up", { payment_id: paymentId, error: error.message });
    await captureServerError(error, { fn: "razorpay", step });
  }
}

/** Switch on the campaign a paid promotion payment was for (migration 177). Idempotent in the database. */
async function activatePromotion(admin: ReturnType<typeof createClient>, paymentId: string, step: string): Promise<void> {
  const { error } = await admin.rpc("activate_promotion_from_payment", { p_payment_id: paymentId });
  if (error) {
    await logServer("error", "razorpay", "paid but could not switch on the promotion", { payment_id: paymentId, error: error.message });
    await captureServerError(error, { fn: "razorpay", step });
  }
}

/** Whether the task behind a payment is actually funded right now. */
async function taskIsFunded(
  admin: ReturnType<typeof createClient>,
  taskId: string | null,
): Promise<boolean> {
  if (!taskId) return false;
  const { data } = await admin.from("tasks").select("funded_at").eq("id", taskId).maybeSingle();
  return Boolean(data?.funded_at);
}

Deno.serve(guarded("razorpay", async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const RZP_ID = await secret("RAZORPAY_KEY_ID");
  const RZP_SECRET = await secret("RAZORPAY_KEY_SECRET");
  if (!RZP_ID || !RZP_SECRET) {
    await logServer("error", "razorpay", "Razorpay keys are not configured");
    return json(
      {
        error:
          "Razorpay is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET as Edge Function secrets, or store them in Vault.",
        configured: false,
      },
      503,
    );
  }

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");

  // F3: the key check, the caller check and the body are read at the same time instead of one after another.
  //   - A live key in staging (or a test key in production) stops every action here before anything is sent to
  //     Razorpay or written down: nothing below runs until all three are back.
  //   - The caller: who (auth), standing (a suspended or deleted person's token still checks out for up to an hour,
  //     task 2.14 H46) and the speed limit (30 a minute: far above an honest payment flow, task 2.13 part A).
  const [wrongKey, caller, parsed] = await Promise.all([
    guardKey(admin, "razorpay", RZP_ID),
    checkCaller(admin, req, "razorpay", { bucket: "payments", perMinute: 30 }),
    req.json().then((b) => (b && typeof b === "object" && !Array.isArray(b) ? b : null)).catch(() => null),
  ]);
  if (wrongKey) return json(wrongKey.body, wrongKey.status);
  if ("refusal" in caller) return json(caller.refusal, caller.status);
  const userId = caller.user.id;

  let body: {
    action?: string;
    purpose?: "escrow" | "topup" | "promotion";
    amountMinor?: number;
    taskId?: string | null;
    promotionId?: string;
    paymentId?: string;
    returnUrl?: string;
  };
  if (!parsed) return json({ error: "Expected a JSON body", code: "BAD_JSON" }, 400);
  body = parsed as typeof body;

  // ---- create-link --------------------------------------------------------
  if (body.action === "create-link") {
    const purpose = body.purpose === "topup" ? "topup" : body.purpose === "promotion" ? "promotion" : "escrow";
    // Which task the payment row is tied to. A promotion takes it from the campaign, not from the caller.
    let paymentTaskId: string | null = body.taskId ?? null;
    // The campaign a promotion link is for, kept on the payment so the webhook can switch it on (migration 177).
    let paymentPromotionId: string | null = null;

    // "Pause all money" (admin, migration 195) stops new payments here too (B1, migration 256): no new link
    // for a top-up, a promotion or a task. A payment already made is still booked by the webhook.
    const { data: pausedRow } = await admin.from("settings").select("value").eq("key", "money_paused").maybeSingle();
    if (pausedRow?.value === true) {
      return json({ error: "Payments are paused for a few minutes. Nothing was charged. Please try again soon.", code: "MONEY_PAUSED" }, 409);
    }

    // The admin panel's "top-ups" switch (migration 092), decided here: the
    // money comes in through this function, not the api one. If the switches
    // cannot be read the top-up goes ahead.
    if (purpose === "topup") {
      // Plan B has no wallet: credit_topup does nothing under plan_b, so a top-up paid now would be collected
      // and never credited. The app hides Add money under Plan B, but an old app, or a Wallet tab that could not
      // read the money flow and fell back to the wallet look, can still ask. The server decides. If the flow
      // cannot be read, no link is opened: nothing is charged.
      const { data: flowRow, error: flowErr } = await admin.from("settings").select("value").eq("key", "money_flow").maybeSingle();
      if (flowErr) return json({ error: "Payments are not available right now. Nothing was charged." }, 503);
      const closed = topupRefusal(flowRow?.value);
      if (closed) return json({ error: closed, code: "PLAN_B" }, 409);

      const client = readClient(req.headers);
      const { data: cfg } = await admin.rpc("get_app_controls", { p_platform: client.platform, p_version: client.appVersion });
      const controls = parseControls(cfg);
      if (controls && !controls.topups) return json({ error: featureOffMessage("topups"), code: "FEATURE_OFF" }, 403);
    }

    let amount = Math.round(Number(body.amountMinor ?? 0));

    // Escrow is priced here, from the assignment, and the number the client
    // sent is discarded.
    //
    // It used to be trusted, and the client worked it out as
    // Math.round(quote * 1.03) in float while lock_bid worked it out as
    // round(quote * 1.03) in numeric. Those agree almost always -- and when
    // they did not, the payment came in a paisa short, fund_task refused it,
    // and the task stayed unfunded with the money collected. One number, one
    // place, and that whole class of bug is gone.
    if (purpose === "escrow") {
      if (!body.taskId) return json({ error: "Which task is this for?" }, 400);

      const { data: task, error: taskErr } = await admin
        .from("tasks")
        .select("id, poster_id, status, funded_at")
        .eq("id", body.taskId)
        .maybeSingle();
      if (taskErr) return json(refuseDb(taskErr), 500);
      if (!task) return json({ error: "That task no longer exists" }, 404);
      if (task.poster_id !== userId) return json({ error: "Only the poster funds a task" }, 403);
      if (task.funded_at) {
        return json({ error: "This task is already funded", alreadyFunded: true }, 409);
      }

      // Plan B (migration 195): a hire made under pay-per-task is paid at Razorpay checkout through the
      // money function, with the worker's share held for them. A Payment Link here would fund it outside
      // that hold, so it is refused.
      const { data: planBHold } = await admin
        .from("task_holds")
        .select("id")
        .eq("task_id", task.id)
        .in("status", ["awaiting_payment", "held"])
        .limit(1)
        .maybeSingle();
      if (planBHold) {
        return json({ error: "Pay for this task at checkout.", code: "PLAN_B" }, 409);
      }

      const { data: assignment } = await admin
        .from("assignments")
        .select("escrow_minor")
        .eq("task_id", task.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!assignment?.escrow_minor) {
        return json({ error: "No quote has been locked on this task yet" }, 400);
      }
      amount = Number(assignment.escrow_minor);

      // A double tap on a slow network used to open two links for one job, and paying both charged twice (task 2.14,
      // B17). If this poster already has an unpaid link for this task and this amount, from the last day, hand that
      // one back. (Razorpay links made here carry no expiry of their own, so the day is our own limit on reuse.)
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { data: open } = await admin
        .from("payments")
        .select("id, link_url, amount_minor")
        .eq("user_id", userId)
        .eq("task_id", task.id)
        .eq("purpose", "escrow")
        .eq("status", "created")
        .eq("amount_minor", amount)
        .not("link_url", "is", null)
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (open?.link_url) {
        return json({ ok: true, paymentId: open.id, url: open.link_url, amountMinor: amount, reused: true });
      }
    }

    // A promotion is priced from the campaign row start_promotion wrote, like
    // escrow is priced from the assignment: the number the client sent is discarded.
    if (purpose === "promotion") {
      if (!body.promotionId) return json({ error: "Which campaign is this for?" }, 400);
      const { data: promo, error: promoErr } = await admin
        .from("task_promotions")
        .select("id, user_id, task_id, status, amount_minor")
        .eq("id", body.promotionId)
        .maybeSingle();
      if (promoErr) return json(refuseDb(promoErr), 500);
      if (!promo) return json({ error: "That campaign no longer exists" }, 404);
      if (promo.user_id !== userId) return json({ error: "That is not your campaign" }, 403);
      if (promo.status !== "pending") return json({ error: "That campaign is no longer waiting for payment" }, 409);
      amount = Number(promo.amount_minor);
      paymentTaskId = promo.task_id;
      paymentPromotionId = promo.id;
    }

    if (!Number.isFinite(amount) || amount <= 0) return json({ error: "Invalid amount" }, 400);

    const description =
      purpose === "escrow" ? "TaskDrop escrow funding" : purpose === "promotion" ? "TaskDrop promotion" : "TaskDrop wallet top-up";

    // F11: a top-up or promotion link asked for again within a few minutes is handed back, as escrow's is above.
    if (purpose !== "escrow") {
      const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      let q = admin.from("payments").select("id, link_url").eq("user_id", userId).eq("purpose", purpose)
        .eq("status", "created").eq("amount_minor", amount).not("link_url", "is", null).gte("created_at", since);
      q = paymentPromotionId ? q.eq("promotion_id", paymentPromotionId) : q.is("task_id", null);
      const { data: open } = await q.order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (open?.link_url) return json({ ok: true, paymentId: open.id, url: open.link_url, amountMinor: amount, reused: true });
    }

    // F11: the same request within the minute carries the same reference, so Razorpay makes one link however
    // often it is asked (a double tap, a retry after a slow answer). See _shared/linkReference.ts.
    const referenceId = await linkReference({
      userId, purpose, taskId: paymentTaskId, promotionId: paymentPromotionId, amountMinor: amount, at: new Date(),
    });
    const slowAnswer = () =>
      json({ error: "Payments are slow to answer. Nothing was charged. Please try again.", code: "PROVIDER_SLOW", retryable: true }, 503);

    // Only TaskDrop's own websites may be the return address (task 2.13 part C): anything else is dropped.
    const returnTo = safeReturnUrl(body.returnUrl, Deno.env.get("ALLOWED_ORIGINS"));
    let res: Response;
    try {
      res = await fetch(`${RZP}/payment_links`, {
      method: "POST",
      headers: rzpHeaders(RZP_ID, RZP_SECRET),
      signal: outsideCall(),
      body: JSON.stringify({
        amount,
        currency: "INR",
        description,
        reference_id: referenceId,
        notify: { sms: false, email: false },
        reminder_enable: false,
        // Ask for UPI explicitly, first, alongside the rest. Checkout otherwise
        // falls back to the account's defaults, which left UPI off the list.
        // (UPI must also be enabled for the account in the Razorpay dashboard.)
        options: {
          checkout: {
            method: { upi: "1", card: "1", netbanking: "1", wallet: "1" },
            config: {
              display: {
                blocks: {
                  upi: { name: "Pay with UPI", instruments: [{ method: "upi" }] },
                },
                sequence: ["block.upi"],
                preferences: { show_default_blocks: true },
              },
            },
          },
        },
        ...(returnTo ? { callback_url: returnTo, callback_method: "get" } : {}),
      }),
      });
    } catch (e) {
      // Timed out or never reached Razorpay. A link may still have been made: the next tap in this minute finds it.
      await logServer("warn", "razorpay", "payment link call did not answer", { purpose, user_id: userId, error: e instanceof Error ? e.message : String(e) });
      return slowAnswer();
    }
    let link = await res.json().catch(() => ({}));
    if (!res.ok && isDuplicateReference(res.status, link)) {
      // Asked again within the minute: Razorpay already made this link. Fetch it and carry on with it.
      try {
        const again = await fetch(`${RZP}/payment_links?reference_id=${encodeURIComponent(referenceId)}`, {
          headers: rzpHeaders(RZP_ID, RZP_SECRET), signal: outsideCall(),
        });
        const found = again.ok ? ((await again.json()) as { payment_links?: Array<Record<string, unknown>> }).payment_links?.[0] : null;
        // Only ever this caller's own link: the reference is a hash of their id, and it must match what came back.
        if (!found?.id || !found.short_url || found.reference_id !== referenceId) return slowAnswer();
        const { data: kept } = await admin.from("payments").select("id, link_url, status").eq("provider_ref", String(found.id)).maybeSingle();
        if (kept?.link_url) return json({ ok: true, paymentId: kept.id, url: kept.link_url, amountMinor: amount, reused: true });
        link = found;
        res = new Response(null, { status: 200 });
      } catch {
        return slowAnswer();
      }
    }
    if (!res.ok) {
      await logServer("error", "razorpay", "Razorpay rejected the payment link", { purpose, task_id: body.taskId ?? null, http_status: res.status, reason: link?.error?.description ?? null, user_id: userId });
      // The provider's own words (a test-mode limit, a bank error) never reach the person; the log above keeps them.
      // 1.31 E: above the account's most for one payment, "try again" would never work, so say what to do instead.
      if (isAmountTooBigAnswer(res.status, link)) return json({ error: AMOUNT_TOO_BIG_MESSAGE, code: AMOUNT_TOO_BIG_CODE }, 422);
      return json({ error: res.status === 429 ? "Payments are busy right now. Nothing was charged. Please try again in a few minutes." : "We could not start the payment. Nothing was charged. Please try again." }, 502);
    }

    const { data: row, error } = await admin
      .from("payments")
      .insert({
        user_id: userId,
        task_id: paymentTaskId,
        purpose,
        amount_minor: amount,
        provider_ref: link.id,
        link_url: link.short_url,
        // Only promotion rows carry it, so escrow and top-up inserts never depend on the new column.
        ...(paymentPromotionId ? { promotion_id: paymentPromotionId } : {}),
      })
      .select()
      .single();
    if (error && error.code === "23505") {
      // Two taps at once: the other one saved this same link first (provider_ref is unique). Hand that row back.
      const { data: kept } = await admin.from("payments").select("id, link_url").eq("provider_ref", link.id).maybeSingle();
      if (kept?.link_url) return json({ ok: true, paymentId: kept.id, url: kept.link_url, amountMinor: amount, reused: true });
    }
    if (error) {
      const errorId = crypto.randomUUID().slice(0, 8);
      await logServer("error", "razorpay", "link created but payment row not saved", { link_id: link.id, purpose, error: error.message, user_id: userId, error_id: errorId });
      return json({ error: `Something went wrong. Please try again. (ref ${errorId})` }, 500);
    }
    await logServer("info", "razorpay", "payment link created", { payment_id: row.id, purpose, task_id: body.taskId ?? null, amount_minor: amount, user_id: userId });

    // The amount is echoed back because the caller no longer decides it.
    return json({ ok: true, paymentId: row.id, url: link.short_url, amountMinor: amount });
  }

  // ---- sync ---------------------------------------------------------------
  if (body.action === "sync") {
    const { data: row, error } = await admin
      .from("payments")
      .select("*")
      .eq("id", body.paymentId ?? "")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) {
      const errorId = crypto.randomUUID().slice(0, 8);
      await logServer("error", "razorpay", "could not read payment for sync", { payment_id: body.paymentId ?? null, error: error.message, user_id: userId, error_id: errorId });
      return json({ error: `Something went wrong. Please try again. (ref ${errorId})` }, 500);
    }
    if (!row) return json({ error: "Payment not found" }, 404);
    if (row.status === "paid") {
      // Paid but the task is not funded: the first attempt could not finish and nothing else retries it, so try
      // again now (task 2.14, B16). Safe if it is already funded: the database function does nothing then.
      let funded = await taskIsFunded(admin, row.task_id);
      if (!funded && row.purpose === "escrow" && row.task_id) {
        await fundTask(admin, row.id, row.task_id);
        funded = await taskIsFunded(admin, row.task_id);
      }
      // A top-up whose credit failed the first time (W5), and a paid promotion not yet running (W1):
      // both database functions are safe to ask again.
      if (row.purpose === "topup" && !row.credited_at) await creditTopup(admin, row.id, "credit_topup_retry");
      if (row.purpose === "promotion") await activatePromotion(admin, row.id, "activate_promotion_retry");
      return json({ ok: true, status: "paid", alreadySettled: true, funded });
    }

    const res = await fetch(`${RZP}/payment_links/${row.provider_ref}`, { headers: rzpHeaders(RZP_ID, RZP_SECRET), signal: outsideCall() });
    const link = await res.json();
    if (!res.ok) {
      await logServer("error", "razorpay", "could not read payment link", { payment_id: row.id, http_status: res.status, reason: link?.error?.description ?? null });
      return json({ error: link?.error?.description ?? "Could not read the payment" }, 502);
    }

    const paid = link.status === "paid";
    const status = paid ? "paid" : link.status === "cancelled" ? "cancelled" : "created";

    // A payment link is not refundable; the payment underneath it is. Grab
    // that id now, while we are already holding the link.
    const payId: string | null = link?.payments?.[0]?.payment_id ?? null;

    // Paid, but not the amount on record: hold it, the same as the webhook does (H76, task 2.18).
    if (paid && !paidAmountMatches(row.amount_minor, link.amount_paid)) {
      if (payId) await admin.from("payments").update({ provider_payment_id: payId }).eq("id", row.id);
      await logServer("error", "razorpay", "paid amount differs from the record, held", { payment_id: row.id, purpose: row.purpose });
      await captureSecurityEvent("amount_mismatch", "razorpay");
      return json({ ok: true, status: row.status, funded: false });
    }

    await admin
      .from("payments")
      .update({
        status,
        paid_at: paid ? new Date().toISOString() : null,
        ...(payId ? { provider_payment_id: payId } : {}),
      })
      .eq("id", row.id);

    // Funding the task here too, so the app does not depend on the webhook
    // having arrived first. fund_task_from_payment is idempotent, so whichever
    // gets there first wins and the other is a no-op.
    if (paid && row.purpose === "escrow" && row.task_id) await fundTask(admin, row.id, row.task_id);

    // A settled top-up becomes task credits: spendable on tasks, never
    // withdrawable. credit_topup is idempotent per payment, so this and the
    // webhook can both call it. Escrow holds are attached to the assignment
    // when the quote is locked, so nothing to move here.
    if (paid && row.purpose === "topup") await creditTopup(admin, row.id, "credit_topup");
    // A settled promotion payment switches its campaign on here too (W1), so it does not depend on the
    // Promote screen still being open. The app's own activate call is then a harmless repeat.
    if (paid && row.purpose === "promotion") await activatePromotion(admin, row.id, "activate_promotion");
    if (paid) await logServer("info", "razorpay", "payment settled by app check", { payment_id: row.id, purpose: row.purpose });

    // Settling the payment and funding the task are two different things, and
    // the screen that asks needs the second one. Reporting only "paid" is how
    // a poster gets told the money is held in escrow while funded_at is still
    // null and the worker cannot start.
    return json({
      ok: true,
      status,
      funded: paid ? await taskIsFunded(admin, row.task_id) : false,
    });
  }

  // ---- refund-escrow ------------------------------------------------------
  if (body.action === "refund-escrow") {
    const taskId = String(body.taskId ?? "");
    if (!taskId) return json({ error: "Which task?" }, 400);

    // Asked as the caller, so the function's own checks apply: it must be
    // their task, it must be cancelled, and it must actually have been funded.
    const asUser = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      {
        auth: { persistSession: false },
        global: { headers: { Authorization: `Bearer ${jwt}`, ...(await gatewayHeaders()) } },
      },
    );

    // The poster may refund their own cancelled task. Anyone else is staff, and staff must be money staff with the
    // authenticator code: this function holds the service key, so the table rules never see the person, and the
    // database check is asked as the caller (task 2.14, H35). It runs before anything is read or sent.
    const { data: taskRow, error: taskErr } = await admin.from("tasks").select("poster_id").eq("id", taskId).maybeSingle();
    if (taskErr) return json({ error: "Could not check that task. Try again in a moment." }, 500);
    const byStaff = Boolean(taskRow) && taskRow!.poster_id !== userId;
    if (byStaff) {
      const { error: staffErr } = await asUser.rpc("check_money_staff");
      if (staffErr) {
        await logServer("warn", "razorpay", "refund refused: not money staff", { task_id: taskId, user_id: userId });
        return json(refuseDb(staffErr), 403);
      }
    }

    const { data: dueRows, error: dueErr } = await asUser.rpc("escrow_refund_due", {
      p_task_id: taskId,
    });
    if (dueErr) return json(refuseDb(dueErr), 400);

    const due = Array.isArray(dueRows) ? dueRows[0] : dueRows;
    if (!due?.payment_id || Number(due?.due_minor ?? 0) <= 0) {
      return json({ ok: true, refundedMinor: 0, reason: due?.reason ?? "Nothing to refund" });
    }

    // The poster's button and the admin panel can both ask at the same moment.
    // Claim the payment first, then re-read what is owed: a second caller
    // either finds the claim taken or sees the first refund already recorded,
    // so the same money is never sent back twice (migration 062).
    const { data: claimed, error: claimErr } = await admin.rpc("claim_escrow_refund", {
      p_payment_id: due.payment_id,
    });
    if (claimErr) return json(refuseDb(claimErr), 500);
    if (!claimed) {
      return json({ error: "A refund for this payment is already being sent. Check again in a few minutes." }, 409);
    }
    const releaseClaim = () => admin.rpc("release_escrow_refund_claim", { p_payment_id: due.payment_id });

    const { data: freshRows, error: freshErr } = await asUser.rpc("escrow_refund_due", {
      p_task_id: taskId,
    });
    const fresh = Array.isArray(freshRows) ? freshRows[0] : freshRows;
    const amount = Number(fresh?.due_minor ?? 0);
    if (freshErr || !fresh?.payment_id || fresh.payment_id !== due.payment_id || amount <= 0) {
      await releaseClaim();
      if (freshErr) return json(refuseDb(freshErr), 400);
      return json({ ok: true, refundedMinor: 0, reason: fresh?.reason ?? "Nothing to refund" });
    }

    // An older payment was recorded before we stored the payment id. Read it
    // off the link rather than making the poster wait for a person.
    let payId: string | null = due.provider_payment_id ?? null;
    if (!payId) {
      const { data: payRow } = await admin
        .from("payments")
        .select("provider_ref")
        .eq("id", due.payment_id)
        .maybeSingle();
      if (payRow?.provider_ref) {
        const lr = await fetch(`${RZP}/payment_links/${payRow.provider_ref}`, {
          headers: rzpHeaders(RZP_ID, RZP_SECRET),
          signal: outsideCall(),
        });
        const linkRow = await lr.json();
        payId = linkRow?.payments?.[0]?.payment_id ?? null;
        if (payId) {
          await admin
            .from("payments")
            .update({ provider_payment_id: payId })
            .eq("id", due.payment_id);
        }
      }
    }
    if (!payId) {
      await releaseClaim();
      await logServer("error", "razorpay", "refund blocked: no Razorpay payment id", { task_id: taskId, payment_id: due.payment_id });
      return json(
        { error: "Could not find the Razorpay payment behind this escrow. Refund it from the dashboard." },
        502,
      );
    }

    const res = await fetch(`${RZP}/payments/${payId}/refund`, {
      method: "POST",
      headers: rzpHeaders(RZP_ID, RZP_SECRET),
      body: JSON.stringify({
        amount,
        speed: "normal",
        notes: { task_id: taskId, reason: "TaskDrop — cancelled task" },
      }),
    });
    const refund = await res.json();
    if (!res.ok) {
      await releaseClaim();
      await logServer("error", "razorpay", "Razorpay refused the refund", { task_id: taskId, payment_id: due.payment_id, amount_minor: amount, http_status: res.status, reason: refund?.error?.description ?? null });
      return json({ error: refund?.error?.description ?? "Razorpay refused the refund" }, 502);
    }

    // Only now is it true. If this write fails the money has still moved, so
    // the failure is loud rather than swallowed.
    const { error: recErr } = await admin.rpc("record_escrow_refund", {
      p_payment_id: due.payment_id,
      p_ref: refund.id ?? null,
      p_amount_minor: amount,
    });
    if (recErr) {
      // The worst case in this file: money has moved and our books do not say so.
      await logServer("error", "razorpay", "REFUND SENT BUT NOT RECORDED", { task_id: taskId, payment_id: due.payment_id, refund_ref: refund.id ?? null, amount_minor: amount, error: recErr.message });
      await captureServerError(new Error(`REFUND SENT BUT NOT RECORDED: ${recErr.message}`), { fn: "razorpay", step: "record_escrow_refund", task_id: String(taskId) }, "fatal");
      // Keep the claim forever so nobody can send it again until a person has
      // recorded this refund by hand and cleared payments.refund_claimed_at.
      await admin.from("payments").update({ refund_claimed_at: "infinity" }).eq("id", due.payment_id);
      return json({ error: "The refund was sent but not recorded. Tell support before retrying." }, 500);
    }
    await releaseClaim();
    await logServer("info", "razorpay", "escrow refunded", { task_id: taskId, payment_id: due.payment_id, amount_minor: amount, refund_ref: refund.id ?? null });

    // A refund a staff member sent leaves a row in the admin audit log, written as that person (task 2.14, H36).
    // The money has already moved, so a failure here is loud but does not turn the answer into an error.
    if (byStaff) {
      const { error: auditErr } = await asUser.rpc("admin_log_event", {
        p_action: "escrow_refund",
        p_target: taskId,
        p_detail: `payment ${due.payment_id}, ${amount} paise, refund ${refund.id ?? "no ref"}`,
      });
      if (auditErr) {
        await logServer("error", "razorpay", "REFUND SENT BUT NOT AUDITED", { task_id: taskId, payment_id: due.payment_id, error: auditErr.message, user_id: userId });
        await captureServerError(new Error(`refund sent but not audited: ${auditErr.message}`), { fn: "razorpay", step: "admin_log_event", task_id: String(taskId) });
      }
    }

    return json({ ok: true, refundedMinor: amount, refundRef: refund.id ?? null });
  }

  // ---- refund-promotion ---------------------------------------------------
  // B11 (migration 257): staff stopped a paid promotion, so the part it had not used goes back the way it
  // was paid, as a partial Razorpay refund of the promotion's Payment Link payment (Plan B holds no balance,
  // so never a wallet credit). How much is owed is decided in Postgres (promotion_refund_due), the payment
  // is claimed first and the amount re-read under the claim, and the refund is written down only after
  // Razorpay accepts it, exactly like refund-escrow. Staff only.
  if (body.action === "refund-promotion") {
    const promotionId = String(body.promotionId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(promotionId)) return json({ error: "Which promotion?" }, 400);

    const asUser = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      {
        auth: { persistSession: false },
        global: { headers: { Authorization: `Bearer ${jwt}`, ...(await gatewayHeaders()) } },
      },
    );
    // Money staff with the authenticator code, asked as the caller (the service key would see no person).
    const { error: staffErr } = await asUser.rpc("check_money_staff");
    if (staffErr) {
      await logServer("warn", "razorpay", "promotion refund refused: not money staff", { promotion_id: promotionId, user_id: userId });
      return json(refuseDb(staffErr), 403);
    }

    const readDue = async () => {
      const { data, error } = await admin.rpc("promotion_refund_due", { p_promotion_id: promotionId });
      const row = (Array.isArray(data) ? data[0] : data) as
        | { payment_id: string | null; provider_payment_id: string | null; provider_ref: string | null; due_minor: number | string; reason: string | null }
        | null;
      return { row, error };
    };

    const first = await readDue();
    if (first.error) return json(refuseDb(first.error), 400);
    if (!first.row?.payment_id || Number(first.row.due_minor ?? 0) <= 0) {
      return json({ ok: true, refundedMinor: 0, reason: first.row?.reason ?? "Nothing to refund" });
    }
    const paymentId = first.row.payment_id;

    const { data: claimed, error: claimErr } = await admin.rpc("claim_escrow_refund", { p_payment_id: paymentId });
    if (claimErr) return json(refuseDb(claimErr), 500);
    if (!claimed) {
      return json({ error: "A refund for this payment is already being sent. Check again in a few minutes." }, 409);
    }
    const releaseClaim = () => admin.rpc("release_escrow_refund_claim", { p_payment_id: paymentId });

    const fresh = await readDue();
    const amount = Number(fresh.row?.due_minor ?? 0);
    if (fresh.error || fresh.row?.payment_id !== paymentId || amount <= 0) {
      await releaseClaim();
      if (fresh.error) return json(refuseDb(fresh.error), 400);
      return json({ ok: true, refundedMinor: 0, reason: fresh.row?.reason ?? "Nothing to refund" });
    }

    // The Razorpay payment id, read off the link when it was not stored at payment time.
    let payId: string | null = fresh.row?.provider_payment_id ?? null;
    if (!payId && fresh.row?.provider_ref) {
      const lr = await fetch(`${RZP}/payment_links/${fresh.row.provider_ref}`, {
        headers: rzpHeaders(RZP_ID, RZP_SECRET),
        signal: outsideCall(),
      });
      const linkRow = await lr.json();
      payId = linkRow?.payments?.[0]?.payment_id ?? null;
      if (payId) await admin.from("payments").update({ provider_payment_id: payId }).eq("id", paymentId);
    }
    if (!payId) {
      await releaseClaim();
      await logServer("error", "razorpay", "promotion refund blocked: no Razorpay payment id", { promotion_id: promotionId, payment_id: paymentId });
      return json({ error: "Could not find the Razorpay payment behind this promotion. Refund it from the dashboard." }, 502);
    }

    const res = await fetch(`${RZP}/payments/${payId}/refund`, {
      method: "POST",
      headers: rzpHeaders(RZP_ID, RZP_SECRET),
      body: JSON.stringify({
        amount,
        speed: "normal",
        notes: { promotion_id: promotionId, reason: "TaskDrop — promotion stopped, unused part" },
      }),
      // No timeout here, as in refund-escrow: giving up early could leave a refund sent but not recorded.
    });
    const refund = await res.json();
    if (!res.ok) {
      await releaseClaim();
      await logServer("error", "razorpay", "Razorpay refused the promotion refund", { promotion_id: promotionId, payment_id: paymentId, amount_minor: amount, http_status: res.status, reason: refund?.error?.description ?? null });
      return json({ error: refund?.error?.description ?? "Razorpay refused the refund" }, 502);
    }

    // Recording it also tells the advertiser and adds their money-record line (trigger, migration 257).
    const { error: recErr } = await admin.rpc("record_escrow_refund", {
      p_payment_id: paymentId,
      p_ref: refund.id ?? null,
      p_amount_minor: amount,
    });
    if (recErr) {
      await logServer("error", "razorpay", "PROMOTION REFUND SENT BUT NOT RECORDED", { promotion_id: promotionId, payment_id: paymentId, refund_ref: refund.id ?? null, amount_minor: amount, error: recErr.message });
      await captureServerError(new Error(`PROMOTION REFUND SENT BUT NOT RECORDED: ${recErr.message}`), { fn: "razorpay", step: "record_escrow_refund", promotion_id: promotionId }, "fatal");
      // Held forever so nobody sends it again until a person records it by hand.
      await admin.from("payments").update({ refund_claimed_at: "infinity" }).eq("id", paymentId);
      return json({ error: "The refund was sent but not recorded. Tell support before retrying." }, 500);
    }
    await releaseClaim();
    await logServer("info", "razorpay", "promotion refunded", { promotion_id: promotionId, payment_id: paymentId, amount_minor: amount, refund_ref: refund.id ?? null });

    const { error: auditErr } = await asUser.rpc("admin_log_event", {
      p_action: "promotion_refund",
      p_target: promotionId,
      p_detail: `payment ${paymentId}, ${amount} paise, refund ${refund.id ?? "no ref"}`,
    });
    if (auditErr) {
      await logServer("error", "razorpay", "PROMOTION REFUND SENT BUT NOT AUDITED", { promotion_id: promotionId, error: auditErr.message, user_id: userId });
    }

    return json({ ok: true, refundedMinor: amount, refundRef: refund.id ?? null });
  }

  return json({ error: "Unknown action" }, 400);
}));
