import { type Op, MONEY_MAX, OpError, bool, int, isoOrNull, oneOf, rpcOp, str, strOrNull, take, toOpError, uuid, uuidOrNull } from "../core.ts";
import { catalogArgs, catalogCall, catalogContactRefusal, catalogKind, catalogRefusal } from "../reads.ts";
import { findOffPlatform } from "../../_shared/offPlatform.ts";
import { offerChangedRefusal, refuseContactsInReview, taskOnly, walletClosed, invitePicks } from "./shared.ts";

/** Catalog terms, hiring, offers, the work itself, reviews and the closed wallet. */
export const HIRE_OPS: Record<string, Op> = {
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
  startTask: rpcOp("start_task", taskOnly),
  markWorkDone: rpcOp("mark_work_done", taskOnly),
  confirmRelease: rpcOp("confirm_release", taskOnly),
  // The change note is saved as a chat message ("Changes asked: ...", migration 337), so the payment-dodge rules read it
  // too (T39): a hit looks up that message and files it for staff like any other chat message. Nothing is refused.
  requestRevision: async (ctx, a) => {
    const note = strOrNull(a, "note", 2000);
    const out = take(await ctx.db.rpc("request_revision", { ...taskOnly(a), p_note: note }));
    if (note && ctx.chatGuard && findOffPlatform(note)) {
      try {
        const sent = await ctx.db
          .from("messages")
          .select("id, body")
          .eq("task_id", uuid(a, "taskId"))
          .eq("sender_id", ctx.userId)
          .like("body", "Changes asked: %")
          .order("created_at", { ascending: false })
          .limit(1);
        const row = (sent.data as { id?: unknown; body?: unknown }[] | null)?.[0];
        if (row && typeof row.id === "string" && typeof row.body === "string") ctx.chatGuard(row.id, row.body);
      } catch { /* the revision is already saved; the check is a bonus */ }
    }
    return out;
  },
  cancelTask: rpcOp("cancel_task", (a) => ({ ...taskOnly(a), p_reason: strOrNull(a, "reason", 2000) })),
  openDispute: rpcOp("open_dispute", (a) => ({ ...taskOnly(a), p_reason: strOrNull(a, "reason", 2000) })),
  submitReview: rpcOp("submit_review", (a) => {
    const comment = strOrNull(a, "comment", 2000);
    refuseContactsInReview(comment);
    return { ...taskOnly(a), p_rating: int(a, "rating", 1, 5), p_comment: comment };
  }),
  removeListing: async ({ db }, a) => {
    take(await db.rpc("remove_listing", taskOnly(a)));
    return null;
  },

  // ---- the old wallet ----
  // There is no wallet (339). Older apps still ask these; the database refuses each one in plain words.
  payTaskFromWallet: walletClosed,
  requestWithdrawal: walletClosed,
  cancelWithdrawal: walletClosed,
  addPayoutDestination: walletClosed,
  removePayoutDestination: walletClosed,
  setDefaultPayoutDestination: walletClosed,
  // Nothing clears any more. Not a refusal: older apps ask it quietly whenever they open Money.
  settleClearedEarnings: async () => 0,
};
