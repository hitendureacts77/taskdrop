/**
 * What the Inngest functions actually do, kept free of the Inngest SDK and of
 * Deno so it can be tested with plain Node (see jobs.test.ts).
 *
 * The rule of the house: Postgres owns the rules and the money. Nothing here
 * decides who gets paid or what a price is; it moves events, asks the database
 * to run the sweeps it already has, and leaves messages for the team.
 */

import { deleteFile, type Fetch as ImageKitFetch, findFileId, type ImageKitConfig, listFiles } from "../_shared/imagekit.ts";

/** The one database call shape these jobs need: supabase.rpc, narrowed. */
export type Rpc = (
  name: string,
  args?: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

/** Calls a database function and throws on error so Inngest retries the step. */
export async function call<T = unknown>(rpc: Rpc, name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data as T;
}

// ------------------------------------------------------------------ outbox --

export type OutboxRow = { id: string; kind: string; data: Record<string, unknown>; created_at: string };

export type OutboundEvent = { id: string; name: string; data: Record<string, unknown> };

/** The outbox id is the Inngest event id, so a re-send is dropped as a duplicate. */
export function toEvents(rows: OutboxRow[]): OutboundEvent[] {
  return rows.map((r) => ({ id: r.id, name: `taskdrop/${r.kind}`, data: r.data ?? {} }));
}

// ------------------------------------------------------------------ alerts --

export type Alert = { kind: string; title: string; body: string };

const rupees = (v: unknown) => `₹${Number(v ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const text = (v: unknown, fallback = "someone") => {
  const s = String(v ?? "").trim();
  return s === "" ? fallback : s;
};

/**
 * Text a person typed, or a provider wrote, that must never be copied into an
 * alert or stored with it. The database no longer puts these in events (090);
 * this is the second lock, for an event that was queued before that change.
 */
const FREE_TEXT_KEYS = ["subject", "reason", "title", "failure_note", "description", "message", "note"];

/** The event's data with free-text fields removed, for storing beside an alert. */
export function safeData(d: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(d).filter(([k]) => !FREE_TEXT_KEYS.includes(k)));
}

/** What the team should be told about an event, or null if it needs no alert. */
export function alertFor(eventName: string, d: Record<string, unknown>, who?: string): Alert | null {
  // Events carry ids only (migration 192). `who` is the name the job looked up from the
  // database; a name inside an old queued event is the fallback.
  switch (eventName.replace(/^taskdrop\//, "")) {
    case "support.opened":
      return {
        kind: "support",
        // reopen_support_ticket (280) sends the same event with reopened: true.
        title: d.reopened === true ? "Help request reopened" : "New help request",
        body: `${text(who ?? d.from)} · ${text(d.category, "other")}. Open Help requests to read it.`,
      };
    case "dispute.opened":
      return {
        kind: "dispute",
        title: "Dispute opened",
        body: `Poster: ${text(who ?? d.poster)}. Open Disputes to decide.`,
      };
    case "money.mismatch":
      // Plan B nightly match (migration 195): our ledger and Razorpay disagree for a day. Amounts are paise.
      return {
        kind: "money_mismatch",
        title: `Money match is off for ${text(d.day, "a day")}`,
        body: `Our record ${rupees(Number(d.ours_minor ?? 0) / 100)}, Razorpay ${rupees(Number(d.theirs_minor ?? 0) / 100)}. Open Money to check.`,
      };
    case "money.move_failed":
      if (d.part === "payout_twice") {
        return {
          kind: "money_move_failed",
          title: "A worker payout may have been sent twice",
          body: "RazorpayX and our team both seem to have paid one worker. Check the bank account and the RazorpayX dashboard for this payout.",
        };
      }
      if (d.part === "payout_returned") {
        return {
          kind: "money_move_failed",
          title: "The bank sent a worker payout back",
          body: "One worker did not get their money. Open Payouts, then Failed. Ask the worker to check their details before you send it again.",
        };
      }
      if (d.part === "payout") {
        return {
          kind: "money_move_failed",
          title: "A worker payout did not go through",
          body: "One payout to a worker failed or has no payout details. Open Payouts, then Failed, to send it by hand.",
        };
      }
      return {
        kind: "money_move_failed",
        title: "A money move failed",
        body: `Razorpay refused a ${text(d.part, "money move")} for one task. Open Money, then the holds list, to retry.`,
      };
    default:
      return null;
  }
}

/** Which account an alert event is about, so the job can look its name up (events carry ids only). */
export function personIdFor(eventName: string, d: Record<string, unknown>): string | null {
  const key = eventName.replace(/^taskdrop\//, "") === "dispute.opened" ? "poster_id" : "user_id";
  const v = d[key];
  return typeof v === "string" && v !== "" ? v : null;
}

/** The events that produce an alert, so the function's triggers cannot drift from alertFor. */
export const ALERT_EVENTS = [
  "taskdrop/support.opened",
  "taskdrop/dispute.opened",
  "taskdrop/money.mismatch",
  "taskdrop/money.move_failed",
] as const;

// The daily digest's words moved into SQL (private.digest_alert, migration 200, plan 3.5c).

export async function saveAlert(rpc: Rpc, a: Alert, data: Record<string, unknown> = {}): Promise<string> {
  return call<string>(rpc, "record_admin_alert", {
    p_kind: a.kind,
    p_title: a.title,
    p_body: a.body,
    p_data: data,
  });
}

// ----------------------------------------------------------- reconciliation --

/** A payment of ours that has a Razorpay payment link (see reconcile_provider_candidates). */
export type ProviderPayment = { id: string; provider_ref: string; status: string; amount_minor: number; created_at: string };

/** What Razorpay returns for a payment link, narrowed to what we compare. */
export type ProviderLink = { status?: string; amount?: number } | null;

export type ProviderMismatch = { payment: string; ref: string; ours: string; theirs: string; note: string };

/**
 * Whether our record of a payment agrees with Razorpay's payment link.
 * Razorpay amounts are in paise, like ours. A link that is merely expired or
 * cancelled while ours is still "created" is not a disagreement.
 */
export function compareProviderPayment(p: ProviderPayment, link: ProviderLink): ProviderMismatch | null {
  const base = { payment: p.id, ref: p.provider_ref, ours: p.status };
  if (!link) return { ...base, theirs: "not found", note: "Razorpay has no payment link with this id" };
  const theirs = String(link.status ?? "unknown");
  if (theirs === "paid" && p.status !== "paid") {
    return { ...base, theirs, note: "Razorpay says paid but we do not" };
  }
  if (p.status === "paid" && theirs !== "paid") {
    return { ...base, theirs, note: "We say paid but Razorpay does not" };
  }
  if (typeof link.amount === "number" && Number(link.amount) !== Number(p.amount_minor)) {
    return { ...base, theirs, note: "The amount differs: Razorpay " + link.amount + ", ours " + p.amount_minor };
  }
  return null;
}

// -------------------------------------------------------------------- push --

const EXPO = "https://exp.host/--/api/v2/push";
const EXPO_HEADERS = { "Content-Type": "application/json", Accept: "application/json" };

export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

/** One message for one device, as the database built it (push_job_load). */
export type PushMessage = { to: string } & Record<string, unknown>;

/**
 * H42 (owner decision 26): what a locked phone screen may show. For these kinds of
 * notification the push carries a plain line only: no names, no amounts, no task
 * titles, no typed text. The notification itself (the in-app list) keeps its full
 * wording, and `data` (notificationId, kind, taskId) is untouched, so a tap still
 * opens the same screen. Kinds not listed here keep the title and body the database
 * wrote (offers, task progress and the like).
 */
export const PLAIN_PUSH: Readonly<Record<string, { title: string; body: string }>> = {
  // Chat and task questions: a name, a task title and typed text.
  message: { title: "You have a new message", body: "Open taskdrop to read it." },
  question: { title: "You have a new question or answer", body: "Open taskdrop to read it." },
  // Payouts: amounts and the bank's failure reason.
  payout_paid: { title: "Your payout update is ready", body: "Open taskdrop to see it." },
  payout_failed: { title: "Your payout update is ready", body: "Open taskdrop to see it." },
  // Money: amounts, names and task titles.
  wallet: { title: "Your money has an update", body: "Open taskdrop to see it." },
  wallet_refund: { title: "Your money has an update", body: "Open taskdrop to see it." },
  cancel_fine: { title: "Your money has an update", body: "Open taskdrop to see it." },
  // Plan B money notices: names, amounts and task titles stay off the lock screen (owner decision H42).
  money_refunded: { title: "Your payment has an update", body: "Open taskdrop to see it." },
  money_released: { title: "Your payment has an update", body: "Open taskdrop to see it." },
  refund_sent: { title: "Your payment has an update", body: "Open taskdrop to see it." },
  task_funded: { title: "Your payment has an update", body: "Open taskdrop to see it." },
  payment_held: { title: "Your payment has an update", body: "Open taskdrop to see it." },
  hire_expired: { title: "Your payment has an update", body: "Open taskdrop to see it." },
  // Support replies carry the reply text.
  support: { title: "You have an update from support", body: "Open taskdrop to read it." },
  // Security alerts and staff warnings say what happened to the account.
  security: { title: "A security alert on your account", body: "Open taskdrop to check your account." },
  admin_warning: { title: "You have a notice from taskdrop", body: "Open taskdrop to read it." },
};

/**
 * Swaps the title and body of a sensitive kind for its plain line. Anything else is
 * returned as it was. The message `data` is never touched.
 */
export function lockScreenSafe(message: PushMessage): PushMessage {
  const data = message.data;
  const kind = data && typeof data === "object" ? (data as { kind?: unknown }).kind : undefined;
  const plain = typeof kind === "string" && Object.hasOwn(PLAIN_PUSH, kind) ? PLAIN_PUSH[kind] : null;
  return plain ? { ...message, title: plain.title, body: plain.body } : message;
}

type ExpoError = { details?: { error?: string } };
export type PushTicket = ({ status?: string; id?: string } & ExpoError) | undefined;
export type PushReceipt = ({ status?: string } & ExpoError) | undefined;

/** A ticket we are waiting on a receipt for; `key` stands in for the device token. */
export type WaitingTicket = { id: string; key: string };

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * A short, one-way stand-in for a device token. Inngest keeps what a step
 * returns, so a step must never hand back a token itself; this lets a receipt
 * be matched to a device later without doing that.
 */
export async function tokenKey(token: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  return Array.from(hash.slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Hands the messages to Expo. Throws on an HTTP error so Inngest retries the step. */
export async function expoSend(f: Fetch, messages: PushMessage[]): Promise<PushTicket[]> {
  const res = await f(`${EXPO}/send`, { method: "POST", headers: EXPO_HEADERS, body: JSON.stringify(messages) });
  if (!res.ok) throw new Error(`Expo push send: HTTP ${res.status}`);
  const body = (await res.json()) as { data?: unknown };
  return Array.isArray(body?.data) ? (body.data as PushTicket[]) : [];
}

/** Asks Expo how the earlier sends went. Throws on an HTTP error so Inngest retries the step. */
export async function expoReceipts(f: Fetch, ids: string[]): Promise<Record<string, PushReceipt>> {
  const res = await f(`${EXPO}/getReceipts`, { method: "POST", headers: EXPO_HEADERS, body: JSON.stringify({ ids }) });
  if (!res.ok) throw new Error(`Expo push receipts: HTTP ${res.status}`);
  const body = (await res.json()) as { data?: unknown };
  return body?.data && typeof body.data === "object" ? (body.data as Record<string, PushReceipt>) : {};
}

const gone = (r: { details?: { error?: string } } | undefined) => r?.details?.error === "DeviceNotRegistered";

/** A message Expo accepted, with its device, as private.push_tickets keeps it. */
export type AcceptedTicket = { id: string; token: string };

/**
 * Sorts Expo's answer to a send, message by message (the tickets come back in
 * the order the messages went). `dead` are tokens Expo already says are gone.
 * `accepted` and `dead` hold device tokens, so they go to the database only,
 * never into what a function or a step returns.
 */
export async function readTickets(messages: PushMessage[], tickets: PushTicket[]) {
  const waiting: WaitingTicket[] = [];
  const accepted: AcceptedTicket[] = [];
  const dead: string[] = [];
  let failed = 0;
  for (let i = 0; i < messages.length; i++) {
    const t = tickets[i];
    if (t?.status === "ok" && t.id) {
      waiting.push({ id: t.id, key: await tokenKey(messages[i].to) });
      accepted.push({ id: t.id, token: messages[i].to });
    } else if (t?.status === "error" && gone(t)) dead.push(messages[i].to);
    else failed++;
  }
  return { waiting, accepted, dead, failed };
}

/** Which of the waiting tickets Expo now says belong to a device that is gone. */
export function deadKeys(waiting: WaitingTicket[], receipts: Record<string, PushReceipt>): string[] {
  return waiting.filter((w) => receipts[w.id]?.status === "error" && gone(receipts[w.id])).map((w) => w.key);
}

/** The tokens, out of a person's current ones, that match the given keys. */
export async function tokensForKeys(tokens: string[], keys: string[]): Promise<string[]> {
  const wanted = new Set(keys);
  const out: string[] = [];
  for (const t of tokens) if (wanted.has(await tokenKey(t))) out.push(t);
  return out;
}

// ----------------------------------------------------- one run per push (F1) --

/** Expo takes at most this many messages in one send; a person's devices beyond it are not pushed to. */
export const PUSH_MAX_MESSAGES = 100;
/** Expo answers for at most this many tickets in one request. */
export const RECEIPT_BATCH = 1000;

export type PushSend = { sent: number; failed: number; gone: number };

/** Tells the team about a failure that must not be retried. Must not throw. */
export type Report = (error: unknown, stage: string) => unknown;

/**
 * One notification, to every phone the person has signed in on, in one function
 * run with no steps. The order matters, because Inngest repeats the whole run
 * when it throws: everything that may throw happens before Expo has the message,
 * so a repeated run sends it; nothing after that may throw, so it is not sent
 * again. push_job_load also leaves out a device whose ticket is already kept.
 *
 * Returns counts only: never a token, a title or a body.
 */
export async function sendPush(rpc: Rpc, f: Fetch, notificationId: string, report: Report): Promise<PushSend> {
  const messages = ((await call<PushMessage[] | null>(rpc, "push_job_load", { p_notification: notificationId })) ?? [])
    .slice(0, PUSH_MAX_MESSAGES)
    .map(lockScreenSafe);
  if (messages.length === 0) return { sent: 0, failed: 0, gone: 0 };
  const { accepted, dead, failed } = await readTickets(messages, await expoSend(f, messages));

  // The message is with Expo from here on: report, never throw.
  const after = async (stage: string, name: string, args: Record<string, unknown>) => {
    try {
      await call(rpc, name, args);
    } catch (e) {
      await report(e, stage);
    }
  };
  if (accepted.length > 0) await after("keep tickets", "push_tickets_record", { p_notification: notificationId, p_tickets: accepted });
  if (dead.length > 0) await after("remove dead tokens", "push_remove_tokens", { p_tokens: dead });
  return { sent: accepted.length, failed, gone: dead.length };
}

/** A task alert batch takes at most this many notifications in one run (10 per task, 300 tasks at 8 am). */
export const PUSH_BATCH_MAX = 3000;

/**
 * Task alerts (migration 322): every push of one batch in ONE run, one after the other, instead of one run per
 * worker. Each is sendPush, so a repeated run skips the phones Expo already took and the settings are checked
 * again (push_job_load). A notification that throws is reported and the rest still go; the run throws at the
 * end only when nothing at all was sent, so Inngest tries the batch again. Counts only.
 */
export async function sendPushBatch(rpc: Rpc, f: Fetch, ids: readonly string[], report: Report): Promise<PushSend & { errors: number }> {
  const out = { sent: 0, failed: 0, gone: 0, errors: 0 };
  let firstError: unknown = null;
  for (const id of ids.slice(0, PUSH_BATCH_MAX)) {
    try {
      const one = await sendPush(rpc, f, id, report);
      out.sent += one.sent;
      out.failed += one.failed;
      out.gone += one.gone;
    } catch (e) {
      out.errors += 1;
      firstError ??= e;
    }
  }
  if (firstError && out.sent === 0) throw firstError;
  if (firstError) await report(firstError, "task alert batch");
  return out;
}

export type ReceiptRun = { asked: number; answered: number; gone: number };

/**
 * Asks Expo, in one run for every recent push, whether the phones took the
 * messages, and forgets the devices that are gone. A ticket Expo has no answer
 * for yet is asked about again next time (for a day). Safe to run twice: each
 * batch is marked as read as soon as it is done, so when a later batch fails the
 * repeated run only asks about the rest. Counts only.
 */
export async function readPushReceipts(rpc: Rpc, f: Fetch): Promise<ReceiptRun> {
  const due = (await call<string[] | null>(rpc, "push_receipts_due")) ?? [];
  const out = { asked: due.length, answered: 0, gone: 0 };
  for (const ids of chunk(due, RECEIPT_BATCH)) {
    const receipts = await expoReceipts(f, ids);
    const checked = ids.filter((id) => receipts[id]);
    if (checked.length === 0) continue;
    const dead = checked.filter((id) => receipts[id]?.status === "error" && gone(receipts[id]));
    out.gone += await call<number>(rpc, "push_receipts_done", { p_checked: checked, p_dead: dead });
    out.answered += checked.length;
  }
  return out;
}

// ---------------------------------------------------------- deleted accounts --

/** Storage removes up to this many files per call. */
export const STORAGE_BATCH = 100;

/** Only paths inside the deleted person's own folder, with no way out of it. */
export function ownFiles(userId: string, paths: unknown): string[] {
  if (!Array.isArray(paths)) return [];
  return paths.filter((p): p is string => typeof p === "string" && p.startsWith(`${userId}/`) && !p.includes(".."));
}

// ----------------------------------------------------------------- pictures --

/** ImageKit files removed per batch; the database lists the next batch each time. */
export const MEDIA_PURGE_BATCH = 50;

/** A picture the database wants gone from ImageKit. The file id is empty when the upload was never finished. */
export type PurgeRow = { id: string; provider_file_id: string | null; path: string };

/**
 * Removes one batch of pictures from ImageKit and tells the database which are
 * gone. A picture that was never attached has no file id, so it is found by the
 * exact path the server chose for it; if ImageKit has nothing there it counts as
 * gone. A failure on one picture does not stop the others: the ones that went are
 * recorded first, then this throws so Inngest retries the rest.
 */
export async function purgeMediaBatch(
  rpc: Rpc,
  cfg: ImageKitConfig,
  fetcher: ImageKitFetch,
): Promise<{ purged: number; more: boolean }> {
  const batch = (await call<PurgeRow[] | null>(rpc, "media_purge_batch", { p_limit: MEDIA_PURGE_BATCH })) ?? [];
  const done: string[] = [];
  let failed = 0;
  for (const row of batch) {
    try {
      const fileId = row.provider_file_id ?? (await findFileId(cfg, fetcher, row.path));
      if (fileId) await deleteFile(cfg, fetcher, fileId);
      done.push(row.id);
    } catch (e) {
      failed++;
      console.error("media purge: could not remove", row.id, e instanceof Error ? e.message : e);
    }
  }
  if (done.length > 0) await call<number>(rpc, "media_mark_purged", { p_ids: done });
  if (failed > 0) throw new Error(`media purge: ${failed} of ${batch.length} pictures could not be removed`);
  return { purged: done.length, more: batch.length === MEDIA_PURGE_BATCH };
}

// ------------------------------------------------- stray ImageKit files --

/** A file is only judged a stray once it is this old, so an upload still on its way to attachMedia is never touched. */
export const ORPHAN_MIN_AGE_MS = 2 * 24 * 60 * 60 * 1000;
/** Most files one weekly run removes. */
export const ORPHAN_MAX_DELETES = 200;
/** ImageKit files looked at per request (ImageKit allows up to 1000). */
export const ORPHAN_PAGE = 1000;
/** Pages looked at per run (oldest files first), so a run always ends. */
export const ORPHAN_MAX_PAGES = 10;

/** Which of these file paths / ImageKit file ids have a `media` row (any status). Must throw if it cannot tell. */
export type KnownFiles = (paths: string[], fileIds: string[]) => Promise<{ paths: Set<string>; fileIds: Set<string> }>;

export type OrphanSweep = { scanned: number; strays: number; deleted: number; failed: number; dryRun: boolean };

/**
 * Weekly clean-up of ImageKit files TaskDrop never registered (hunt 2, H41). The upload token is not tied to a folder or
 * name, so a signed-in person can put files anywhere in the account; those never get a `media` row, so nothing removes them.
 *
 * A file is removed only when ALL of these hold: it sits in this deployment's own top folder (`/<env>/`; another
 * deployment sharing the account has its own database, so its files look like strays from here), it was uploaded more than
 * two days ago, and neither its path nor its file id is in `media`. If the database cannot be asked, nothing is removed.
 * At most 200 files are removed per run; the rest wait for the next week. Strays are collected first and removed after,
 * so the paging never shifts under the scan. With `dryRun` nothing is removed, only counted.
 *
 * Counts only: no path or file name is returned or logged (they contain user ids).
 */
export async function sweepStrayImageKitFiles(
  cfg: ImageKitConfig,
  fetcher: ImageKitFetch,
  known: KnownFiles,
  opts: { now: Date; dryRun?: boolean; maxDeletes?: number },
): Promise<OrphanSweep> {
  const dryRun = opts.dryRun === true;
  const maxDeletes = Math.min(opts.maxDeletes ?? ORPHAN_MAX_DELETES, ORPHAN_MAX_DELETES);
  const cutoff = opts.now.getTime() - ORPHAN_MIN_AGE_MS;
  const prefix = `/${cfg.env}/`;
  const strays: string[] = [];
  let scanned = 0;

  for (let page = 0; page < ORPHAN_MAX_PAGES && strays.length < maxDeletes; page++) {
    const files = await listFiles(cfg, fetcher, page * ORPHAN_PAGE, ORPHAN_PAGE);
    scanned += files.length;
    const old = files.filter((f) => {
      if (typeof f.fileId !== "string" || !f.fileId || typeof f.filePath !== "string" || !f.filePath.startsWith(prefix)) return false;
      const made = Date.parse(f.createdAt ?? "");
      return Number.isFinite(made) && made <= cutoff;
    });
    if (old.length > 0) {
      const have = await known(old.map((f) => f.filePath), old.map((f) => f.fileId));
      for (const f of old) {
        if (strays.length >= maxDeletes) break;
        if (!have.paths.has(f.filePath) && !have.fileIds.has(f.fileId)) strays.push(f.fileId);
      }
    }
    // Oldest first: a short page is the end, and a last file still too new means everything after it is too new.
    const lastMade = Date.parse(files[files.length - 1]?.createdAt ?? "");
    if (files.length < ORPHAN_PAGE || (Number.isFinite(lastMade) && lastMade > cutoff)) break;
  }

  if (dryRun) return { scanned, strays: strays.length, deleted: 0, failed: 0, dryRun };

  let deleted = 0;
  let failed = 0;
  for (const fileId of strays) {
    try {
      await deleteFile(cfg, fetcher, fileId);
      deleted++;
    } catch (e) {
      failed++;
      console.error("stray files: could not remove one", e instanceof Error ? e.message : e);
    }
  }
  if (failed > 0) throw new Error(`stray files: ${failed} of ${strays.length} could not be removed`);
  return { scanned, strays: strays.length, deleted, failed, dryRun };
}

/** The weekly job's body: a no-op, touching neither ImageKit nor the database, until ImageKit's keys are set (`cfg` is null). */
export async function runStraySweep(
  cfg: ImageKitConfig | null,
  fetcher: ImageKitFetch,
  known: KnownFiles,
  opts: { now: Date; dryRun?: boolean },
): Promise<OrphanSweep | { skipped: string }> {
  if (!cfg) return { skipped: "ImageKit is not configured" };
  return await sweepStrayImageKitFiles(cfg, fetcher, known, opts);
}

// The public lists' refresh and age check moved into SQL (private.run_public_snapshots, migration 200, plan 3.5c).

// --------------------------------------------------------------- pg_cron jobs --

/** What a `job.failed` event means for Sentry (plan 3.5c). Null when the event is not one of ours. */
export type JobFailure = { job: string; sqlstate: string; runId: string | null; money: boolean; message: string };

const JOB_NAME = /^[a-z0-9-]{1,80}$/;
const SQLSTATE = /^([0-9A-Z]{5}|STALE|CRON)$/;

/**
 * A pg_cron job failed (`private.report_job_failure`). The event holds ids and fixed codes only;
 * anything else in it is ignored, and a malformed one is not reported.
 */
export function jobFailure(data: Record<string, unknown> | undefined): JobFailure | null {
  const job = typeof data?.job === "string" ? data.job : "";
  const sqlstate = typeof data?.sqlstate === "string" ? data.sqlstate : "";
  if (!JOB_NAME.test(job) || !SQLSTATE.test(sqlstate)) return null;
  const run = data?.run_id;
  const runId = typeof run === "number" || (typeof run === "string" && /^\d+$/.test(run)) ? String(run) : null;
  const money = data?.money === true;
  const what = sqlstate === "STALE" ? "stopped (no run in time)" : sqlstate === "CRON" ? "failed inside pg_cron" : `failed (${sqlstate})`;
  return { job, sqlstate, runId, money, message: `pg_cron job ${job} ${what}` };
}

/** The answer of `cron_health()`, which Inngest's outbox-sweeper asks so it notices when pg_cron stops. */
export type CronHealth = { stopped?: { job?: unknown; money?: unknown }[]; money?: unknown; report?: unknown };

/** What to tell Sentry, or null when there is nothing to report this time (nothing stopped, or reported within the hour). */
export function cronHealthReport(h: CronHealth | null | undefined): { message: string; money: boolean; jobs: string[] } | null {
  if (!h || h.report !== true || !Array.isArray(h.stopped) || h.stopped.length === 0) return null;
  const jobs = h.stopped.map((s) => (typeof s?.job === "string" && JOB_NAME.test(s.job) ? s.job : "?"));
  const money = h.money === true || h.stopped.some((s) => s?.money === true);
  return { message: `pg_cron jobs stopped: ${jobs.join(", ")}`, money, jobs };
}
