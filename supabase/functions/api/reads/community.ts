import { type Ctx, type Op, int, limit, num, oneOf, rows, rpcOp, strOrNull, take, uuid } from "../core.ts";
import { SUPPORT_MESSAGE_SELECT, SUPPORT_TICKET_SELECT, SUPPORT_TICKET_TASK_EMBED } from "../columns.ts";
import { MY_LIST_MAX } from "./shared.ts";

/** Feedback board, questions, support tickets, referrals. */
export const COMMUNITY_OPS: Record<string, Op> = {
  // ------------------------------------------------------ feedback board ----
  /** The public feedback board (migration 136): top or newest ideas, filtered by status, kind or a search. */
  listFeedbackBoard: rpcOp("feedback_board_list", (a) => ({
    p_sort: oneOf(a, "sort", ["top", "new"], "top"),
    p_status: a.status == null ? null : oneOf(a, "status", ["open", "under_review", "planned", "in_progress", "done", "declined"]),
    p_category: a.category == null ? null : oneOf(a, "category", ["feature", "improvement", "bug", "other"]),
    p_search: strOrNull(a, "search", 60),
    p_limit: limit(a, "limit", 30, 50),
    p_offset: int(a, "offset", 0, 10_000, 0),
  })),

  /** One idea with its comments; null once it is hidden or gone. */
  getFeedbackPost: rpcOp("feedback_board_get", (a) => ({ p_post: uuid(a, "postId") })),

  // ------------------------------------------------- questions on a task ----
  /** Workers' questions on a task and the poster's answers, oldest first (migration 140). */
  listTaskQuestions: rpcOp("task_questions_list", (a) => ({ p_task: uuid(a, "taskId") })),

  /** Tasks finished near a point today and helpers active there now: two counts, nothing else (migration 140). */
  nearbyPulse: rpcOp("nearby_pulse", (a) => ({
    p_lat: num(a, "lat", -90, 90),
    p_lng: num(a, "lng", -180, 180),
    p_radius_km: num(a, "radiusKm", 2, 25),
  })),

  // ------------------------------------------------------- support & more ----
  // Help requests are the caller's own, even for a staff login (row rules let staff read everyone's), and internal
  // notes (280) never leave here: the row rule hides them from the owner, and the filter below also hides them from a
  // staff member reading their own request.
  listTickets: async (ctx) =>
    rows(
      await ctx.db.from("support_tickets").select(`${SUPPORT_TICKET_SELECT}, ${SUPPORT_TICKET_TASK_EMBED}`).eq("user_id", ctx.userId)
        .order("updated_at", { ascending: false }).limit(MY_LIST_MAX),
    ),

  getTicket: async (ctx, a) => {
    const id = uuid(a, "ticketId");
    const ticket = take(
      await ctx.db.from("support_tickets").select(`${SUPPORT_TICKET_SELECT}, ${SUPPORT_TICKET_TASK_EMBED}`).eq("id", id).eq("user_id", ctx.userId).maybeSingle(),
    );
    if (!ticket) return null;
    return {
      ticket,
      messages: rows(
        await ctx.db.from("support_messages").select(SUPPORT_MESSAGE_SELECT).eq("ticket_id", id).eq("internal", false)
          .order("created_at").limit(MY_LIST_MAX),
      ),
    };
  },

  countMyReferrals: async (ctx) => {
    const res = await ctx.db.from("referrals").select("referred_id", { count: "exact", head: true }).eq("referrer_id", ctx.userId);
    return res.error ? 0 : (res.count ?? 0);
  },
};

