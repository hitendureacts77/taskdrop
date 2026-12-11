import { type Op, bool, nowIso, oneOf, rpcOp, str, take, uuid, uuids } from "../core.ts";

/** Reports, blocks, regulars, saved tasks and notifications. */
export const PEOPLE_OPS: Record<string, Op> = {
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
};
