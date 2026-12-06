import {
  type Args, type Ctx, type DbError, type Op, MONEY_MAX, OpError, RESERVED_USERNAMES, bad, bool, coordOrNull, int, isoOrNull, nowIso, num, numOrNull, oneOf, priceMinor,
  rows, rpcOp, str, strOrNull, strings, take, toOpError, USERNAME_REQUIRED_MESSAGE, uuid, uuidOrNull, uuids,
} from "./core.ts";
import { assertOwnImage, isMediaRef } from "./media.ts";
import { assertChatOpen, insertChatMessage } from "./chat.ts";
import { catalogArgs, catalogCall, catalogContactRefusal, catalogKind, catalogRefusal, planBOn, readFees } from "./reads.ts";
import { roughPlace } from "../_shared/place.ts";
import { MEDIA, OFFER_LIMITS, PRICE_LIMITS, PROFILE_LIMITS, PROOF_LIMITS, TOP_UP_PCTS, priceUnitProblem } from "../_shared/rules.ts";
import { contactIssueMessage, findContactIssue, maskContacts, nameCarriesContact, profileIssueMessage } from "../_shared/contacts.ts";
import { BID_SELECT, PROFILE_OWNER_SELECT, PROOF_SELECT, TASK_PARTY_SELECT } from "./columns.ts";

/**
 * Everything that changes something. The caller's id always comes from their
 * session (ctx.userId), never from a field the app sends.
 */

/** A refused quote, in words a worker can act on. */
function quoteRefusal(err: DbError): OpError {
  const raw = err.message ?? "";
  const alreadySent = "You have already sent an offer for this task. You can edit it, but not send a second one.";
  if (/already sent an offer|cannot be taken back/i.test(raw)) return new OpError(alreadySent, "DUPLICATE");
  if (/no longer taking offers/i.test(raw)) return new OpError(raw, "CLOSED");
  if (/duplicate|unique/i.test(raw)) return new OpError(alreadySent, "DUPLICATE");
  if (/row-level security|violates.*policy/i.test(raw)) {
    return new OpError(
      "You cannot send an offer for this one — it is either your own request, or it is no longer open.",
      "DENIED",
    );
  }
  return toOpError(err);
}

/** A hire refused because the worker changed the offer's price (B53) or finish date (227) after the poster looked. */
function offerChangedRefusal(err: DbError): OpError {
  if (/offer changed/i.test(err.message ?? "")) return new OpError("The offer changed. Please review the new price.", "OFFER_CHANGED");
  // 227: the same for the worker's finish date.
  if (/changed their finish time/i.test(err.message ?? "")) {
    return new OpError("The helper changed their finish time. Please look again.", "OFFER_DUE_CHANGED");
  }
  return toOpError(err);
}

/** A refused profile save, with the two cases a person can fix themselves. */
function profileRefusal(err: DbError): OpError {
  const raw = err.message ?? "";
  if (/profiles_username_key|duplicate/i.test(raw)) return new OpError("That username is taken", "DUPLICATE");
  if (/profiles_username_format/i.test(raw)) {
    return new OpError("Usernames are 3–20 characters: lowercase letters, numbers and _", "BAD_ARGS");
  }
  return toOpError(err);
}

/**
 * Contact details stay inside TaskDrop until the work starts. The app hides or
 * refuses them as they are typed; these checks are the same rules on the
 * server, so a request sent straight to the API cannot skip them. The wording
 * and the patterns come from _shared/contacts.ts (a copy of the app's, kept in
 * step by contacts.test.ts).
 */
const CONTACT_CODE = "CONTACT_DETAILS";
/** The same words request_withdrawal uses while money is paused (migration 256). */
export const WITHDRAWALS_PAUSED = "Withdrawals are paused for a few minutes. Nothing was taken from your earnings. Please try again soon.";

/** A post, a service or a bio: any contact detail or address is refused, with the reason. */
function refuseContacts(text: unknown, wording: "post" | "profile" = "post"): void {
  if (typeof text !== "string" || text === "") return;
  const issue = findContactIssue(text);
  if (issue) throw new OpError(wording === "profile" ? profileIssueMessage(issue) : contactIssueMessage(issue), CONTACT_CODE);
}

/**
 * The options a poster switched on while posting, as task columns. Only the
 * ones that are on, so a plain post inserts exactly the row it always did.
 * flash_until is a marker here: the database replaces it with now + 30 minutes.
 */
function posterOptions(ctx: Ctx, a: Args): Record<string, unknown> {
  const wantPhotos = bool(a, "wantPhotos");
  const options: Record<string, unknown> = {
    flash_until: bool(a, "flash") ? nowIso(ctx) : null,
    live_answer: bool(a, "liveAnswer"),
    repeat_every: a.repeatEvery == null ? null : oneOf(a, "repeatEvery", ["week", "month"]),
    preferred_worker_id: uuidOrNull(a, "preferWorkerId"),
    want_photos: wantPhotos,
    photos_public: wantPhotos && bool(a, "photosPublic"),
    // City Hunt (migration 158): how long it runs and what a find must show. The database works out
    // hunt_until from its own clock and refuses a Hunt combined with the options it cannot go with.
    hunt_window: a.huntWindow == null ? null : oneOf(a, "huntWindow", HUNT_WINDOWS),
    hunt_needs: a.huntWindow == null ? null : huntNeeds(a),
  };
  return Object.fromEntries(Object.entries(options).filter(([, v]) => v !== null && v !== false));
}

/** The Only on TaskDrop kinds a request can start from (the same list as migration 321's check). */
export const IDEA_KINDS = ["big_day", "many_hands", "opinions", "price_check", "idea"] as const;

/** The flag keeps urgent or emergency only; 'unique' became a kind (migration 321). */
export function uniqueIsNotAFlag(flag: string): string {
  return flag === "unique" ? "none" : flag;
}

/** How long a Hunt runs, and what a find can be asked to show (the same lists as migration 158). */
export const HUNT_WINDOWS = ["2h", "today", "3d"] as const;
export const HUNT_NEEDS = ["photo", "place", "pin", "price"] as const;
export const HUNT_DECLINE_REASONS = ["not_it", "gone", "too_far", "other"] as const;

/** What a find must show: one to four of HUNT_NEEDS, no repeats. */
function huntNeeds(a: Args): string[] {
  const v = a.huntNeeds;
  if (!Array.isArray(v) || v.length === 0 || v.length > HUNT_NEEDS.length) throw bad("huntNeeds");
  if (v.some((x) => typeof x !== "string" || !(HUNT_NEEDS as readonly string[]).includes(x))) throw bad("huntNeeds");
  return [...new Set(v as string[])];
}

/**
 * A plain storage path the caller saves on a row must be in their own folder, like createTask's media (B59):
 * the read rule opens a file to anyone who can see the row, so a path into someone else's folder would share
 * their private file. "media:<id>" references are checked separately with assertOwnImage.
 */
function assertOwnFolder(ctx: Ctx, path: unknown, field: string): void {
  if (typeof path !== "string" || !path.startsWith(`${ctx.userId}/`) || path.includes("..")) throw bad(field);
}

/** A find's photo: the finder's own finished picture ("media:<id>", uploaded for proof) or a file in their own folder. */
async function huntPhoto(ctx: Ctx, a: Args): Promise<string | null> {
  const path = strOrNull(a, "photoPath", 300);
  if (path === null) return null;
  if (isMediaRef(path)) {
    await assertOwnImage(ctx, path, ["proof"]);
    return path;
  }
  if (!path.startsWith(`${ctx.userId}/`) || path.includes("..")) throw bad("photoPath");
  return path;
}

/** A quote, a proof summary or a worker bio: anything the app would have hidden is refused. */
function refuseHiddenContacts(text: unknown): void {
  if (typeof text !== "string" || text === "") return;
  if (maskContacts(text).masked) {
    throw new OpError("Phone numbers, emails, links and chat handles can’t be shared here. They are shared automatically once a task starts.", CONTACT_CODE);
  }
}

/** A name or username is shown to strangers, so it must not smuggle a number or an email out. */
function refuseContactInName(name: unknown): void {
  if (typeof name === "string" && nameCarriesContact(name)) {
    throw new OpError("A name can’t contain a phone number or an email address.", CONTACT_CODE);
  }
}

/** Statuses from which contacts are open to both sides in chat (the same list the chat screen uses). */
const CONTACTS_OPEN = ["TASK_STARTED", "OVERDUE", "WORK_DONE", "REVISION_REQUESTED", "COMPLETED", "AUTO_COMPLETED", "DISPUTED"];

const PUSH_PLATFORMS = ["ios", "android", "web", "windows", "macos"] as const;
const INSTALL_ID = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Note which install this call came from (migration 092): platform and app
 * version from the request headers, the rest from the app. The headers win
 * over the arguments, so an old build that sends neither still records what
 * it says about itself.
 */
async function noteDevice(ctx: Ctx, a: Args, push: boolean) {
  const installId = str(a, "installId", 64, 8);
  if (!INSTALL_ID.test(installId)) throw bad("installId");
  const platform = ctx.client?.platform ?? oneOf(a, "platform", PUSH_PLATFORMS);
  take(await ctx.db.rpc("record_device", {
    p_install_id: installId,
    p_platform: platform,
    p_app_version: ctx.client?.appVersion ?? strOrNull(a, "appVersion", 32),
    p_os_version: strOrNull(a, "osVersion", 64),
    p_push: push,
  }));
}

/** A deadline, or null. Not already past (a few minutes of clock difference are allowed), and not years away. */
function dueAtOrNull(a: Args, key = "dueAt"): string | null {
  const iso = isoOrNull(a, key);
  if (iso === null) return null;
  const t = Date.parse(iso);
  if (t < Date.now() - 5 * 60_000 || t > Date.now() + 3 * 365 * 86_400_000) throw bad(key);
  return iso;
}

/** The top-up a poster picked on the Budget step: one of the bar's steps, 0 when not sent (the old app). */
function topUpPct(a: Args): number {
  const v = a.topUpPct ?? 0;
  if (!(TOP_UP_PCTS as readonly unknown[]).includes(v)) throw bad("topUpPct");
  return v as number;
}

/**
 * A place typed with a door number ("Flat 402, Test Towers, Madhapur, Hyderabad") is two things: the area, which
 * anyone may see, and the line itself, which only the poster and the person hired may. The label that goes into
 * the public column is the area; the full line goes to the owner-only table (migration 126). Found 2026-10-24:
 * the whole line was public to every signed-in person and only the screens hid it.
 */
export function splitPlace(raw: string | null): { label: string | null; address: string | null } {
  if (raw === null) return { label: null, address: null };
  const area = roughPlace(raw);
  return { label: area, address: area === raw ? null : raw };
}

/** Keep the typed address in the owner-only table. Best-effort: the task is already saved with only its area public. */
async function keepAddress(ctx: Ctx, taskId: unknown, address: string | null): Promise<void> {
  if (typeof taskId !== "string") return;
  await ctx.db.rpc("set_task_address", { p_task_id: taskId, p_address: address });
}

const taskOnly = (a: Args) => ({ p_task_id: uuid(a, "taskId") });

/** 292: the offers a poster invites, each with the price they saw (B53). At most 10 here; the database caps it lower. */
function invitePicks(a: Args): { p_bid_ids: string[]; p_prices: number[] } {
  const v = a.invites;
  if (!Array.isArray(v) || v.length === 0 || v.length > 10) throw bad("invites");
  const ids: string[] = [];
  const prices: number[] = [];
  for (const x of v) {
    if (!x || typeof x !== "object" || Array.isArray(x)) throw bad("invites");
    ids.push(uuid(x as Args, "bidId"));
    prices.push(priceMinor(x as Args, "priceMinor", 1, PRICE_LIMITS.MAX_MINOR));
  }
  return { p_bid_ids: ids, p_prices: prices };
}

/**
 * Photos on a help request message (migration 280): up to 3 "media:<id>" refs or storage paths, absent = none.
 * Only the shape is checked here; the database accepts only the caller's own finished photos.
 */
const supportPhotos = (a: Args): string[] => {
  const v = strings(a, "attachments", 3, 300);
  if (v.some((s) => s.trim() === "")) throw bad("attachments");
  return [...new Set(v)];
};
/**
 * A video must say how long it is, and 60 seconds is the most (S1-12, S4-21). A picture carries no length.
 * Returns the length to store: whole seconds for a video, null for a picture.
 */
export function videoSeconds(media: { kind?: unknown; seconds?: unknown } | null | undefined): number | null {
  if (media == null || media.kind !== "video") return null;
  const s = media.seconds;
  if (typeof s !== "number" || !Number.isFinite(s) || s <= 0) {
    throw new OpError(`We could not read how long that video is. Pick a video of up to ${MEDIA.MAX_VIDEO_SECONDS} seconds.`, "BAD_ARGS");
  }
  if (s > MEDIA.MAX_VIDEO_SECONDS) {
    throw new OpError(`Videos can be up to ${MEDIA.MAX_VIDEO_SECONDS} seconds. Pick a shorter one.`, "BAD_ARGS");
  }
  return Math.max(1, Math.round(s));
}

/**
 * The steps of a task, each { title, pct } with the shares adding up to 100 (S1-13). Anything else is refused;
 * only title and pct are kept, and a title may not carry a phone number or a link.
 */
export function cleanMilestones(v: unknown): { title: string; pct: number }[] {
  if (!Array.isArray(v) || v.length > 50) throw bad("milestones");
  const out = v.map((m) => {
    if (!m || typeof m !== "object" || Array.isArray(m)) throw bad("milestones");
    const { title, pct } = m as { title?: unknown; pct?: unknown };
    if (typeof title !== "string" || typeof pct !== "number" || !Number.isFinite(pct) || pct < 0 || pct > 100) throw bad("milestones");
    const t = title.trim();
    if (t.length < 1 || t.length > 100) throw bad("milestones");
    refuseContacts(t);
    return { title: t, pct };
  });
  if (out.length > 0 && Math.abs(out.reduce((n, m) => n + m.pct, 0) - 100) > 0.01) {
    throw new OpError("The steps of the task must add up to 100%.", "BAD_ARGS");
  }
  return out;
}

/** An offer's "Why you" note and time to finish, checked here as well as in the form (S5-12, S5-13, L2-4). */
function offerTerms(a: Args): { message: string | null; minutes: number } {
  const message = strOrNull(a, "message", 2000);
  if (message !== null && message.length < OFFER_LIMITS.PITCH_MIN) {
    throw new OpError(`Tell the customer a little more: at least ${OFFER_LIMITS.PITCH_MIN} characters.`, "BAD_ARGS");
  }
  const v = a.timeLimitMinutes;
  if (typeof v !== "number" || !Number.isInteger(v) || v < OFFER_LIMITS.MIN_MINUTES) {
    throw new OpError("Enter a time of at least 1 minute.", "BAD_ARGS");
  }
  if (v > OFFER_LIMITS.MAX_MINUTES) {
    throw new OpError(`The longest time you can offer is ${OFFER_LIMITS.MAX_MINUTES / 1440} days.`, "BAD_ARGS");
  }
  return { message, minutes: v };
}

const description = (a: Args) => (typeof a.description === "string" ? a.description.slice(0, 20000) : "");

/** A position for the people map: an object with a latitude and a longitude inside their real ranges. */
function spotOf(v: unknown): { lat: number; lng: number } {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw bad("spot");
  const o = v as Args;
  return { lat: num(o, "lat", -90, 90), lng: num(o, "lng", -180, 180) };
}

/**
 * Files attached to feedback (migration 206): up to three, each { path, kind, name }, a photo or a
 * PDF the caller uploaded. Only the shape is checked here; the database checks the files themselves
 * (owner, finished upload, type, 5 MB) in private.feedback_clean_attachments.
 */
const FEEDBACK_FILES_MAX = 3;
function feedbackFiles(a: Args): { path: string; kind: "image" | "file"; name: string }[] {
  const raw = a.attachments;
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw bad("attachments");
  if (raw.length > FEEDBACK_FILES_MAX) throw new OpError(`You can attach up to ${FEEDBACK_FILES_MAX} files`, "BAD_ARGS");
  return raw.map((f) => {
    if (!f || typeof f !== "object" || Array.isArray(f)) throw bad("attachments");
    const item = f as Args;
    return {
      path: str(item, "path", 300),
      kind: oneOf(item, "kind", ["image", "file"] as const),
      name: item.name == null ? "" : str(item, "name", 80, 0),
    };
  });
}

export const WRITE_OPS: Record<string, Op> = {
  /** Add a skill or category of the caller's own, unless one that means the same already exists. */
  addCatalogTerm: async (ctx, a) => {
    const kind = catalogKind(a);
    const text = str(a, "text", 60);
    const refused = catalogContactRefusal(kind, text);
    if (refused) return refused;
    const res = await catalogCall(ctx, "catalog_add_for", { ...(await catalogArgs(kind, text)), p_force: bool(a, "force") });
    const out = catalogRefusal(kind, take(res, (e) =>
      /catalog_daily_limit/i.test(e.message ?? "")
        ? new OpError("You can add up to 10 new skills or categories a day. Try again tomorrow.", "RATE_LIMITED")
        : toOpError(e)));
    void ctx.catalogEmbeddings?.().catch(() => {});
    return out;
  },
  /** Hide (or show again) a skill learned from finished jobs, on the caller's own profile (migration 293). */
  hideLearnedSkill: rpcOp("set_learned_skill_hidden", (a) => ({
    p_category_key: str(a, "categoryKey", 80),
    p_hidden: bool(a, "hidden", true),
  })),
  // ---- the task lifecycle, where money moves (all decided in SQL) ----
  // The price the poster saw (B53, migration 167): the database refuses when the offer no longer
  // says that. Old app builds send no price and keep the two-argument call.
  lockBid: async (ctx, a) => {
    const args: Record<string, unknown> = {
      p_bid_id: uuid(a, "bidId"),
      p_payout_mode: oneOf(a, "payoutMode", ["one_time", "milestones"], "one_time"),
    };
    if (a.expectedPriceMinor != null) args.p_expected_price_minor = int(a, "expectedPriceMinor", 0, MONEY_MAX);
    // The finish date the poster saw (227). Sent at all (null = "the offer had no date") means
    // check it; not sent (old builds) keeps the old call, with no date check.
    if (Object.prototype.hasOwnProperty.call(a, "expectedDueAt")) {
      args.p_expected_price_minor ??= null;
      args.p_check_due = true;
      args.p_expected_due_at = isoOrNull(a, "expectedDueAt");
    }
    return take(await ctx.db.rpc("lock_bid", args), offerChangedRefusal);
  },
  dropUnpaidHire: rpcOp("plan_b_drop_unpaid_hire", taskOnly),
  // 292: pay once, invite several, the first to accept gets the task.
  inviteHelpers: rpcOp("plan_b_invite", (a) => ({ ...taskOnly(a), ...invitePicks(a) })),
  cancelInvite: rpcOp("plan_b_cancel_invite", (a) => ({ ...taskOnly(a), p_worker: uuidOrNull(a, "workerId") })),
  acceptInvite: rpcOp("plan_b_accept_invite", taskOnly),
  declineInvite: rpcOp("plan_b_decline_invite", taskOnly),
  // 328: the worker takes back their offer while nobody is hired from it; the customer declines one.
  withdrawOffer: rpcOp("withdraw_offer", taskOnly),
  declineOffer: rpcOp("decline_offer", (a) => ({ p_bid_id: uuid(a, "bidId") })),
  payTaskFromWallet: rpcOp("pay_task_from_wallet", taskOnly),
  startTask: rpcOp("start_task", taskOnly),
  markWorkDone: rpcOp("mark_work_done", taskOnly),
  confirmRelease: rpcOp("confirm_release", taskOnly),
  requestRevision: rpcOp("request_revision", (a) => ({ ...taskOnly(a), p_note: strOrNull(a, "note", 2000) })),
  cancelTask: rpcOp("cancel_task", (a) => ({ ...taskOnly(a), p_reason: strOrNull(a, "reason", 2000) })),
  openDispute: rpcOp("open_dispute", (a) => ({ ...taskOnly(a), p_reason: strOrNull(a, "reason", 2000) })),
  submitReview: rpcOp("submit_review", (a) => ({
    ...taskOnly(a),
    p_rating: int(a, "rating", 1, 5),
    p_comment: strOrNull(a, "comment", 2000),
  })),
  removeListing: async ({ db }, a) => {
    take(await db.rpc("remove_listing", taskOnly(a)));
    return null;
  },

  // ---- earnings and payouts ----
  settleClearedEarnings: rpcOp("settle_my_cleared_earnings"),

  /**
   * The request and the debit happen in one locked SQL transaction; the bank
   * transfer is then handed to RazorpayX straight away. If that hand-off fails
   * the request simply waits for an admin -- it is never lost.
   */
  requestWithdrawal: async (ctx, a) => {
    const args = {
      p_amount_minor: int(a, "amountMinor", 1, MONEY_MAX),
      p_destination: strOrNull(a, "destination", 200),
      p_destination_id: uuidOrNull(a, "destinationId"),
    };
    // "Pause all money" (admin, migration 195) stops withdrawals too (B1, migration 256). The database refuses
    // as well; this only gives the app a code it can act on.
    const mode = await ctx.db.rpc("my_money_mode");
    if (!mode.error && (mode.data as { paused?: unknown } | null)?.paused === true) {
      throw new OpError(WITHDRAWALS_PAUSED, "MONEY_PAUSED");
    }
    const row = take<{ id: string }>(await ctx.db.rpc("request_withdrawal", args));
    if (row?.id && ctx.callFunction) await ctx.callFunction("razorpayx-payouts", { action: "send", payoutId: row.id });
    return row;
  },
  cancelWithdrawal: rpcOp("cancel_withdrawal", (a) => ({ p_payout_id: uuid(a, "payoutId") })),
  setDefaultPayoutDestination: rpcOp("set_default_payout_destination", (a) => ({
    p_destination_id: uuid(a, "destinationId"),
  })),

  addPayoutDestination: async ({ db, userId }, a) => {
    const kind = oneOf(a, "kind", ["upi", "bank"]);
    const row = {
      user_id: userId,
      kind,
      label: strOrNull(a, "label", 60) ?? (kind === "upi" ? "UPI" : "Bank"),
      upi_id: kind === "upi" ? str(a, "upiId", 100) : null,
      account_name: kind === "bank" ? str(a, "accountName", 100) : null,
      account_number: kind === "bank" ? str(a, "accountNumber", 40) : null,
      // IFSC is always upper case; storing lower case breaks the format check for no reason.
      ifsc: kind === "bank" ? str(a, "ifsc", 20).toUpperCase() : null,
    };
    return rows(await db.from("payout_destinations").insert(row).select())[0] ?? null;
  },
  removePayoutDestination: async ({ db, userId }, a) => {
    take(await db.from("payout_destinations").delete().eq("id", uuid(a, "id")).eq("user_id", userId).select());
    return null;
  },

  // ---- promotions and ads ----
  startPromotion: rpcOp("start_promotion", (a) => ({
    ...taskOnly(a),
    p_days: int(a, "days", 1, 30),
    p_amount_minor: int(a, "amountMinor", 1, MONEY_MAX),
  })),
  activatePromotion: rpcOp("activate_promotion", (a) => ({
    p_promotion_id: uuid(a, "promotionId"),
    p_payment_id: uuid(a, "paymentId"),
  })),
  cancelPromotion: rpcOp("cancel_promotion", (a) => ({ p_promotion_id: uuid(a, "promotionId") })),
  /** Best-effort: a feed that renders must not fail because delivery could not be logged. */
  recordAdImpression: async ({ db }, a) => {
    await db.rpc("record_ad_impression", taskOnly(a));
    return null;
  },
  recordAdClick: async ({ db }, a) => {
    await db.rpc("record_ad_click", taskOnly(a));
    return null;
  },
  /** Free and best-effort (migration 203): one showing of a promoted post that is not a top place, and where. */
  recordPromoView: async ({ db }, a) => {
    await db.rpc("record_promo_view", {
      ...taskOnly(a),
      p_surface: oneOf(a, "surface", ["list", "home", "map", "search", "alert", "detail", "other"], "other"),
      p_top: bool(a, "top"),
    });
    return null;
  },
  /** Change my push switches or task alert choices (migration 322); a missing key keeps its value. */
  setNotificationSettings: rpcOp("notification_settings_set", (a) => {
    const opt = (k: string) => (a[k] == null ? null : bool(a, k));
    return {
      p_offers: opt("offers"), p_messages: opt("messages"), p_updates: opt("updates"), p_tips: opt("tips"),
      p_alerts_on: opt("alertsOn"),
      p_alerts_per_day: a.alertsPerDay == null ? null : int(a, "alertsPerDay", 1, 5),
      p_pause_days: a.pauseDays == null ? null : int(a, "pauseDays", 0, 7),
    };
  }),
  setPromoAlerts: rpcOp("set_promo_alerts", (a) => ({ p_on: bool(a, "on", true) })),

  // ---- posts, quotes, proof and chat ----
  createTask: async (ctx, a) => {
    const { db, userId } = ctx;
    const media = a.media as { kind?: unknown; path?: unknown; seconds?: unknown } | null | undefined;
    if (
      media != null &&
      (typeof media !== "object" || !["image", "video"].includes(String(media.kind)) ||
        typeof media.path !== "string" || !(isMediaRef(media.path) || media.path.startsWith(`${userId}/`)))
    ) {
      throw bad("media");
    }
    // A picture in ImageKit is a "media:<id>" reference, and must be the poster's own finished upload.
    if (media != null && isMediaRef(media.path)) await assertOwnImage(ctx, media.path, ["task"]);
    const milestones = cleanMilestones(a.milestones ?? []);
    const seconds = videoSeconds(media);
    refuseContacts(a.title);
    refuseContacts(description(a));
    const place = splitPlace(strOrNull(a, "locLabel", 200));
    const row = {
      poster_id: userId,
      pillar: str(a, "pillar", 40),
      title: str(a, "title", 300),
      description: description(a),
      // A request needs at least the smallest amount; a service listing may say "from 0" while it is being set up.
      benchmark_minor: a.kind === "service"
        ? priceMinor(a, "benchmarkMinor", 0, PRICE_LIMITS.MAX_MINOR)
        : priceMinor(a, "benchmarkMinor", PRICE_LIMITS.MIN_MINOR, PRICE_LIMITS.MAX_MINOR),
      time_limit_minutes: int(a, "timeLimitMinutes", 0, 10_000_000),
      // 'emergency' (migration 267) is what the red Emergency sheet posts; only a request can be one.
      // 'unique' is no longer a flag (migration 321, Unique option 2): an older app may still send it, and gets 'none'.
      flag: uniqueIsNotAFlag(oneOf(a, "flag", a.kind === "service" ? ["none", "urgent", "unique"] : ["none", "urgent", "unique", "emergency"], "none")),
      media_kind: media?.kind ?? null,
      media_path: media?.path ?? null,
      media_seconds: seconds,
      loc_label: place.label,
      loc_lat: coordOrNull(a, "locLat", 90),
      loc_lng: coordOrNull(a, "locLng", 180),
      category: strOrNull(a, "category", 100),
      skills: strings(a, "skills"),
      difficulty: a.difficulty == null ? null : oneOf(a, "difficulty", ["easy", "medium", "hard"]),
      assignment_mode: oneOf(a, "assignmentMode", ["bids", "auto"], "bids"),
      due_at: dueAtOrNull(a),
      milestones,
      kind: oneOf(a, "kind", ["request", "service"], "request"),
      // Only the top-up bar's own steps; benchmark_minor already includes it.
      topup_pct: topUpPct(a),
      // Priced per hour, day or month (owner, 2 Dec 2026): benchmark_minor stays the total, checked below.
      // Old builds send no unit: a whole-task price, as before.
      price_unit: a.priceUnit == null ? "task" : String(a.priceUnit),
      price_qty: a.priceQty == null ? null : (a.priceQty as number),
      // The options the poster switched on (migration 134). The database sets the
      // time windows itself and refuses any combination it does not accept.
      ...posterOptions(ctx, a),
      // The Only on TaskDrop kind it started from (migration 321): a request only. The badge itself is worked out
      // by the database (tasks.only_on_taskdrop), so the app never sets it.
      ...(a.idea == null || a.kind === "service" ? {} : { idea_kind: oneOf(a, "idea", IDEA_KINDS) }),
    };
    // The unit is one of the four, the count is in range, and the total is exactly the rate times the count.
    const unitProblem = priceUnitProblem({ unit: row.price_unit, qty: row.price_qty, rateMinor: a.priceRateMinor, totalMinor: row.benchmark_minor });
    if (unitProblem) throw new OpError(unitProblem, "BAD_ARGS");
    if (row.price_unit !== "task" && row.kind !== "request") throw new OpError("Only a request can be priced per hour, day or month", "BAD_ARGS");
    // Crew: one row per helper, the budget split evenly between them.
    const crewSize = a.crewSize == null ? 1 : int(a, "crewSize", 1, 10);
    const each = Math.floor(row.benchmark_minor / crewSize);
    // The remainder of an uneven split goes to the first helper, so the slots add up to the poster's budget (S1-14).
    const extra = row.benchmark_minor - each * crewSize;
    if (crewSize > 1 && each < PRICE_LIMITS.MIN_MINOR) {
      throw new OpError(
        `Each helper must get at least ₹${PRICE_LIMITS.MIN_MINOR / 100}. Raise the budget or ask for fewer people.`,
        "BAD_ARGS",
      );
    }
    const crewId = crewSize > 1 ? crypto.randomUUID() : null;
    const slots = crewId
      ? Array.from({ length: crewSize }, (_, i) => ({ ...row, benchmark_minor: each + (i === 0 ? extra : 0), crew_id: crewId, crew_size: crewSize, crew_slot: i + 1 }))
      : [row];
    // Auto-hire accepts an offer the moment it arrives and pays for it from the
    // poster's wallet, so a poster who cannot cover it cannot post one. Said in
    // the same words lockBid uses, so the app offers the same "add money" step.
    // Plan B: no wallet; each hire is paid at the payment company when it is made.
    if (row.assignment_mode === "auto" && !(await planBOn(ctx))) {
      const { posterFee } = await readFees(ctx);
      const need = slots.reduce((sum, s) => sum + Math.round(s.benchmark_minor * (1 + posterFee)), 0);
      const wallet = take<{ balance_minor?: number } | null>(
        await db.from("wallets").select("balance_minor").eq("user_id", userId).maybeSingle(),
      );
      const short = need - Number(wallet?.balance_minor ?? 0);
      if (short > 0) throw new OpError("Not enough money in your wallet", "WALLET_SHORT", String(short));
    }
    const madeRows = rows(await db.from("tasks").insert(slots.length === 1 ? row : slots).select(TASK_PARTY_SELECT));
    if (place.address) {
      for (const m of madeRows) await keepAddress(ctx, (m as { id?: unknown }).id, place.address);
    }
    // Its search fingerprint is made in the background (smart search).
    ctx.searchFill?.();
    // The first slot stands for the whole crew; the rest share its crew_id.
    return [...madeRows].sort((x, y) => Number(x.crew_slot ?? 0) - Number(y.crew_slot ?? 0))[0] ?? null;
  },

  updateListing: async (ctx, a) => {
    const { db } = ctx;
    const place = splitPlace(strOrNull(a, "locLabel", 200));
    refuseContacts(a.title);
    refuseContacts(description(a));
    const row = rows(
      await db
        .from("tasks")
        .update({
          title: str(a, "title", 300),
          description: description(a),
          // A service's price is optional (owner, 1 Dec 2026): 0 is "no price, ask me for a quote" (the tasks
          // check allows it for services, migration 148); any other price is at least the smallest amount.
          benchmark_minor: a.priceMinor === 0 ? 0 : priceMinor(a, "priceMinor", PRICE_LIMITS.MIN_MINOR, PRICE_LIMITS.MAX_MINOR),
          time_limit_minutes: int(a, "deliveryDays", 0, 3650) * 1440,
          category: strOrNull(a, "category", 100),
          loc_label: place.label,
          loc_lat: coordOrNull(a, "locLat", 90),
          loc_lng: coordOrNull(a, "locLng", 180),
        })
        .eq("id", uuid(a, "id"))
        .eq("kind", "service")
        .select(TASK_PARTY_SELECT),
    )[0];
    if (!row) throw new OpError("This service can no longer be edited", "NOT_FOUND");
    await keepAddress(ctx, (row as { id?: unknown }).id, place.address);
    ctx.searchFill?.();
    return row;
  },

  placeBid: async ({ db, userId }, a) => {
    refuseHiddenContacts(a.message);
    const terms = offerTerms(a);
    return rows(
      await db
        .from("bids")
        .insert({
          task_id: uuid(a, "taskId"),
          worker_id: userId,
          price_minor: priceMinor(a, "priceMinor", PRICE_LIMITS.MIN_MINOR, PRICE_LIMITS.MAX_MINOR),
          time_limit_minutes: terms.minutes,
          message: terms.message,
          // The worker's own finish date (plan 1.19 J, migration 216). Old builds send none.
          ...(a.proposedDueAt != null ? { proposed_due_at: dueAtOrNull(a, "proposedDueAt") } : {}),
        })
        .select(BID_SELECT),
      quoteRefusal,
    )[0] ?? null;
  },

  updateBid: async ({ db }, a) => {
    refuseHiddenContacts(a.message);
    const terms = offerTerms(a);
    const row = rows(
      await db
        .from("bids")
        .update({
          price_minor: priceMinor(a, "priceMinor", PRICE_LIMITS.MIN_MINOR, PRICE_LIMITS.MAX_MINOR),
          time_limit_minutes: terms.minutes,
          message: terms.message,
          // Only when sent, so an old build editing its offer keeps the date it had.
          ...("proposedDueAt" in a ? { proposed_due_at: dueAtOrNull(a, "proposedDueAt") } : {}),
        })
        .eq("id", uuid(a, "bidId"))
        .eq("is_locked", false)
        .select(BID_SELECT),
      quoteRefusal,
    )[0];
    if (!row) throw new OpError("This offer was already accepted, so it can no longer be changed", "LOCKED");
    return row;
  },

  submitProof: async (ctx, a) => {
    const { db, userId } = ctx;
    const files = a.files ?? [];
    // The table holds at most 10 files and 2000 characters; say so in words instead of a raw constraint error (B98).
    if (Array.isArray(files) && files.length > PROOF_LIMITS.FILES_MAX) {
      throw new OpError(`Add at most ${PROOF_LIMITS.FILES_MAX} files to one proof`, "BAD_ARGS");
    }
    if (typeof a.summary === "string" && a.summary.trim().length > PROOF_LIMITS.SUMMARY_MAX) {
      throw new OpError(`Keep the summary to at most ${PROOF_LIMITS.SUMMARY_MAX} characters`, "BAD_ARGS");
    }
    if (
      !Array.isArray(files) ||
      files.some((f) => !f || typeof f !== "object" || typeof (f as { path?: unknown }).path !== "string")
    ) {
      throw bad("files");
    }
    for (const f of files as { path: string }[]) {
      if (isMediaRef(f.path)) await assertOwnImage(ctx, f.path, ["proof"]);
      else assertOwnFolder(ctx, f.path, "files");
    }
    refuseHiddenContacts(a.summary);
    // The table wants at least 10 characters; say so in words instead of "check what you entered" (P2-40).
    if (typeof a.summary !== "string" || a.summary.trim().length < PROOF_LIMITS.SUMMARY_MIN) {
      throw new OpError(`Write at least ${PROOF_LIMITS.SUMMARY_MIN} characters about what you did`, "BAD_ARGS");
    }
    return rows(
      await db
        .from("task_proofs")
        .insert({ task_id: uuid(a, "taskId"), worker_id: userId, summary: str(a, "summary", PROOF_LIMITS.SUMMARY_MAX, 0), files })
        .select(PROOF_SELECT),
    )[0] ?? null;
  },

  sendMessage: async (ctx, a) => {
    const { db } = ctx;
    const body = str(a, "body", 10000);
    // The phone's own id for this message (migration 278): a retry carries the same one and is saved once.
    const clientId = uuidOrNull(a, "clientId");
    // A chat photo kept in ImageKit is "::media::media:<id>", and must be the sender's own.
    if (body.startsWith("::media::media:")) await assertOwnImage(ctx, body.slice("::media::".length), ["chat"]);
    // Any other chat photo is a plain storage path, and must be in the sender's own folder (B59).
    else if (body.startsWith("::media::")) assertOwnFolder(ctx, body.slice("::media::".length), "body");
    // 1.19 row B (migration 215): only while the task is locked to the two of them, and for 48 hours after it
    // is completed. The insert policy refuses a send outside that, and insertChatMessage reads why (CHAT_CLOSED)
    // only then, so a plain send is one round trip (F6).
    const taskId = uuid(a, "taskId");
    // Until the work starts, contact details stay inside TaskDrop. The task is only looked up when the text needs it.
    if (!body.startsWith("::media::") && findContactIssue(body)) {
      // A closed chat says so first, as it always did.
      await assertChatOpen(ctx, taskId);
      const t = rows(await db.from("tasks").select("status").eq("id", taskId))[0] as { status?: string } | undefined;
      if (!t?.status || !CONTACTS_OPEN.includes(t.status)) {
        throw new OpError(
          "Phone numbers, emails, links, chat handles and addresses can’t be shared until the work starts. Keep talking here — it keeps your payment protected.",
          CONTACT_CODE,
        );
      }
    }
    const saved = await insertChatMessage(ctx, taskId, body, clientId);
    // Payment-dodge check (F.19): never blocks; files the message for staff in the background.
    const savedId = (saved as { id?: unknown } | null)?.id;
    if (ctx.chatGuard && typeof savedId === "string" && !body.startsWith("::media::")) ctx.chatGuard(savedId, body);
    return saved;
  },

  /** The crew's shared chat. Row level security admits only the poster and the people hired. */
  sendCrewMessage: async (ctx, a) => {
    const body = str(a, "body", 2000);
    refuseHiddenContacts(body);
    return take(
      await ctx.db.from("crew_messages").insert({ crew_id: uuid(a, "crewId"), sender_id: ctx.userId, body }).select().single(),
    );
  },

  /** Repeat on or off for one of your own tasks, at any stage but cancelled (a crew job cannot repeat). */
  setRepeat: async (ctx, a) => {
    const every = a.every == null ? null : oneOf(a, "every", ["week", "month"]);
    const taskId = uuid(a, "taskId");
    take(await ctx.db.rpc("set_task_repeat", { p_task_id: taskId, p_every: every }));
    return { id: taskId, repeat_every: every };
  },
  /**
   * A new date on an open post, or none: an open task (plan 1.19 J and K, migration 216). The database
   * checks it is the poster's own OPEN post and moves a crew's open posts together.
   */
  setTaskDue: async (ctx, a) => {
    const taskId = uuid(a, "taskId");
    const dueAt = dueAtOrNull(a);
    take(await ctx.db.rpc("set_task_due", { p_task_id: taskId, p_due_at: dueAt }));
    return { id: taskId, due_at: dueAt };
  },
  /**
   * Move a finished task to the Closed tab of My tasks, or back to Completed (owner video notes 5 Dec, migration
   * 325). Only a filing flag: the status stays COMPLETED. The database checks it is the caller's own completed task.
   */
  setTaskClosed: async (ctx, a) => {
    const taskId = uuid(a, "taskId");
    if (typeof a.closed !== "boolean") throw bad("closed");
    const at = take(await ctx.db.rpc("set_task_poster_closed", { p_task_id: taskId, p_closed: a.closed }));
    return { id: taskId, poster_closed_at: (at as string | null) ?? null };
  },
  /**
   * "Top up" on an open post (D31, migration 194): raise the top-up to a bigger step. The database decides
   * everything (own open request only, upward only, new price, crew slots, the ₹1,00,00,000 cap, migration 326). An auto-hire task
   * pays from the wallet the moment an offer arrives, so, like createTask, the wallet must cover the new amount.
   */
  raiseTopUp: async (ctx, a) => {
    const taskId = uuid(a, "taskId");
    const pct = topUpPct(a);
    if (pct === 0) throw bad("topUpPct");
    const task = take<{ assignment_mode?: string; crew_id?: string | null } | null>(
      await ctx.db.from("tasks").select("assignment_mode,crew_id").eq("id", taskId).eq("poster_id", ctx.userId).maybeSingle(),
    );
    if (task?.assignment_mode === "auto" && !(await planBOn(ctx))) {
      const slots = rows<{ benchmark_minor: number; topup_pct: number }>(
        task.crew_id
          ? await ctx.db.from("tasks").select("benchmark_minor,topup_pct").eq("crew_id", task.crew_id).eq("status", "OPEN")
          : await ctx.db.from("tasks").select("benchmark_minor,topup_pct").eq("id", taskId),
      );
      const { posterFee } = await readFees(ctx);
      const need = slots.reduce((sum, s) => {
        const raised = Math.round((s.benchmark_minor / (1 + s.topup_pct / 100)) * (1 + pct / 100) / 100) * 100;
        return sum + Math.round(Math.max(raised, s.benchmark_minor) * (1 + posterFee));
      }, 0);
      const wallet = take<{ balance_minor?: number } | null>(
        await ctx.db.from("wallets").select("balance_minor").eq("user_id", ctx.userId).maybeSingle(),
      );
      const short = need - Number(wallet?.balance_minor ?? 0);
      if (short > 0) throw new OpError("Not enough money in your wallet", "WALLET_SHORT", String(short));
    }
    const out = rows<{ id: string; topup_pct: number; benchmark_minor: number }>(
      await ctx.db.rpc("raise_task_topup", { p_task_id: taskId, p_pct: pct }),
    );
    return out[0] ?? null;
  },

  // ---- City Hunt (migration 158): every rule and every rupee is decided in SQL ----
  /** "I'm looking": counted on the Hunt's card and page. */
  huntLook: rpcOp("hunt_look", (a) => ({ p_task: uuid(a, "taskId") })),
  /** A find: a photo taken now, the place's name, where the finder stands, a price, a short note. */
  huntSendFind: async (ctx, a) => {
    const taskId = uuid(a, "taskId");
    const photo = await huntPhoto(ctx, a);
    const lat = coordOrNull(a, "lat", 90);
    const lng = coordOrNull(a, "lng", 180);
    if ((lat === null) !== (lng === null)) throw bad("lat");
    return take(await ctx.db.rpc("hunt_send_find", {
      p_task: taskId,
      p_photo_path: photo,
      p_place_name: strOrNull(a, "placeName", 120),
      p_lat: lat,
      p_lng: lng,
      p_price_note: strOrNull(a, "priceNote", 60),
      p_note: strOrNull(a, "note", 300),
    }));
  },
  /**
   * "This is it": pays the finder through the normal job steps in one transaction (lock_bid, start_task,
   * mark_work_done, confirm_release). A short wallet answers "Not enough money in your wallet" with the
   * shortfall, like lockBid, so the app offers the same top-up.
   */
  huntAcceptFind: rpcOp("hunt_accept_find", (a) => ({ p_find: uuid(a, "findId") })),
  huntDeclineFind: rpcOp("hunt_decline_find", (a) => ({
    p_find: uuid(a, "findId"),
    p_reason: oneOf(a, "reason", HUNT_DECLINE_REASONS),
  })),
  huntAskPart: rpcOp("hunt_ask_part", (a) => ({ p_find: uuid(a, "findId"), p_part: oneOf(a, "part", HUNT_NEEDS) })),

  /** A helper's own weekly earnings goal (Streaks). Null clears it. */
  setWeeklyGoal: async (ctx, a) => {
    const goal = a.goalMinor == null ? null : int(a, "goalMinor", 0, 100_000_000);
    const row = rows(
      await ctx.db.from("profiles").update({ weekly_goal_minor: goal }).eq("id", ctx.userId).select("weekly_goal_minor"),
    )[0];
    if (!row) throw new OpError("Could not save your goal", "NOT_FOUND");
    return row;
  },

  // ---- profile ----
  /** The setup/profile screen's fields. Only these columns, only your own row. */
  updateProfile: async (ctx, a) => {
    const patch: Record<string, unknown> = {};
    if (a.displayName !== undefined) {
      refuseContactInName(a.displayName);
      patch.display_name = str(a, "displayName", 80);
    }
    if (a.skills !== undefined) patch.skills = strings(a, "skills", PROFILE_LIMITS.MAX_SKILLS);
    // A saved place is public on a profile: the area only, never the door number.
    if (a.locLabel !== undefined) patch.loc_label = splitPlace(strOrNull(a, "locLabel", 200)).label;
    if (a.locLat !== undefined) patch.loc_lat = coordOrNull(a, "locLat", 90);
    if (a.locLng !== undefined) patch.loc_lng = coordOrNull(a, "locLng", 180);
    if (a.avatarUrl !== undefined) {
      patch.avatar_url = strOrNull(a, "avatarUrl", 500);
      if (isMediaRef(patch.avatar_url)) await assertOwnImage(ctx, patch.avatar_url, ["avatar"]);
      // An outside picture link (http/https) stays as it was; a storage path must be the caller's own (B59).
      else if (typeof patch.avatar_url === "string" && !/^https?:\/\//i.test(patch.avatar_url)) {
        assertOwnFolder(ctx, patch.avatar_url, "avatarUrl");
      }
    }
    // No payoutUpi: migration 073 took the legacy column off the editable list
    // (payout destinations replaced it), so writing it made the whole update fail.
    // A caller that still sends it has the field ignored, like any other unknown one.
    if (bool(a, "onboarded")) patch.onboarded_at = nowIso(ctx);
    const row = rows(await ctx.db.from("profiles").update(patch).eq("id", ctx.userId).select(PROFILE_OWNER_SELECT), profileRefusal)[0];
    if (!row) throw new OpError("Could not save your profile", "NOT_FOUND");
    return row;
  },

  updateProfileExtras: async (ctx, a) => {
    const patch: Record<string, unknown> = {};
    if (a.username !== undefined) {
      const u = strOrNull(a, "username", 40);
      // Everyone signed in keeps a username (plan 1.18, decision 51): it can be changed, never removed.
      if (!u) throw new OpError(USERNAME_REQUIRED_MESSAGE, "USERNAME_REQUIRED");
      refuseContactInName(u);
      if (u && RESERVED_USERNAMES.has(u.toLowerCase())) throw new OpError("That username is reserved. Pick another.", "DUPLICATE");
      patch.username = u ? u.toLowerCase() : null;
    }
    if (a.bio !== undefined) {
      const bio = strOrNull(a, "bio", 2000);
      refuseContacts(bio, "profile");
      patch.bio = bio;
    }
    if (a.workerBio !== undefined) {
      const workerBio = strOrNull(a, "workerBio", 2000);
      refuseHiddenContacts(workerBio);
      patch.worker_bio = workerBio;
    }
    if (bool(a, "workerOnboarded")) patch.worker_onboarded_at = nowIso(ctx);
    if (a.languages !== undefined) patch.languages = strings(a, "languages", PROFILE_LIMITS.MAX_LANGUAGES, 40);
    if (a.intent !== undefined) patch.intent = a.intent == null ? null : oneOf(a, "intent", ["post", "earn", "both"]);
    // Why they earn (migration 179), asked in worker onboarding.
    if (a.earnGoal !== undefined) patch.earn_goal = a.earnGoal == null ? null : oneOf(a, "earnGoal", ["business", "gig", "other"]);
    const row = rows(await ctx.db.from("profiles").update(patch).eq("id", ctx.userId).select(PROFILE_OWNER_SELECT), profileRefusal)[0];
    if (!row) throw new OpError("Could not save your profile", "NOT_FOUND");
    return row;
  },

  /**
   * "Has TaskDrop open." Best-effort; never fails the caller. An optional `spot` ({ lat, lng }, already snapped on
   * the device) is also handed to the database, which snaps it again and shows it only to the caller's people
   * (migration 159). Without `spot` this is exactly the old call: one presence update, nothing else.
   */
  touchPresence: async (ctx, a) => {
    const spot = a.spot == null ? null : spotOf(a.spot);
    try {
      await ctx.db.from("profiles").update({ last_seen_at: nowIso(ctx) }).eq("id", ctx.userId);
    } catch {
      /* presence is a nicety */
    }
    if (spot) {
      try {
        await ctx.db.rpc("map_spot_beat", { p_lat: spot.lat, p_lng: spot.lng });
      } catch {
        /* the spot is a nicety too (a database error comes back as a result, not a throw; this covers a thrown one) */
      }
    }
    return null;
  },

  /** Turn "show my spot to my people" on or off (migration 159). Off also deletes the live spot. */
  setMapSharing: rpcOp("map_sharing_set", (a) => {
    if (typeof a.on !== "boolean") throw bad("on");
    const notice = str(a, "notice", 20);
    if (!/^v\d+$/.test(notice)) throw bad("notice");
    return { p_on: a.on, p_notice: notice };
  }),

  /** Choose who may see my spot (migration 160): "people" (default) or "everyone" nearby. Sharing must already be on. */
  setMapAudience: rpcOp("map_audience_set", (a) => {
    const audience = str(a, "audience", 12);
    if (audience !== "people" && audience !== "everyone") throw bad("audience");
    const notice = str(a, "notice", 20);
    if (!/^v\d+$/.test(notice)) throw bad("notice");
    return { p_audience: audience, p_notice: notice };
  }),

  /** Delete the caller's live spot now (ghost mode), without changing the saved choice. */
  clearMapSpot: rpcOp("map_spot_clear"),

  recordBirthDate: rpcOp("record_birth_date", (a) => {
    const v = str(a, "birthDate", 10, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad("birthDate");
    return { p_birth_date: v };
  }),

  /** Did support correct this account's birth date (migration 335)? closeUnused deletes a just-made account when not. */
  useAgeFix: rpcOp("use_age_fix", (a) => ({ p_close_unused: a.closeUnused === true })),

  /**
   * Delete the caller's account (migration 087). The database empties it and
   * signs it out everywhere in one transaction, then hands back the storage
   * paths that no kept record needs; those go with the service role, because
   * the caller's own token stops working the moment the sessions are gone.
   */
  deleteMyAccount: async (ctx, a) => {
    const out = take<{ files?: unknown }>(await ctx.db.rpc("delete_my_account", {
      p_confirm: str(a, "confirm", 40),
    }));
    const files = Array.isArray(out?.files) ? out.files.filter((p): p is string => typeof p === "string") : [];
    if (files.length && ctx.removeOwnFiles) await ctx.removeOwnFiles(files);
    return { deleted: true };
  },

  /**
   * End the caller's sessions (migration 142). { all: true } ends every one including this device ("Sign out of all
   * devices"); { all: false } keeps this device (after a password change). The cutoff is written in the same step, so
   * the other devices' tokens stop working on their next call.
   */
  endMySessions: async (ctx, a) => {
    const all = bool(a, "all");
    const ended = take<number>(await ctx.db.rpc("end_my_sessions", { p_all: all }));
    return { ended: Number(ended ?? 0) };
  },

  registerPushToken: async (ctx, a) => {
    take(await ctx.db.rpc("register_push_token", {
      p_token: str(a, "token", 300),
      p_platform: oneOf(a, "platform", PUSH_PLATFORMS),
    }));
    // Which phone this is (platform, app version, OS, last seen). Newer
    // builds say; older ones simply don't, and registering still works.
    if (a.installId != null) {
      try {
        await noteDevice(ctx, a, true);
      } catch {
        /* a device record must never undo a registered token */
      }
    }
    return null;
  },

  /** Sign-out: this phone stops getting the signed-out person's alerts. Only the caller's own row can go (RLS + the user_id filter). */
  forgetPushToken: async ({ db, userId }, a) => {
    take(await db.from("push_tokens").delete().eq("token", str(a, "token", 300)).eq("user_id", userId));
    return null;
  },

  /** "This install is on this app version and OS, and was just seen." Once per start-up, on every platform. */
  recordDevice: async (ctx, a) => {
    await noteDevice(ctx, a, bool(a, "push"));
    return null;
  },

  // ---- reports and blocks (migration 093) ----
  /** Tell the team about a person, a task, a message or a review. One open report per person per thing. */
  reportContent: rpcOp("report_content", (a) => ({
    p_type: oneOf(a, "targetType", ["user", "task", "message", "review"]),
    p_target: uuid(a, "targetId"),
    p_reason: str(a, "reason", 500),
  })),
  blockUser: rpcOp("block_user", (a) => ({ p_user: uuid(a, "userId") })),
  unblockUser: rpcOp("unblock_user", (a) => ({ p_user: uuid(a, "userId") })),
  // My regulars: tell someone hired before about an open task (migration 230). One notice per helper per task.
  notifyHelperAboutTask: rpcOp("notify_helper_about_task", (a) => ({ p_task: uuid(a, "taskId"), p_worker: uuid(a, "workerId") })),
  // Send to my regulars in one tap (migration 294): each regular told once per task, 50 a tap, 200 notices a day.
  notifyRegularsAboutTask: rpcOp("notify_regulars_about_task", (a) => ({ p_task: uuid(a, "taskId") })),
  // The heart on My regulars (migration 294): hide this helper until a newer finished job with them.
  removeRegular: rpcOp("remove_regular", (a) => ({ p_worker: uuid(a, "workerId") })),

  // ---- saved tasks, notifications, feedback, support, referrals ----
  setSaved: async ({ db, userId }, a) => {
    const taskId = uuid(a, "taskId");
    if (bool(a, "saved")) take(await db.from("saved_tasks").upsert({ user_id: userId, task_id: taskId }));
    else take(await db.from("saved_tasks").delete().eq("user_id", userId).eq("task_id", taskId));
    return null;
  },

  markNotificationsRead: async (ctx, a) => {
    const ids = uuids(a, "ids");
    let q = ctx.db.from("notifications").update({ read_at: nowIso(ctx) }).eq("user_id", ctx.userId).is("read_at", null);
    if (ids.length) q = q.in("id", ids);
    take(await q);
    return null;
  },

  sendFeedback: async ({ db, userId }, a) => {
    const body = str(a, "body", 5000, 0);
    if (body.length < 3) throw new OpError("Write a little more first", "BAD_ARGS");
    const attachments = feedbackFiles(a);
    take(await db.from("feedback").insert({
      user_id: userId,
      kind: oneOf(a, "kind", ["broken", "idea", "confusing", "praise"]),
      body,
      page: strOrNull(a, "page", 200),
      // Left out when there are none, so the insert is exactly what it was before migration 206.
      ...(attachments.length ? { attachments } : {}),
    }));
    return null;
  },

  // ---- the public feedback board (migration 136) ----
  postFeedbackIdea: rpcOp("feedback_board_post", (a) => {
    const attachments = feedbackFiles(a);
    return {
      p_title: str(a, "title", 120, 3),
      p_body: str(a, "body", 2000, 0),
      p_category: oneOf(a, "category", ["feature", "improvement", "bug", "other"], "feature"),
      // The four-argument form (migration 206) only when there are files; the older one otherwise.
      ...(attachments.length ? { p_attachments: attachments } : {}),
    };
  }),
  voteFeedbackIdea: rpcOp("feedback_board_vote", (a) => ({ p_post: uuid(a, "postId"), p_on: bool(a, "on", true) })),
  commentFeedbackIdea: rpcOp("feedback_board_comment", (a) => ({ p_post: uuid(a, "postId"), p_body: str(a, "body", 1000) })),

  // ---- questions on a task (migration 140) ----
  askTaskQuestion: rpcOp("task_question_ask", (a) => ({ p_task: uuid(a, "taskId"), p_body: str(a, "body", 300, 3) })),
  answerTaskQuestion: rpcOp("task_question_answer", (a) => ({ p_question: uuid(a, "questionId"), p_answer: str(a, "answer", 500) })),

  // Help requests. taskId and attachments (migration 280) are optional, so older apps send what they always did; the
  // database checks the task is the caller's (poster or hired worker) and the photos are the caller's own.
  openTicket: rpcOp("open_support_ticket", (a) => ({
    p_category: oneOf(a, "category", ["payment", "task", "account", "safety", "bug", "other"]),
    p_body: str(a, "body", 5000),
    p_page: strOrNull(a, "page", 200),
    p_task_id: uuidOrNull(a, "taskId"),
    p_attachments: supportPhotos(a),
  })),
  replyTicket: rpcOp("reply_support_ticket", (a) => ({
    p_ticket_id: uuid(a, "ticketId"),
    p_body: str(a, "body", 5000),
    p_attachments: supportPhotos(a),
  })),
  resolveTicket: rpcOp("resolve_support_ticket", (a) => ({ p_ticket_id: uuid(a, "ticketId") })),
  reopenTicket: rpcOp("reopen_support_ticket", (a) => ({ p_ticket: uuid(a, "ticketId") })),
  rateTicket: rpcOp("rate_support_ticket", (a) => ({
    p_ticket: uuid(a, "ticketId"),
    p_rating: int(a, "rating", 1, 5),
    p_note: strOrNull(a, "note", 500),
  })),
  applyReferralCode: rpcOp("apply_referral_code", (a) => ({ p_code: str(a, "code", 40) })),
};
