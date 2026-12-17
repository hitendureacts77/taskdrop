import { type Args, type Ctx, type DbError, type Op, OpError, bad, bool, isoOrNull, nowIso, num, oneOf, priceMinor, str, strOrNull, strings, take, toOpError, uuid, uuidOrNull } from "../core.ts";
import { UPLOAD_EXTS, assertOwnImage, isMediaRef } from "../media.ts";
import { publicArea } from "../../_shared/place.ts";
import { MEDIA, OFFER_LIMITS, PRICE_LIMITS, TOP_UP_PCTS } from "../../_shared/rules.ts";
import { DENIED_TEXT, dbMessage } from "../../_shared/refusal.ts";
import { contactIssueMessage, findContactIssue, maskContacts, nameCarriesContact, profileIssueMessage } from "../../_shared/contacts.ts";

/**
 * Everything that changes something. The caller's id always comes from their
 * session (ctx.userId), never from a field the app sends.
 */

/** A refused quote, in words a worker can act on. */
export function quoteRefusal(err: DbError): OpError {
  const raw = dbMessage(err);
  const alreadySent = "You have already sent an offer for this task. You can edit it, but not send a second one.";
  if (/already sent an offer|cannot be taken back/i.test(raw)) return new OpError(alreadySent, "DUPLICATE");
  if (/no longer taking offers/i.test(raw)) return new OpError(raw, "CLOSED");
  if (/duplicate|unique/i.test(raw)) return new OpError(alreadySent, "DUPLICATE");
  if (DENIED_TEXT.test(raw)) {
    return new OpError(
      "You cannot send an offer for this one — it is either your own request, or it is no longer open.",
      "DENIED",
    );
  }
  return toOpError(err);
}

/** A hire refused because the worker changed the offer's price (B53) or finish date (227) after the poster looked. */
export function offerChangedRefusal(err: DbError): OpError {
  if (/offer changed/i.test(err.message ?? "")) return new OpError("The offer changed. Please review the new price.", "OFFER_CHANGED");
  // 227: the same for the worker's finish date.
  if (/changed their finish time/i.test(err.message ?? "")) {
    return new OpError("The helper changed their finish time. Please look again.", "OFFER_DUE_CHANGED");
  }
  return toOpError(err);
}

/** A refused profile save, with the two cases a person can fix themselves. */
export function profileRefusal(err: DbError): OpError {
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
export const CONTACT_CODE = "CONTACT_DETAILS";

/** A post, a service or a bio: any contact detail or address is refused, with the reason. */
export function refuseContacts(text: unknown, wording: "post" | "profile" = "post"): void {
  if (typeof text !== "string" || text === "") return;
  const issue = findContactIssue(text);
  if (issue) throw new OpError(wording === "profile" ? profileIssueMessage(issue) : contactIssueMessage(issue), CONTACT_CODE);
}

/**
 * The options a poster switched on while posting, as task columns. Only the
 * ones that are on, so a plain post inserts exactly the row it always did.
 * flash_until is a marker here: the database replaces it with now + 30 minutes.
 */
export function posterOptions(ctx: Ctx, a: Args): Record<string, unknown> {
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
export function huntNeeds(a: Args): string[] {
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
export function assertOwnFolder(ctx: Ctx, path: unknown, field: string): void {
  if (typeof path !== "string" || !path.startsWith(`${ctx.userId}/`) || path.includes("..")) throw bad(field);
}

/**
 * A chat file sent as a plain storage path (H92): exactly the name createUpload (media.ts) makes,
 * "<uid>/[proof-]<time>-<random>.<ext>" with an extension the bucket takes, and nothing after it. A looser check let
 * a message carry free text after a real-looking path, past the contact check and the chat guard.
 */
export function assertOwnMediaPath(ctx: Ctx, path: unknown, field: string): void {
  assertOwnFolder(ctx, path, field);
  const name = (path as string).slice(ctx.userId.length + 1);
  if (!/^(proof-)?[0-9]{10,16}-[a-z0-9]{6,32}\.[a-z0-9]{2,5}$/.test(name)) throw bad(field);
  if (!UPLOAD_EXTS.includes(name.slice(name.lastIndexOf(".") + 1))) throw bad(field);
}

/** One proof file, as it is stored: the fields a proof has and nothing else. The caller checks whose file it is. */
export function proofFile(item: Args): { path: string; kind?: "image" | "video" | "file"; name?: string; label?: "before" | "after" } {
  const f: ReturnType<typeof proofFile> = { path: str(item, "path", 300) };
  if (item.kind != null) f.kind = oneOf(item, "kind", ["image", "video", "file"] as const);
  // Shown on the file's row. A long file name is cut, not refused.
  if (typeof item.name === "string") f.name = item.name.trim().slice(0, 200);
  if (item.label === "before" || item.label === "after") f.label = item.label;
  return f;
}

/** A find's photo: the finder's own finished picture ("media:<id>", uploaded for proof) or a file in their own folder. */
export async function huntPhoto(ctx: Ctx, a: Args): Promise<string | null> {
  const path = strOrNull(a, "photoPath", 300);
  if (path === null) return null;
  if (isMediaRef(path)) {
    await assertOwnImage(ctx, path, ["proof"]);
    return path;
  }
  if (!path.startsWith(`${ctx.userId}/`) || path.includes("..")) throw bad("photoPath");
  return path;
}

/**
 * A category, a skill or a language: a word or two, shown as a label to everyone. A phone number, an email, a link or
 * an @handle is refused; the name of an app is not ("WhatsApp marketing" is a real skill).
 */
export function refuseContactsInLabels(labels: (string | null)[]): void {
  for (const label of labels) {
    if (!label) continue;
    const issue = findContactIssue(label);
    if (issue === "phone" || issue === "email" || issue === "link" || (issue === "handle" && /(?:^|\s)@/.test(label))) {
      throw new OpError("A category, skill or language can’t have a phone number, email, link or handle in it.", CONTACT_CODE);
    }
  }
}

/**
 * Public notes (the ideas board, a question on a task and its answer): a phone number, an email, a link or an @handle
 * is refused. An address or the name of an app is not ("the Instagram share button" is a real idea), so this is
 * narrower than refuseContacts. The database checks too (migration 433), this gives the reason before the call.
 */
export function refuseContactsInNotes(text: unknown): void {
  if (typeof text !== "string" || text === "") return;
  const issue = findContactIssue(text);
  if (issue === "phone" || issue === "email" || issue === "link" || (issue === "handle" && /(?:^|\s)@/.test(text))) {
    throw new OpError(contactIssueMessage(issue), CONTACT_CODE);
  }
}

/** A quote, a proof summary or a worker bio: anything the app would have hidden is refused. */
export function refuseHiddenContacts(text: unknown): void {
  if (typeof text !== "string" || text === "") return;
  if (maskContacts(text).masked) {
    throw new OpError("Phone numbers, emails, links and chat handles can’t be shared here. They are shared automatically once a task starts.", CONTACT_CODE);
  }
}

/** A review is public, and the two people know each other's number and address: the same check as a post or a bio. */
export function refuseContactsInReview(text: unknown): void {
  if (typeof text !== "string" || !findContactIssue(text)) return;
  throw new OpError("A review is public. Take out the phone number, email, link, chat handle or address.", CONTACT_CODE);
}

/** A name or username is shown to strangers, so it must not smuggle a number or an email out. */
export function refuseContactInName(name: unknown): void {
  if (typeof name === "string" && nameCarriesContact(name)) {
    throw new OpError("A name can’t contain a phone number or an email address.", CONTACT_CODE);
  }
}

/** Statuses from which contacts are open to both sides in chat (the same list the chat screen uses). */
export const CONTACTS_OPEN = ["TASK_STARTED", "OVERDUE", "WORK_DONE", "REVISION_REQUESTED", "COMPLETED", "AUTO_COMPLETED", "DISPUTED"];

export const PUSH_PLATFORMS = ["ios", "android", "web", "windows", "macos"] as const;
export const INSTALL_ID = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Note which install this call came from (migration 092): platform and app
 * version from the request headers, the rest from the app. The headers win
 * over the arguments, so an old build that sends neither still records what
 * it says about itself.
 */
export async function noteDevice(ctx: Ctx, a: Args, push: boolean) {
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
export function dueAtOrNull(a: Args, key = "dueAt"): string | null {
  const iso = isoOrNull(a, key);
  if (iso === null) return null;
  const t = Date.parse(iso);
  if (t < Date.now() - 5 * 60_000 || t > Date.now() + 3 * 365 * 86_400_000) throw bad(key);
  return iso;
}

/** The top-up a poster picked on the Budget step: one of the bar's steps, 0 when not sent (the old app). */
export function topUpPct(a: Args): number {
  const v = a.topUpPct ?? 0;
  if (!(TOP_UP_PCTS as readonly unknown[]).includes(v)) throw bad("topUpPct");
  return v as number;
}

/**
 * A place typed with a door number ("Flat 402, Test Towers, Madhapur, Hyderabad") is two things: the area, which
 * anyone may see, and the line itself, which only the poster and the person hired may. The label that goes into
 * the public column is the area; the full line goes to the owner-only table (migration 126). Found 2026-10-24:
 * the whole line was public to every signed-in person and only the screens hid it.
 * `mapArea` is the map's own name for the pin (args.locArea), sent apart from the typed line.
 */
export function splitPlace(raw: string | null, mapArea: string | null = null): { label: string | null; address: string | null } {
  if (raw === null) return { label: null, address: null };
  const area = /^remote$/i.test(raw.trim()) ? "Remote" : publicArea(raw, mapArea);
  return { label: area, address: area === raw ? null : raw };
}

/** Keep the typed address in the owner-only table. Best-effort: the task is already saved with only its area public. */
export async function keepAddress(ctx: Ctx, taskId: unknown, address: string | null): Promise<void> {
  if (typeof taskId !== "string") return;
  await ctx.db.rpc("set_task_address", { p_task_id: taskId, p_address: address });
}

export const taskOnly = (a: Args) => ({ p_task_id: uuid(a, "taskId") });

/** The old wallet's writes: the database says no in plain words, nothing is read or changed (339). */
export const walletClosed: Op = async ({ db }) => take(await db.rpc("wallet_closed"));

/** 292: the offers a poster invites, each with the price they saw (B53). At most 10 here; the database caps it lower. */
export function invitePicks(a: Args): { p_bid_ids: string[]; p_prices: number[] } {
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
export const supportPhotos = (a: Args): string[] => {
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
export function offerTerms(a: Args): { message: string | null; minutes: number } {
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

export const description = (a: Args) => (typeof a.description === "string" ? a.description.slice(0, 20000) : "");

/** A position for the people map: an object with a latitude and a longitude inside their real ranges. */
export function spotOf(v: unknown): { lat: number; lng: number } {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw bad("spot");
  const o = v as Args;
  return { lat: num(o, "lat", -90, 90), lng: num(o, "lng", -180, 180) };
}

/**
 * Files attached to feedback (migration 206): up to three, each { path, kind, name }, a photo or a
 * PDF the caller uploaded. Only the shape is checked here; the database checks the files themselves
 * (owner, finished upload, type, 5 MB) in private.feedback_clean_attachments.
 */
export const FEEDBACK_FILES_MAX = 3;
export function feedbackFiles(a: Args): { path: string; kind: "image" | "file"; name: string }[] {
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
