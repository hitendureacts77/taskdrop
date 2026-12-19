import { type Args, type Ctx, type Op, bad, isoOrNull, limit, oneOf, rows, rpcOp, take, uuid } from "../core.ts";
import { chatStateFrom, readChatStates } from "../chat.ts";
import { posterNeedCount, workerNeedCount, type NeedBid, type NeedJob, type NeedTask } from "../needs.ts";
import { MESSAGE_SELECT, NOTIFICATION_SELECT } from "../columns.ts";
import { MY_LIST_MAX, type Task, taskMoney, IN_PROGRESS } from "./shared.ts";

/** Needs-attention counts, chats and notifications. */
export const INBOX_OPS: Record<string, Op> = {
  // ----------------------------------------------------- attention & inbox ----
  /** How many things are waiting on the caller right now, for one side: the tab badge (./needs.ts says what counts). */
  countNeedsAttention: async (ctx, a) => {
    if (oneOf(a, "mode", ["poster", "worker"]) === "poster") {
      // Only the three states that can count (./needs.ts), each with at most one offer in the same read: whether
      // there is one is all that matters.
      const mine = rows<NeedTask & { bids?: unknown[] | null }>(
        await ctx.db.from("tasks").select("id,status,funded_at,due_at,due_lapsed_at,hunt_until, bids(id)").eq("poster_id", ctx.userId)
          .in("status", ["OPEN", "LOCKED", "WORK_DONE"]).limit(1, { referencedTable: "bids" }).limit(MY_LIST_MAX),
      );
      const quoted = new Set(mine.filter((t) => t.bids?.length).map((t) => t.id));
      const unpaid = mine.filter((t) => t.status === "LOCKED" && !t.funded_at).map((t) => t.id);
      return posterNeedCount(mine, (id) => quoted.has(id), Date.now(), await taskMoney(ctx, unpaid));
    }
    const [jobsRes, bids] = await Promise.all([
      ctx.db.from("assignments").select("task_id, status, tasks(status, funded_at)").eq("worker_id", ctx.userId)
        .in("status", ["assigned", "started"]).limit(MY_LIST_MAX),
      // Only an offer on a task still open can be waiting for an answer.
      ctx.db.from("bids").select("task_id, tasks!inner(status)").eq("worker_id", ctx.userId).eq("is_locked", false)
        .eq("tasks.status", "OPEN").limit(MY_LIST_MAX),
    ]);
    const jobs = rows<NeedJob>(jobsRes);
    const unpaid = jobs.filter((j) => j.tasks?.status === "LOCKED" && !j.tasks.funded_at).map((j) => j.task_id);
    return workerNeedCount(jobs, rows<NeedBid>(bids), await taskMoney(ctx, unpaid));
  },

  /** Every conversation the caller is part of, newest first. A thread exists from the hire, not the first message. */
  listThreads: async (ctx) => {
    const LIVE = [...IN_PROGRESS];
    type Thread = { id: string; title: string; status: string; updated_at: string };
    const [msgRes, postedRes, hiredRes] = await Promise.all([
      ctx.db.rpc("my_thread_latest"),
      ctx.db.from("tasks").select("id,title,status,updated_at").eq("poster_id", ctx.userId).in("status", LIVE),
      // The task comes with the hold, so it is not read a second time below (F7).
      ctx.db.from("assignments").select("task_id, tasks(id,title,status,updated_at)").eq("worker_id", ctx.userId)
        .in("status", ["assigned", "started"]),
    ]);
    // One latest message per conversation, newest first (migration 191): an old chat no longer drops out (S1-23).
    const msgs = rows<{ task_id: string; body: string; created_at: string; sender_id: string }>(msgRes);
    const latest = new Map<string, (typeof msgs)[number]>();
    for (const m of msgs) if (!latest.has(m.task_id)) latest.set(m.task_id, m);
    const posted = (postedRes.data ?? []) as Thread[];
    const hired = (hiredRes.data ?? []) as { task_id: string; tasks?: Thread | null }[];
    const ids = new Set<string>([...latest.keys(), ...posted.map((t) => t.id), ...hired.map((x) => x.task_id)]);
    if (ids.size === 0) return [];
    const byId = new Map<string, Thread>(posted.map((t) => [t.id, t]));
    for (const x of hired) if (x.tasks) byId.set(x.task_id, x.tasks);
    // Only the tasks not already in hand (finished chats), read beside the chat states.
    // 1.19 row B: whether each chat is open, closing (48 hours after completion) or closed, and why.
    // A failed read leaves `chat` null rather than failing the list.
    const rest = [...ids].filter((id) => !byId.has(id));
    const [restRes, chats] = await Promise.all([
      rest.length ? ctx.db.from("tasks").select("id,title,status,updated_at").in("id", rest) : null,
      readChatStates(ctx, [...ids], true),
    ]);
    if (restRes) for (const t of rows<Thread>(restRes)) byId.set(t.id, t);
    return [...ids]
      // A private chat with someone blocked, by either side, is not listed (owner, 19 Dec; migration 439).
      .filter((id) => chats.get(id)?.reason !== "blocked")
      .map((id) => {
        const m = latest.get(id);
        const t = byId.get(id);
        return {
          chat: chats.get(id) ?? null,
          taskId: id,
          title: t?.title ?? "Task",
          status: t?.status ?? "",
          lastBody: m ? (m.body.startsWith("::media::") ? "📷 Photo" : m.body) : "",
          lastAt: m?.created_at ?? t?.updated_at ?? (ctx.now?.() ?? new Date()).toISOString(),
          lastFromMe: m ? m.sender_id === ctx.userId : false,
        };
      })
      .sort((x, y) => new Date(y.lastAt).getTime() - new Date(x.lastAt).getTime());
  },

  /**
   * 1.19 row B (migration 215): the caller's chat state for one task, for the notice above the message box:
   * { taskId, open, state: 'open' | 'closing' | 'closed', reason, message, closesAt, deleteAfter }.
   */
  chatState: async (ctx, a) => {
    const taskId = uuid(a, "taskId");
    return (await readChatStates(ctx, [taskId])).get(taskId) ?? chatStateFrom({
      task_id: taskId, state: "closed", can_send: false, reason: "not_participant", closes_at: null, delete_after: null,
    });
  },

  /** A task's thread, oldest first; with `after`, only messages newer than it. */
  listMessages: async (ctx, a) => {
    let q = ctx.db.from("messages").select(MESSAGE_SELECT).eq("task_id", uuid(a, "taskId"));
    const after = isoOrNull(a, "after");
    if (after) q = q.gt("created_at", after);
    // Without `after` this is the newest MY_LIST_MAX messages of a long chat, shown oldest first (S1-21).
    if (after) return rows(await q.order("created_at").limit(MY_LIST_MAX));
    return rows(await q.order("created_at", { ascending: false }).limit(MY_LIST_MAX)).reverse();
  },

  /** The other side's phone number, once the work has started; null for none. */
  taskContactPhone: async (ctx, a) => {
    const data = take(await ctx.db.rpc("task_contact_phone", { p_task_id: uuid(a, "taskId") }));
    return typeof data === "string" && data ? data : null;
  },

  // ------------------------------------------------------- notifications ----
  // Only the important kinds: the table's own row rule hides the rest (migration 336). Chat message rows are in
  // the list because the app counts its Messages dot from them.
  listNotifications: async (ctx, a) =>
    rows(await ctx.db.from("notifications").select(NOTIFICATION_SELECT).eq("user_id", ctx.userId).order("created_at", { ascending: false }).limit(limit(a, "limit", 50))),

  getNotification: async (ctx, a) =>
    take(await ctx.db.from("notifications").select(NOTIFICATION_SELECT).eq("id", uuid(a, "id")).eq("user_id", ctx.userId).maybeSingle()),

  // The bell's counts leave chat messages out: the Messages icon counts those (1.38 E).
  countUnreadNotifications: async (ctx) => {
    const res = await ctx.db.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId)
      .is("read_at", null).neq("kind", "message");
    return res.error ? 0 : (res.count ?? 0);
  },

  /** What reaches my phone, and my task alert choices (migration 322). */
  getNotificationSettings: rpcOp("notification_settings_get"),

  /** Which side each notification belongs to: { [id]: 'poster' | 'worker' | 'both' }. */
  notificationSides: async (ctx, a) => {
    const list = a.rows;
    if (!Array.isArray(list) || list.length > 500) throw bad("rows");
    const items = list.map((r) => {
      const x = (r ?? {}) as Args;
      return { id: uuid(x, "id"), task_id: x.task_id == null ? null : uuid(x, "task_id") };
    });
    return sidesFor(ctx, items);
  },

  /** Unread notifications for one side, plus those that belong to both. */
  countUnreadFor: async (ctx, a) => {
    const side = oneOf(a, "side", ["poster", "worker"]);
    // Each notification comes with its task's poster, so no second read is needed (F7).
    const res = await ctx.db.from("notifications").select("id,task_id, tasks(poster_id)").eq("user_id", ctx.userId)
      .is("read_at", null).neq("kind", "message").limit(2000);
    if (res.error || !res.data) return 0;
    const items = res.data as { id: string; task_id: string | null; tasks?: { poster_id?: string } | null }[];
    // The same sides as sidesFor: no task is "both"; a task the caller posted is the poster's, any other the worker's.
    return items.filter((n) => !n.task_id || (n.tasks?.poster_id === ctx.userId ? "poster" : "worker") === side).length;
  },
};

/** A notification about a task the caller posted is the poster side's; about any other task, the worker side's. */
async function sidesFor(ctx: Ctx, items: { id: string; task_id: string | null }[]): Promise<Record<string, string>> {
  const taskIds = [...new Set(items.map((r) => r.task_id).filter((x): x is string => Boolean(x)))];
  const owner = new Map<string, string>();
  if (taskIds.length) {
    // In groups, so a long list does not make a web address too long for the database; all asked at once (F7).
    const groups = Array.from({ length: Math.ceil(taskIds.length / 100) }, (_, i) => taskIds.slice(i * 100, i * 100 + 100));
    const answers = await Promise.all(groups.map((g) => ctx.db.from("tasks").select("id, poster_id").in("id", g)));
    for (const res of answers) {
      for (const t of (res.data ?? []) as { id: string; poster_id: string }[]) owner.set(t.id, t.poster_id);
    }
  }
  const out: Record<string, string> = {};
  for (const r of items) out[r.id] = !r.task_id ? "both" : owner.get(r.task_id) === ctx.userId ? "poster" : "worker";
  return out;
}
