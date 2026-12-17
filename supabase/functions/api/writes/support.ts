import { type Op, OpError, bool, int, oneOf, rpcOp, str, strOrNull, take, uuid, uuidOrNull } from "../core.ts";
import { supportPhotos, feedbackFiles, refuseContactsInNotes } from "./shared.ts";

/** Feedback, task questions, support tickets and referrals. */
export const SUPPORT_OPS: Record<string, Op> = {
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
    // The board is public: the shared contact check first (T38), the database keeps its own as a second layer.
    const title = str(a, "title", 120, 3);
    const body = str(a, "body", 2000, 0);
    refuseContactsInNotes(title);
    refuseContactsInNotes(body);
    return {
      p_title: title,
      p_body: body,
      p_category: oneOf(a, "category", ["feature", "improvement", "bug", "other"], "feature"),
      // The four-argument form (migration 206) only when there are files; the older one otherwise.
      ...(attachments.length ? { p_attachments: attachments } : {}),
    };
  }),
  voteFeedbackIdea: rpcOp("feedback_board_vote", (a) => ({ p_post: uuid(a, "postId"), p_on: bool(a, "on", true) })),
  commentFeedbackIdea: rpcOp("feedback_board_comment", (a) => {
    const body = str(a, "body", 1000);
    refuseContactsInNotes(body);
    return { p_post: uuid(a, "postId"), p_body: body };
  }),

  // ---- questions on a task (migration 140) ----
  askTaskQuestion: rpcOp("task_question_ask", (a) => {
    const body = str(a, "body", 300, 3);
    refuseContactsInNotes(body);
    return { p_task: uuid(a, "taskId"), p_body: body };
  }),
  answerTaskQuestion: rpcOp("task_question_answer", (a) => {
    const answer = str(a, "answer", 500);
    refuseContactsInNotes(answer);
    return { p_question: uuid(a, "questionId"), p_answer: answer };
  }),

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
