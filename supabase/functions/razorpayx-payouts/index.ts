import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.116.0";
import { guarded, captureServerError, logServer } from "../_shared/monitoring.ts";
import { guardKey } from "../_shared/keyGuard.ts";
import { secret } from "../_shared/secrets.ts";
import { gatewayHeaders } from "../_shared/gateway.ts";
import { checkCaller } from "../_shared/caller.ts";
import { inRefusalShape, refuseDb } from "../_shared/refusal.ts";
import { balance, giveBack, sendPayout, syncOpen, type XConfig } from "../_shared/razorpayx.ts";

/**
 * Sends workers' withdrawals through RazorpayX Payouts. The rules that keep a
 * withdrawal from being paid twice or lost are in ../_shared/razorpayx.ts and
 * migration 066.
 *
 *   send        { payoutId }  the worker's own withdrawal, straight after
 *                             request_withdrawal (the app calls this).
 *   sync-mine   {}            the worker's open withdrawals: send any never
 *                             sent, re-check any RazorpayX has gone quiet on.
 *                             The app calls it when the Withdraw screen opens.
 *   check-all   {}            admins: the same for everyone ("Check with
 *                             RazorpayX" on the Payouts page). "send-pending"
 *                             is the old name and still works.
 *   give-back   { payoutId }  admins: a withdrawal that never reached
 *                             RazorpayX goes back to the worker's earnings --
 *                             only after RazorpayX confirms it has no payout.
 *   balance     {}            admins: the RazorpayX account balance.
 *
 * settings.payout_method ('manual' by default) decides whether "send" and
 * "sync-mine" do anything; in manual mode an admin pays each withdrawal by hand.
 *
 * Needs RAZORPAYX_ACCOUNT_NUMBER, and RAZORPAYX_KEY_ID / RAZORPAYX_KEY_SECRET
 * (or the Razorpay keys, if RazorpayX is on the same account). Without them it
 * says so and changes nothing: withdrawals wait, and can be paid by hand.
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
// Every refusal leaves in one shape: { ok: false, error, code, retryable? } (full app review F15).
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(inRefusalShape(body, status)), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(guarded("razorpayx-payouts", async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  // F3: the caller check (auth; standing: a suspended or deleted person's token still checks out for up to an hour,
  // task 2.14 H46; the limit: a withdrawal is money, 20 calls a minute is far above honest use, task 2.13 part A)
  // and the body are read together.
  const [caller, parsed] = await Promise.all([
    checkCaller(admin, req, "razorpayx-payouts", { bucket: "payouts", perMinute: 20 }),
    req.json().then((b) => (b && typeof b === "object" && !Array.isArray(b) ? b : null)).catch(() => null),
  ]);
  if ("refusal" in caller) return json(caller.refusal, caller.status);
  const userId = caller.user.id;
  if (!parsed) return json({ error: "Expected a JSON body", code: "BAD_JSON" }, 400);
  const body = parsed as { action?: string; payoutId?: string };

  // The admin role, the payout keys and the payout switch do not depend on each other: read them together.
  const [{ data: adminRow }, account, xKeyId, xKeySecret, keyIdFallback, keySecretFallback, { data: methodRow }] = await Promise.all([
    admin.from("user_roles").select("user_id").eq("user_id", userId).eq("role", "admin").maybeSingle(),
    secret("RAZORPAYX_ACCOUNT_NUMBER"),
    secret("RAZORPAYX_KEY_ID"),
    secret("RAZORPAYX_KEY_SECRET"),
    secret("RAZORPAY_KEY_ID"),
    secret("RAZORPAY_KEY_SECRET"),
    admin.from("settings").select("value").eq("key", "payout_method").maybeSingle(),
  ]);
  const isAdmin = Boolean(adminRow);

  // The staff actions below move company money, so "has the admin role" is not enough: this function holds the
  // service key, so the table rules never see the person. Ask the database as the caller, who must be money staff
  // (full admin or finance) with the authenticator code (task 2.14, H35). Null means allowed; otherwise the refusal.
  const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${jwt}`, ...(await gatewayHeaders()) } },
  });
  const moneyStaffRefusal = async (): Promise<Response | null> => {
    const { error } = await asUser.rpc("check_money_staff");
    if (!error) return null;
    await logServer("warn", "razorpayx-payouts", "staff action refused: not money staff", { action: String(body.action), user_id: userId });
    return json(refuseDb(error), 403);
  };

  const keyId = xKeyId || keyIdFallback;
  const keySecret = xKeySecret || keySecretFallback;
  if (!account || !keyId || !keySecret) {
    // Not an error for the worker: the request stands and can be paid by hand.
    return json({ configured: false, note: "RazorpayX is not set up yet; the withdrawal waits." });
  }
  // A live key in staging (or a test key in production) stops every action here,
  // including the admin's balance and check calls, before anything is sent.
  const wrongKey = await guardKey(admin, "razorpayx-payouts", keyId);
  if (wrongKey) return json(wrongKey.body, wrongKey.status);
  const cfg: XConfig = { account, keyId, keySecret };

  // The admin's switch (Payouts page). Anything but an explicit 'razorpayx' means
  // an admin pays by hand, so nothing is sent on a worker's behalf.
  const method = methodRow?.value === "razorpayx" ? "razorpayx" : "manual";
  if (method === "manual" && (body.action === "send" || body.action === "sync-mine")) {
    return json({ configured: true, method, payouts: [], note: "Payouts are set to manual; an admin pays this withdrawal by hand." });
  }

  switch (body.action) {
    case "send": {
      if (!body.payoutId) return json({ error: "Which withdrawal?" }, 400);
      const { data: p } = await admin.from("payouts").select("user_id").eq("id", body.payoutId).maybeSingle();
      if (!p) return json({ error: "That withdrawal does not exist" }, 404);
      if (p.user_id !== userId && !isAdmin) return json({ error: "That is not your withdrawal" }, 403);
      if (p.user_id !== userId) {
        const refused = await moneyStaffRefusal();
        if (refused) return refused;
      }
      const sent = await sendPayout(admin, cfg, body.payoutId);
      // A payout that is not on its way or paid is one a person may need to look at.
      const fine = sent.status === "paid" || sent.status === "processing";
      await logServer(fine ? "info" : "warn", "razorpayx-payouts", "payout send attempted", {
        payout_id: body.payoutId,
        status: sent.status,
        provider_status: sent.providerStatus,
        note: sent.note ?? null,
        by_admin: isAdmin && p.user_id !== userId,
      });
      return json({ configured: true, ...sent });
    }
    case "sync-mine":
      return json({ configured: true, payouts: await syncOpen(admin, cfg, userId, 10) });
    case "check-all":
    case "send-pending": {
      if (!isAdmin) return json({ error: "Admins only" }, 403);
      const refused = await moneyStaffRefusal();
      if (refused) return refused;
      return json({ configured: true, payouts: await syncOpen(admin, cfg, null, 50) });
    }
    case "give-back": {
      if (!isAdmin) return json({ error: "Admins only" }, 403);
      if (!body.payoutId) return json({ error: "Which withdrawal?" }, 400);
      const refused = await moneyStaffRefusal();
      if (refused) return refused;
      const back = await giveBack(admin, cfg, body.payoutId);
      await logServer("info", "razorpayx-payouts", "admin gave a withdrawal back", { payout_id: body.payoutId, status: back.status, note: back.note ?? null });
      // A give-back by staff leaves a row in the admin audit log, written as that person, with how it ended (task
      // 2.14, H36). A failure to write it is loud but does not change the answer: the money step is already done.
      const { error: auditErr } = await asUser.rpc("admin_log_event", {
        p_action: "payout_give_back",
        p_target: body.payoutId,
        p_detail: `status ${back.status}`,
      });
      if (auditErr) {
        await logServer("error", "razorpayx-payouts", "GIVE-BACK NOT AUDITED", { payout_id: body.payoutId, error: auditErr.message, user_id: userId });
        await captureServerError(new Error(`give-back not audited: ${auditErr.message}`), { fn: "razorpayx-payouts", step: "admin_log_event" });
      }
      return json({ configured: true, ...back });
    }
    case "balance": {
      if (!isAdmin) return json({ error: "Admins only" }, 403);
      const refused = await moneyStaffRefusal();
      if (refused) return refused;
      return json({ configured: true, ...(await balance(cfg)) });
    }
    default:
      return json({ error: "Unknown action" }, 400);
  }
}));
