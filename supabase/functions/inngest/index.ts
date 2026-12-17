import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.116.0";
import { clockSkewFetch } from "../_shared/clockSkewFetch.ts";
import { Inngest } from "npm:inngest@4.23.0";
import { serve } from "npm:inngest@4.23.0/edge";
import { devModeAllowed } from "../_shared/devMode.ts";
import { configFrom as imageKitConfig } from "../_shared/imagekit.ts";
import { guardKey, readEnvironment } from "../_shared/keyGuard.ts";
import { checkPayout, makeProvider, type MoneyProvider, recordPaidBeforeExpiry, runCapture, runMoves, runPayout, type RazorpayXConfig, usesRazorpayKeys } from "../_shared/money/index.ts";
import { captureServerError, logServer } from "../_shared/monitoring.ts";
import { alarmMessage, FORBIDDEN_IN_PRODUCTION, isProductionProject, safetyFindings } from "../_shared/safetyAlarm.ts";
import { secret } from "../_shared/secrets.ts";
import { askProvider, type BriefNumbers, briefMessages, parseBriefNote } from "../_shared/aiCheck.ts";
import { providerFrom } from "../_shared/aiHelper.ts";
import {
  ALERT_EVENTS,
  alertFor,
  personIdFor,
  safeData,
  call,
  chunk,
  compareProviderPayment,
  deadKeys,
  expoReceipts,
  expoSend,
  lockScreenSafe,
  MEDIA_PURGE_BATCH,
  ownFiles,
  purgeMediaBatch,
  runStraySweep,
  type KnownFiles,
  type OutboxRow,
  type ProviderLink,
  type ProviderMismatch,
  type ProviderPayment,
  type PushMessage,
  readTickets,
  readPushReceipts,
  saveAlert,
  sendPush,
  sendPushBatch,
  STORAGE_BATCH,
  toEvents,
  tokensForKeys,
  type WaitingTicket,
  type CronHealth,
  cronHealthReport,
  jobFailure,
} from "./jobs.ts";

/**
 * Inngest, served from a Supabase Edge Function.
 *
 * Inngest calls this URL (https://<ref>.supabase.co/functions/v1/inngest) to
 * run TaskDrop's scheduled and event-driven jobs, step by step, with retries.
 * Every request is verified against INNGEST_SIGNING_KEY by the SDK, which is why
 * config.toml turns the platform's JWT check off for this one function.
 *
 * Postgres decides and Inngest carries out. These functions never compute a
 * price, a fee or a balance: they move events out of the outbox, ask the
 * database to run its own sweeps, and leave messages for the team in
 * admin_alerts. See docs/INNGEST.md.
 *
 * Secrets (supabase secrets set ...):
 *   INNGEST_SIGNING_KEY   verifies that calls really come from Inngest
 *   INNGEST_EVENT_KEY     lets this function send events
 *   INNGEST_DEV           "1" when talking to a local `inngest-cli dev` server
 *   INNGEST_PUSH_RECEIPT_WAIT  only for the retired push-notification function below (default "15m"; tests only)
 *   IMAGEKIT_PUBLIC_KEY, IMAGEKIT_PRIVATE_KEY, IMAGEKIT_URL_ENDPOINT, IMAGEKIT_ENV
 *                         ImageKit, for removing pictures (see docs/MEDIA.md); the media job waits without them
 *   IMAGEKIT_ORPHAN_DRY_RUN  "1" makes the weekly stray-file job count and remove nothing
 */

const dev = Deno.env.get("INNGEST_DEV") === "1";

// Dev mode switches the signature check off, so anyone who can reach this function could run every job. Refuse to
// start that way anywhere but staging or a developer's machine (task 2.14, H50).
if (dev && !devModeAllowed(Deno.env.get("SUPABASE_URL"))) {
  throw new Error("INNGEST_DEV is on, which turns off the signature check. It is only allowed on the staging project or localhost: unset it.");
}

const inngest = new Inngest({
  id: "taskdrop",
  signingKey: Deno.env.get("INNGEST_SIGNING_KEY"),
  eventKey: Deno.env.get("INNGEST_EVENT_KEY"),
  isDev: dev,
  // Edge Functions are short-lived; every step is its own request.
  checkpointing: false,
});

/** The retired push function's wait before asking Expo whether a phone took a push. Only tests change this. */
const receiptWait = Deno.env.get("INNGEST_PUSH_RECEIPT_WAIT") ?? "15m";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  // B97: a gateway clock tick can answer 401 "JWT issued at future"; ask again instead of failing the step.
  { auth: { persistSession: false }, global: { fetch: clockSkewFetch(fetch) } },
);
const rpc = (name: string, args?: Record<string, unknown>) => db.rpc(name, args);

/** After the last retry, tell Sentry (if configured). */
const reportFailure = (job: string) => async ({ error }: { error: unknown }) => {
  await logServer("error", "inngest", "job failed after all retries", {
    job,
    error: error instanceof Error ? error.message : String(error),
  });
  await captureServerError(error, { job });
};

// ---------------------------------------------------------------- the outbox --

/**
 * Re-sends events the fast path (pg_net) did not get through. Runs every
 * fifteen minutes: it is only the backup, the free plan allows 50,000 executions a
 * month for all jobs together (the budget is in docs/INNGEST.md), and the
 * watchdog (pg_cron, migration 201) only worries after 25. The outbox id is the event
 * id, so one that did arrive is dropped as a duplicate rather than run twice.
 *
 * No steps (review H10): a step is one more execution, and a retry of the whole
 * run is safe because a repeated event id is dropped.
 */
const outboxSweeper = inngest.createFunction(
  { id: "outbox-sweeper", triggers: [{ cron: "*/15 * * * *" }], concurrency: 1, onFailure: reportFailure("outbox-sweeper") },
  async () => {
    // Plan 3.5c: Inngest also watches pg_cron (pg_cron's outbox-watchdog watches Inngest), in this same run so
    // it costs no extra one. A failure here never stops the sweep.
    await checkCronHealth();
    const rows = await call<OutboxRow[]>(rpc, "outbox_pending", { p_limit: 200 });
    if (!rows || rows.length === 0) return { forwarded: 0 };

    await inngest.send(toEvents(rows));
    await call<number>(rpc, "outbox_mark_sent", { p_ids: rows.map((r) => r.id) });
    return { forwarded: rows.length };
  },
);

/** Asks the database whether a pg_cron job has stopped; at most once an hour it says to report, and then Sentry hears. */
async function checkCronHealth(): Promise<void> {
  try {
    const report = cronHealthReport(await call<CronHealth | null>(rpc, "cron_health"));
    if (!report) return;
    await logServer("error", "pg_cron", report.message, { jobs: report.jobs.join(","), money: String(report.money) });
    await captureServerError(new Error(report.message), { job: "outbox-sweeper", check: "pg_cron" }, report.money ? "fatal" : "error");
  } catch (e) {
    await logServer("warn", "pg_cron", "cron_health could not be read", { error: e instanceof Error ? e.message : String(e) });
  }
}

/**
 * Plan 3.5c: a pg_cron job failed or stopped. The database already left a team alert
 * (private.report_job_failure); this tells Sentry, `fatal` for a money job so the alert rule
 * from task 2.10 emails the owner. The event holds ids and codes only.
 */
const jobFailureReport = inngest.createFunction(
  { id: "job-failure-report", triggers: [{ event: "taskdrop/job.failed" }], retries: 3, onFailure: reportFailure("job-failure-report") },
  async ({ event }) => {
    const f = jobFailure(event.data);
    if (!f) return { skipped: "not a pg_cron job failure" };
    await logServer("error", "pg_cron", f.message, { job: f.job, sqlstate: f.sqlstate, run: f.runId ?? "" });
    await captureServerError(new Error(f.message), { job: f.job, sqlstate: f.sqlstate, run: f.runId ?? "" }, f.money ? "fatal" : "error");
    return { job: f.job, sqlstate: f.sqlstate, money: f.money };
  },
);

// -------------------------------------------------------------- team alerts --

/** A help request, a failed money move or a dispute becomes a message for the team. */
const teamAlert = inngest.createFunction(
  { id: "team-alert", triggers: ALERT_EVENTS.map((event) => ({ event })), onFailure: reportFailure("team-alert") },
  async ({ event }) => {
    const data = event.data ?? {};
    const personId = personIdFor(event.name, data);
    let who: string | null = null;
    if (personId) {
      const { data: p } = await db.from("profiles").select("display_name").eq("id", personId).maybeSingle();
      who = (p?.display_name as string | null) ?? null;
    }
    const alert = alertFor(event.name, data, who ?? undefined);
    if (!alert) return { skipped: true };
    const id = await saveAlert(rpc, alert, safeData(event.data ?? {}));
    return { alert: id };
  },
);


// --------------------------------------------------- rules and reconciliation --

const RZP = "https://api.razorpay.com/v1";

/**
 * Every night at 2:30 India time: the money checks the database can do alone,
 * then a comparison of the last three days' payments with Razorpay's own
 * payment links. A difference leaves an alert for the team and a row on the
 * Money check page. Never changes money; it only reports.
 */
const nightlyReconcile = inngest.createFunction(
  { id: "nightly-reconcile", triggers: [{ cron: "TZ=Asia/Kolkata 30 2 * * *" }], concurrency: 1, onFailure: reportFailure("nightly-reconcile") },
  async ({ step }) => {
    const internal = await step.run("internal checks", () => call<{ run: string; mismatches: number }>(rpc, "run_reconciliation", { p_days: 3 }));

    const provider = await step.run("compare with Razorpay", async () => {
      const id = await secret("RAZORPAY_KEY_ID");
      const key = await secret("RAZORPAY_KEY_SECRET");
      if (!id || !key) return { skipped: "Razorpay is not configured" };
      // Read-only, but a wrong kind of key is still reported and not used.
      const wrongKey = await guardKey(db, "inngest", id);
      if (wrongKey) return { skipped: wrongKey.body.error };
      const rows = (await call<ProviderPayment[] | null>(rpc, "reconcile_provider_candidates", { p_days: 3 })) ?? [];
      const headers = { Authorization: `Basic ${btoa(`${id}:${key}`)}` };
      const mismatches: ProviderMismatch[] = [];
      let failed = 0;
      for (const p of rows) {
        let res: Response;
        try {
          res = await fetch(`${RZP}/payment_links/${encodeURIComponent(p.provider_ref)}`, {
            headers,
            signal: AbortSignal.timeout(10_000),
          });
        } catch {
          failed++; // a network error or timeout is not a mismatch; the next night looks again
          continue;
        }
        if (res.status === 404) {
          const m = compareProviderPayment(p, null);
          if (m) mismatches.push(m);
        } else if (res.ok) {
          const m = compareProviderPayment(p, (await res.json()) as ProviderLink);
          if (m) mismatches.push(m);
        } else {
          failed++; // a Razorpay hiccup is not a mismatch; the next night looks again
        }
      }
      const run = await call<string>(rpc, "record_provider_reconciliation", { p_checked: rows.length - failed, p_mismatches: mismatches.slice(0, 100) });
      return { run, checked: rows.length - failed, mismatches: mismatches.length, unreachable: failed };
    });
    // A difference also goes to Sentry as a fatal issue, so the alert rule set up in plan task 2.10 emails the owner. The in-app alert
    // above is easy to miss overnight; an email is not. Counts only, never an amount, a name or a payment id.
    const differences = Number(internal?.mismatches ?? 0) + Number((provider as { mismatches?: number }).mismatches ?? 0);
    if (differences > 0) {
      await step.run("tell Sentry", async () => {
        await logServer("error", "nightly-reconcile", "money records do not match", { differences, internal: Number(internal?.mismatches ?? 0) });
        await captureServerError(new Error(`Money check found ${differences} difference(s)`), { fn: "nightly-reconcile", step: "mismatch" }, "fatal");
      });
    }
    return { internal, provider };
  },
);

// ------------------------------------------------------------- push, files, tidy --

/**
 * One notification, to every phone the person has signed in on. Postgres writes
 * the event (the "push through Inngest" switch, supabase/cutover/) and holds the
 * words; this reads them and hands them to Expo.
 *
 * One push is one Inngest execution (app review F1): no steps and no sleep. A
 * failure before Expo has the message repeats the whole run; see sendPush for why
 * it is not sent twice. push-receipts asks Expo about the devices later.
 */
const pushSend = inngest.createFunction(
  { id: "push-send", triggers: [{ event: "taskdrop/notification.created" }], retries: 4, onFailure: reportFailure("push-send") },
  async ({ event }) => {
    const notificationId = String(event.data?.notification_id ?? "");
    if (!notificationId) return { skipped: "no notification" };
    return await sendPush(rpc, fetch, notificationId, (e, stage) => captureServerError(e, { job: "push-send", stage }));
  },
);

/**
 * Task alerts for workers (migration 322): the database picks the workers and writes the bell rows when a task
 * is posted (or at 8 am after quiet hours) and sends one event with every notification id. One run pushes them
 * all, so a task costs one execution, not one per worker (staging is on the Hobby plan).
 */
const taskAlertsPush = inngest.createFunction(
  { id: "task-alerts-push", triggers: [{ event: "taskdrop/task_alerts.ready" }], retries: 3, onFailure: reportFailure("task-alerts-push") },
  async ({ event }) => {
    const raw: unknown = event.data?.notification_ids;
    const ids = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
    if (ids.length === 0) return { skipped: "no notifications" };
    return await sendPushBatch(rpc, fetch, ids, (e, stage) => captureServerError(e, { job: "task-alerts-push", stage }));
  },
);

/**
 * Once an hour, one run for every push: asks Expo whether the phones took the
 * messages and drops devices that are gone. No steps, so it costs one execution.
 */
const pushReceipts = inngest.createFunction(
  { id: "push-receipts", triggers: [{ cron: "52 * * * *" }], concurrency: 1, retries: 2, onFailure: reportFailure("push-receipts") },
  () => readPushReceipts(rpc, fetch),
);

/**
 * Retired (replaced by push-send), kept so that runs it had already started finish
 * as they began: moving them to code without these steps would send their push a
 * second time. No event with this name is ever sent. Remove it once a deploy with
 * this change has been synced for a day.
 */
const pushNotification = inngest.createFunction(
  { id: "push-notification", triggers: [{ event: "taskdrop/notification.created.retired" }], retries: 4, onFailure: reportFailure("push-notification") },
  async ({ event, step }) => {
    const notificationId = String(event.data?.notification_id ?? "");
    const userId = String(event.data?.user_id ?? "");
    if (!notificationId || !userId) return { skipped: "no notification" };

    const sent = await step.run("send", async () => {
      const messages = ((await call<PushMessage[] | null>(rpc, "push_job_load", { p_notification: notificationId })) ?? [])
        .slice(0, 100)
        .map(lockScreenSafe);
      if (messages.length === 0) return { sent: 0, failed: 0, gone: 0, waiting: [] as WaitingTicket[] };
      const tickets = await expoSend(fetch, messages);
      const { waiting, dead, failed } = await readTickets(messages, tickets);
      if (dead.length > 0) {
        try {
          await call<number>(rpc, "push_remove_tokens", { p_tokens: dead });
        } catch (e) {
          // The message is already with Expo; retrying the step would send it twice.
          await captureServerError(e, { job: "push-notification", stage: "remove dead tokens" });
        }
      }
      return { sent: waiting.length, failed, gone: dead.length, waiting };
    });

    if (sent.waiting.length === 0) return { sent: sent.sent, failed: sent.failed, gone: sent.gone };

    // Expo needs a few minutes before it can say whether a phone took the message.
    await step.sleep("let Expo deliver", receiptWait);

    const gone = await step.run("read receipts", async () => {
      const receipts = await expoReceipts(fetch, sent.waiting.map((w) => w.id));
      const keys = deadKeys(sent.waiting, receipts);
      if (keys.length === 0) return 0;
      const tokens = (await call<string[] | null>(rpc, "push_tokens_of", { p_user: userId })) ?? [];
      const dead = await tokensForKeys(tokens, keys);
      if (dead.length > 0) await call<number>(rpc, "push_remove_tokens", { p_tokens: dead });
      return dead.length;
    });
    return { sent: sent.sent, failed: sent.failed, gone: sent.gone + gone };
  },
);

/**
 * A deleted account's leftover files in storage. The api function removes them
 * the moment the account is deleted, once, best effort; this asks the database
 * what is still there and removes it, with retries. It is a no-op when the first
 * attempt got everything.
 */
const accountFiles = inngest.createFunction(
  { id: "account-files", triggers: [{ event: "taskdrop/user.deleted" }], retries: 5, onFailure: reportFailure("account-files") },
  async ({ event, step }) => {
    const userId = String(event.data?.user_id ?? "");
    if (!userId) return { skipped: "no account" };
    const removed = await step.run("remove files", async () => {
      const paths = ownFiles(userId, await call<string[] | null>(rpc, "deleted_account_files", { p_user: userId }));
      for (const batch of chunk(paths, STORAGE_BATCH)) {
        const { error } = await db.storage.from("task-media").remove(batch);
        if (error) throw new Error(`storage remove: ${error.message}`);
      }
      return paths.length;
    });
    // Pictures kept in ImageKit: mark them deleted; media-purge removes them from ImageKit.
    const pictures = await step.run("mark pictures", () => call<number>(rpc, "media_account_deleted", { p_user: userId }));
    return { removed, pictures };
  },
);

/**
 * Pictures that are no longer wanted leave ImageKit. A picture is wanted gone
 * when its upload was never finished (pending for a day), when its owner threw it
 * away, or when its owner's account was deleted; the database marks those
 * deleted, and this removes them, a batch at a time, with retries. Safe to run
 * twice. Waits, without failing, until ImageKit's keys are set.
 */
const mediaPurge = inngest.createFunction(
  { id: "media-purge", triggers: [{ cron: "41 * * * *" }], concurrency: 1, retries: 4, onFailure: reportFailure("media-purge") },
  async () => {
    // No steps (review H10): both calls are safe to repeat, so a retry just does them again.
    const expired = await call<number>(rpc, "media_expire_pending");
    const cfg = await imageKitConfig(secret);
    if (!cfg) return { expired, skipped: "ImageKit is not configured" };
    let purged = 0;
    for (let i = 0; i < 10; i++) {
      const r = await purgeMediaBatch(rpc, cfg, fetch as never);
      purged += r.purged;
      if (!r.more) break;
    }
    return { expired, purged, batch: MEDIA_PURGE_BATCH };
  },
);

/** Asks `media` which of these ImageKit paths / file ids TaskDrop knows (any status). Throws if it cannot tell, so nothing is removed. */
const knownMedia: KnownFiles = async (paths, fileIds) => {
  const out = { paths: new Set<string>(), fileIds: new Set<string>() };
  for (const part of chunk(paths, 100)) {
    const { data, error } = await db.from("media").select("path").in("path", part);
    if (error) throw new Error(`media lookup: ${error.message}`);
    for (const r of data ?? []) out.paths.add(String((r as { path: string }).path));
  }
  for (const part of chunk(fileIds, 100)) {
    const { data, error } = await db.from("media").select("provider_file_id").in("provider_file_id", part);
    if (error) throw new Error(`media lookup: ${error.message}`);
    for (const r of data ?? []) out.fileIds.add(String((r as { provider_file_id: string }).provider_file_id));
  }
  return out;
};

/**
 * Weekly (Sunday 03:30 India time): removes ImageKit files in this deployment's folder that have no `media` row and are
 * over two days old, at most 200 per run (hunt 2, H41; see sweepStrayImageKitFiles). Does nothing, without failing, until
 * ImageKit's keys are set. IMAGEKIT_ORPHAN_DRY_RUN=1 only counts, for a first look.
 */
const strayImageKitFiles = inngest.createFunction(
  { id: "stray-imagekit-files", triggers: [{ cron: "TZ=Asia/Kolkata 30 3 * * 0" }], concurrency: 1, retries: 3, onFailure: reportFailure("stray-imagekit-files") },
  async ({ step }) => {
    const cfg = await imageKitConfig(secret);
    const dryRun = Deno.env.get("IMAGEKIT_ORPHAN_DRY_RUN") === "1";
    return await step.run("remove strays", () => runStraySweep(cfg, fetch as never, knownMedia, { now: new Date(), dryRun }));
  },
);

// Moved to pg_cron (plan 3.5c, migration 200): daily-digest, public-snapshots, sms-pumping-watch and task-reminders;
// (migration 201) outbox-watchdog, which must not run on the system it watches.

/**
 * The production safety alarm (plan task 5.9, holes H1 and H15). Every hour: is any test shortcut on in
 * production (the on-screen sign-in code, the environment left at staging, a test-only function secret, a
 * Razorpay test key)? If so, a `fatal` Sentry event, which the alert rule emails at once. Quiet on staging,
 * where the shortcuts are meant to be on. Reads only; changes nothing.
 */
const safetyAlarm = inngest.createFunction(
  { id: "safety-alarm", triggers: [{ cron: "23 * * * *" }], concurrency: 1, onFailure: reportFailure("safety-alarm") },
  async () => {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    if (!isProductionProject(supabaseUrl)) return { checked: false, reason: "not production" };
    const controls = await call<{ environment?: unknown }>(rpc, "get_app_controls", { p_platform: null, p_version: null });
    const { data: otp, error } = await db.from("settings").select("value").eq("key", "dev_otp_for_all").maybeSingle();
    if (error) throw new Error(`settings unreadable: ${error.message}`);
    const findings = safetyFindings({
      supabaseUrl,
      environment: controls?.environment,
      devOtpForAll: otp?.value,
      env: Object.fromEntries(FORBIDDEN_IN_PRODUCTION.map((name) => [name, Deno.env.get(name)])),
      razorpayKeyIds: { RAZORPAY_KEY_ID: await secret("RAZORPAY_KEY_ID") },
    });
    if (findings.length === 0) return { checked: true, allClear: true };
    const message = alarmMessage(findings);
    await logServer("error", "inngest", message, { job: "safety-alarm", findings: findings.map((f) => f.code).join(",") });
    await captureServerError(new Error(message), { job: "safety-alarm" }, "fatal");
    return { checked: true, allClear: false, findings: findings.map((f) => f.code) };
  },
);

// The people ledger (public.user_sync) is written by the database as each user event enters the outbox
// (migration 275, app review F2); user-created, user-updated and user-deleted are gone.

// Moved to pg_cron (plan 3.5c, migration 199): outbox-prune, crm-rules, overdue-tasks, housekeeping and
// user-sync-repair now run inside the database through private.run_cron_job. See docs/INNGEST.md.

// The three money sweeps (auto-complete-due, settle-cleared-often, settle-finished-campaigns) run on
// pg_cron for good through private.run_cron_job (plan 3.5c, migration 202); INNGEST_MONEY_JOBS is gone.

// ------------------------------------------------------------------ Plan B money (migration 195) --

/** The payment company a hold was made with. Null (and logged) when it cannot run here. */
async function moneyProvider(name: string): Promise<MoneyProvider | null> {
  const environment = await readEnvironment(db, "inngest");
  try {
    if (!usesRazorpayKeys(name)) return makeProvider(name, { environment, supabaseUrl: Deno.env.get("SUPABASE_URL") });
    const keyId = await secret("RAZORPAY_KEY_ID");
    const keySecret = await secret("RAZORPAY_KEY_SECRET");
    if (await guardKey(db, "inngest", keyId, environment)) return null;
    return makeProvider(name, { environment, razorpay: { keyId, keySecret, webhookSecret: "" } });
  } catch (e) {
    await logServer("error", "inngest", "payment provider cannot run", { provider: name, error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/** Run the waiting moves for some holds. Each move claims itself in the database, so overlap is harmless. */
async function settleHolds(ids: string[]): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const { data, error } = await db.from("task_holds").select("id, provider").in("id", ids);
  if (error) throw new Error(`task_holds: ${error.message}`);
  const out: Record<string, string> = {};
  const providers = new Map<string, MoneyProvider | null>();
  for (const h of data ?? []) {
    if (!providers.has(h.provider)) providers.set(h.provider, await moneyProvider(h.provider));
    const provider = providers.get(h.provider);
    if (!provider) { out[h.id] = "provider unavailable"; continue; }
    const moves = await runMoves(db, provider, h.id);
    out[h.id] = moves.map((m) => m.done).join(",");
  }
  return out;
}

/** 292: collect and hold for invite rounds someone accepted. */
async function settleCaptures(ids: string[]): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const { data, error } = await db.from("task_funds").select("id, provider").in("id", ids);
  if (error) throw new Error(`task_funds: ${error.message}`);
  const out: Record<string, string> = {};
  const providers = new Map<string, MoneyProvider | null>();
  for (const f of data ?? []) {
    if (!providers.has(f.provider)) providers.set(f.provider, await moneyProvider(f.provider));
    const provider = providers.get(f.provider);
    if (!provider) { out[f.id] = "provider unavailable"; continue; }
    const o = await runCapture(db, provider, f.id);
    out[f.id] = o.done;
    if (o.done === "refused" || (o.done === "held" && o.note)) {
      await captureServerError(new Error(`An invite capture needs a look (${o.done})`), { job: "money-moves", fund: f.id }, "fatal");
    }
  }
  return out;
}

/** 408: hires whose time to pay is over are checked with the payment company before plan_b_expire_unpaid ends them. */
async function checkBeforeExpiry(): Promise<void> {
  const { data, error } = await db.from("task_holds").select("id, provider, provider_order_id")
    .eq("status", "awaiting_payment").lt("expires_at", new Date().toISOString())
    .not("provider_order_id", "is", null).is("provider_payment_id", null)
    .order("expires_at").limit(20);
  if (error) throw new Error(`task_holds: ${error.message}`);
  if (!data?.length) return;
  const out = await recordPaidBeforeExpiry(db, data, moneyProvider);
  if (out.failed) await logServer("warn", "inngest", "could not check an unpaid hire before ending it", { error: out.failed });
  const n = Object.keys(out.recorded).length;
  if (n) await logServer("warn", "inngest", "a payment was recorded only when its hire was about to end", { holds: n });
}

/**
 * Plan B: every waiting release or refund is sent (approval, auto-complete, cancel, dispute and a
 * staff retry all write a money.move event, which runs this at once); unpaid hires past their time
 * expire. The hourly run is the safety net for anything the event path missed. A release is
 * never claimed while the admin money stop is on; refunds still go. Nothing here decides an amount.
 */
const moneyMoves = inngest.createFunction(
  {
    id: "money-moves",
    triggers: [{ cron: "12 * * * *" }, { event: "taskdrop/money.move" }],
    concurrency: 1,
    retries: 4,
    onFailure: reportFailure("money-moves"),
  },
  async ({ event, step }) => {
    // A cron run has no hold id; a money.move event names one hold.
    const holdId = (event?.data as Record<string, unknown> | undefined)?.hold_id;
    const fundId = (event?.data as Record<string, unknown> | undefined)?.fund_id;
    // One event, one thing: no step, so it costs one execution. Each move claims itself in the database, so a
    // retry of the whole run is as safe as a retry of a step.
    if (typeof fundId === "string") return { captured: await settleCaptures([fundId]) };
    if (typeof holdId === "string") return { moved: await settleHolds([holdId]) };
    // The hourly safety net: one step to look, and more only when something waits (review H10).
    const waiting = await step.run("what waits", async () => {
      await checkBeforeExpiry();
      return {
        expired: await call<number>(rpc, "plan_b_expire_unpaid"),
        due: (await call<string[]>(rpc, "plan_b_moves_due", { p_limit: 50 })) ?? [],
        captures: (await call<string[]>(rpc, "plan_b_captures_due", { p_limit: 50 })) ?? [],
      };
    });
    const moved = waiting.due.length ? await step.run("send moves", () => settleHolds(waiting.due)) : {};
    const captured = waiting.captures.length ? await step.run("send captures", () => settleCaptures(waiting.captures)) : {};
    return { expired: waiting.expired, moved, captured };
  },
);

/** Logged once per warm instance, not every half hour. */
let payoutsNotSetUpLogged = false;

/** RazorpayX settings for worker payouts, or null (with the reason) when they are not there or the key is wrong here. */
async function razorpayxConfig(): Promise<RazorpayXConfig | { missing: string }> {
  const [accountNumber, xKeyId, xKeySecret, keyId, keySecret] = await Promise.all([
    secret("RAZORPAYX_ACCOUNT_NUMBER"), secret("RAZORPAYX_KEY_ID"), secret("RAZORPAYX_KEY_SECRET"),
    secret("RAZORPAY_KEY_ID"), secret("RAZORPAY_KEY_SECRET"),
  ]);
  if (!accountNumber) return { missing: "RAZORPAYX_ACCOUNT_NUMBER is not set" };
  // RazorpayX may use the same keys as the payment account (NOT CONFIRMED); its own pair wins when both are set.
  const id = xKeyId && xKeySecret ? xKeyId : keyId;
  const sec = xKeyId && xKeySecret ? xKeySecret : keySecret;
  if (!id || !sec) return { missing: "Razorpay keys are not set" };
  if (await guardKey(db, "inngest", id, await readEnvironment(db, "inngest"))) return { missing: "the Razorpay key does not match this environment" };
  return { keyId: id, keySecret: sec, webhookSecret: "", accountNumber };
}

/**
 * Current Plan B, rail razorpayx (migration 341): send the worker payouts that are due through RazorpayX Payouts.
 * Runs every 30 minutes and on a money.payout event. plan_b_payouts_to_send lists only due rows whose rail is
 * razorpayx (none while the money stop is on), so with the default rail manual_bank there is nothing to send and
 * staff pay from admin Payouts. Without RAZORPAYX_ACCOUNT_NUMBER it logs once and does nothing. Each payout claims
 * itself and carries its own idempotency key, so overlap and retries are harmless. Nothing here decides an amount.
 */
const moneyPayouts = inngest.createFunction(
  {
    id: "money-payouts",
    triggers: [{ cron: "15 */6 * * *" }, { event: "taskdrop/money.payout" }],
    concurrency: 1,
    retries: 3,
    onFailure: reportFailure("money-payouts"),
  },
  async ({ event }) => {
    // No steps: one execution a run (the Hobby plan counts them).
    const cfg = await razorpayxConfig();
    if ("missing" in cfg) {
      if (!payoutsNotSetUpLogged) {
        payoutsNotSetUpLogged = true;
        await logServer("info", "inngest", "RazorpayX payouts are not set up, staff send payouts by hand", { reason: cfg.missing });
      }
      return { skipped: cfg.missing };
    }
    const named = (event?.data as Record<string, unknown> | undefined)?.payout_id;
    const ids = typeof named === "string" ? [named] : ((await call<string[]>(rpc, "plan_b_payouts_to_send", { p_limit: 20 })) ?? []);
    const out: Record<string, string> = {};
    for (const id of ids) {
      const o = await runPayout(db, cfg, id);
      out[id] = o.done;
      if (o.done === "refused") await captureServerError(new Error("A RazorpayX payout was refused"), { job: "money-payouts", payout: id });
    }
    // Taken hours ago and no word since: ask (a webhook can be missed).
    const waiting = typeof named === "string" ? [] : ((await call<{ id: string; provider_payout_id: string }[]>(rpc, "plan_b_payouts_to_check", { p_limit: 20 })) ?? []);
    for (const w of waiting) {
      const o = await checkPayout(db, cfg, w.id, w.provider_payout_id);
      out[w.id] = o.done;
      if (o.done === "refused") await captureServerError(new Error("A RazorpayX payout did not arrive"), { job: "money-payouts", payout: w.id });
    }
    return { sent: out };
  },
);

/**
 * Plan B nightly match at 02:30 India time: yesterday's payments in our ledger against Razorpay's own
 * record. record_money_match stores the result and raises money.mismatch (a team alert) on any difference.
 */
const moneyMatch = inngest.createFunction(
  { id: "money-match", triggers: [{ cron: "TZ=Asia/Kolkata 30 2 * * *" }], concurrency: 1, retries: 3, onFailure: reportFailure("money-match") },
  async ({ step }) => {
    const day = new Date(Date.now() + 5.5 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);
    const cfg = await step.run("which provider", () => call<{ flow: string; provider: string }>(rpc, "plan_b_config"));
    if (cfg.provider === "simulated") return { skipped: "simulated provider has no report" };
    const theirs = await step.run("provider total", async () => {
      const provider = await moneyProvider(cfg.provider);
      return provider ? await provider.settlementTotal(day) : null;
    });
    if (!theirs) return { skipped: "no provider report" };
    const row = await step.run("record match", () =>
      call<Record<string, unknown>>(rpc, "record_money_match", {
        p_day: day, p_provider: cfg.provider, p_theirs_minor: theirs.totalMinor, p_detail: { rows: theirs.rows },
      }));
    return { day, ok: row?.ok ?? null };
  },
);


// ----------------------------------------------------------------- morning brief AI note (plan F.20) --
/**
 * The daily digest (pg_cron, 09:00 India time) is made by rules and always shows. This adds the AI layer: a short
 * note on those numbers ("what stands out, what to look at first"), written once on the same admin alert. Counted
 * by take_ai_check('brief'); off, over the cap, slow or wrong, the brief simply has no note. A second run at 10:10
 * catches the day the 09:00 digest ran late (its catch-up is at 10:00).
 */
const morningBriefNote = inngest.createFunction(
  {
    id: "morning-brief-note",
    triggers: [{ cron: "TZ=Asia/Kolkata 10 9 * * *" }, { cron: "TZ=Asia/Kolkata 10 10 * * *" }],
    concurrency: 1,
    retries: 1,
    onFailure: reportFailure("morning-brief-note"),
  },
  async ({ step }) => {
    const brief = await step.run("today's brief", () =>
      call<{ id: string; numbers: BriefNumbers; attention: string[] } | null>(rpc, "brief_for_ai"));
    if (!brief?.id) return { skipped: "no brief without a note" };
    const take = await step.run("count the call", () => call<{ result?: string }>(rpc, "take_ai_check", { p_kind: "brief" }));
    if (take?.result !== "ok") return { skipped: take?.result ?? "no answer" };
    const note = await step.run("ask the AI", async () => {
      const [key, base, model] = await Promise.all([secret("AI_HELPER_API_KEY"), secret("AI_HELPER_BASE_URL"), secret("AI_HELPER_MODEL")]);
      const p = providerFrom(key, base, model);
      if (!p) return null;
      const attention = Array.isArray(brief.attention) ? brief.attention.filter((x): x is string => typeof x === "string") : [];
      const answer = await askProvider(p, briefMessages(brief.numbers, attention), { timeoutMs: 15_000, maxTokens: 220 });
      return parseBriefNote(answer.content, brief.numbers, attention);
    });
    if (!note) return { skipped: "no usable note" };
    await step.run("save the note", () => call(rpc, "set_brief_ai_note", { p_alert: brief.id, p_note: note }));
    return { noted: brief.id };
  },
);

Deno.serve(serve({
  client: inngest,
  functions: [
    outboxSweeper, jobFailureReport, teamAlert, nightlyReconcile,
    pushSend, pushReceipts, pushNotification, taskAlertsPush, accountFiles, mediaPurge, strayImageKitFiles, safetyAlarm,
    moneyMoves, moneyPayouts, moneyMatch, morningBriefNote,
  ],
  servePath: "/functions/v1/inngest",
}));
