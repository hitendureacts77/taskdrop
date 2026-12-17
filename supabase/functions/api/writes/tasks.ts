import { type Args, type Op, OpError, bad, coordOrNull, int, oneOf, priceMinor, rows, str, strOrNull, strings, uuid, uuidOrNull } from "../core.ts";
import { assertOwnImage, isMediaRef } from "../media.ts";
import { assertChatOpen, insertChatMessage } from "../chat.ts";
import { PRICE_LIMITS, PROOF_LIMITS, priceUnitProblem } from "../../_shared/rules.ts";
import { findContactIssue } from "../../_shared/contacts.ts";
import { BID_SELECT, PROOF_SELECT, TASK_PARTY_SELECT } from "../columns.ts";
import { quoteRefusal, CONTACT_CODE, refuseContacts, refuseContactsInLabels, posterOptions, IDEA_KINDS, uniqueIsNotAFlag, assertOwnFolder, assertOwnMediaPath, refuseHiddenContacts, CONTACTS_OPEN, dueAtOrNull, topUpPct, splitPlace, keepAddress, videoSeconds, cleanMilestones, offerTerms, description, proofFile } from "./shared.ts";

/** Posting and editing tasks, offers, proofs and messages. */
export const TASK_OPS: Record<string, Op> = {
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
    const title = str(a, "title", 300);
    refuseContacts(title);
    refuseContacts(description(a));
    const category = strOrNull(a, "category", 100);
    const skills = strings(a, "skills");
    refuseContactsInLabels([category, ...skills]);
    const place = splitPlace(strOrNull(a, "locLabel", 200), strOrNull(a, "locArea", 200));
    // N1: the label is public, so a phone number typed into the place is refused (the street address stays private).
    refuseContactsInLabels([place.label]);
    const row = {
      poster_id: userId,
      pillar: str(a, "pillar", 40),
      title,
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
      category,
      skills,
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
    const place = splitPlace(strOrNull(a, "locLabel", 200), strOrNull(a, "locArea", 200));
    refuseContactsInLabels([place.label]);
    const title = str(a, "title", 300);
    refuseContacts(title);
    refuseContacts(description(a));
    const category = strOrNull(a, "category", 100);
    refuseContactsInLabels([category]);
    const row = rows(
      await db
        .from("tasks")
        .update({
          title,
          description: description(a),
          // A service's price is optional (owner, 1 Dec 2026): 0 is "no price, ask me for a quote" (the tasks
          // check allows it for services, migration 148); any other price is at least the smallest amount.
          benchmark_minor: a.priceMinor === 0 ? 0 : priceMinor(a, "priceMinor", PRICE_LIMITS.MIN_MINOR, PRICE_LIMITS.MAX_MINOR),
          time_limit_minutes: int(a, "deliveryDays", 0, 3650) * 1440,
          category,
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
    const kept = files.map((f) => proofFile(f as Args));
    for (const f of kept) {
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
        .insert({ task_id: uuid(a, "taskId"), worker_id: userId, summary: str(a, "summary", PROOF_LIMITS.SUMMARY_MAX, 0), files: kept })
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
    // Only the exact name an upload makes (H92): free text after a path would skip the contact check and the chat guard.
    else if (body.startsWith("::media::")) assertOwnMediaPath(ctx, body.slice("::media::".length), "body");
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
    // The guard reads the saved text, not the sent text: a resend with the same client id returns the first row, and
    // it is that row's words that count (T39).
    const savedBody = (saved as { body?: unknown } | null)?.body;
    const guarded = typeof savedBody === "string" ? savedBody : body;
    if (ctx.chatGuard && typeof savedId === "string" && !guarded.startsWith("::media::")) ctx.chatGuard(savedId, guarded);
    return saved;
  },
};
