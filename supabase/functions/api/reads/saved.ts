import { type Op, limit, nowIso, rows, uuids } from "../core.ts";
import { pageRange } from "../lists.ts";
import { TASKS_PARTY_EMBED, TASKS_PUBLIC_EMBED, TASK_PARTY_SELECT, TASK_PUBLIC_SELECT } from "../columns.ts";
import { MY_LIST_MAX, type Row, type Task, profilesById } from "./shared.ts";

/** Blocked people, saved tasks, disputes. */
export const SAVED_OPS: Record<string, Op> = {
  /** The people the caller has blocked, newest first, so they can be unblocked (migration 093/097). */
  listBlockedUsers: async (ctx) => {
    const list = rows<{ blocked_id: string; created_at: string }>(
      await ctx.db.from("blocks").select("blocked_id, created_at").eq("blocker_id", ctx.userId)
        .order("created_at", { ascending: false }).limit(200),
    );
    const people = await profilesById(ctx, list.map((b) => b.blocked_id));
    return list.map((b) => ({
      id: b.blocked_id,
      name: String(people.get(b.blocked_id)?.display_name ?? "Someone"),
      blockedAt: b.created_at,
    }));
  },

  listSavedTaskIds: async (ctx) =>
    rows<{ task_id: string }>(await ctx.db.from("saved_tasks").select("task_id").eq("user_id", ctx.userId)).map(
      (r) => r.task_id,
    ),

  /**
   * Saved tasks that are still taking offers. Row level security also lets through a task the caller once
   * offered on (taken by someone else, cancelled, done), which then showed with a live "Edit offer" button the
   * server refuses; an ended hunt is left out the same way as in the feed (B86).
   */
  listSavedTasks: async (ctx, a) => {
    const now = Date.parse(nowIso(ctx));
    // Paged (F17): the same rule in the query, so a page is full of tasks that will be shown.
    if (a.limit != null || a.offset != null) {
      return rows<{ tasks: Row | null }>(
        await ctx.db.from("saved_tasks").select(`task_id, created_at, tasks!inner(${TASK_PUBLIC_SELECT})`).eq("user_id", ctx.userId)
          .eq("tasks.status", "OPEN").or("hunt_until.is.null,hunt_until.gt." + nowIso(ctx), { referencedTable: "tasks" })
          .order("created_at", { ascending: false }).order("task_id").range(...pageRange(a)),
      ).map((r) => r.tasks).filter((t): t is Row => t != null);
    }
    return rows<{ tasks: Row | null }>(
      await ctx.db.from("saved_tasks").select(`task_id, created_at, ${TASKS_PUBLIC_EMBED}`).eq("user_id", ctx.userId)
        .order("created_at", { ascending: false }),
    ).map((r) => r.tasks).filter((t): t is Row =>
      t != null && t.status === "OPEN" && (t.hunt_until == null || Date.parse(String(t.hunt_until)) > now)
    );
  },

  /** Tasks the caller is party to that are, or were, in dispute. */
  listMyDisputes: async (ctx) => {
    const [mine, worked] = await Promise.all([
      ctx.db.from("tasks").select(TASK_PARTY_SELECT).eq("poster_id", ctx.userId).eq("status", "DISPUTED").limit(MY_LIST_MAX),
      // Doing (or paid for) each of these, so a party to the report. A hire that ended before the work is not:
      // the report on that task is between the customer and the next worker.
      ctx.db.from("assignments").select(TASKS_PARTY_EMBED).eq("worker_id", ctx.userId).in("status", ["started", "released"])
        .limit(MY_LIST_MAX),
    ]);
    const asWorker = rows<{ tasks: Task | null }>(worked).map((r) => r.tasks)
      .filter((t): t is Task => Boolean(t) && t!.status === "DISPUTED");
    const seen = new Set<string>();
    return [...rows<Task>(mine), ...asWorker].filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
  },

  /**
   * What was said when each task was reported: { [taskId]: { reason, mine, at } }, newest report wins. `at` (when
   * it was reported) was added for the report card on the task page (4 Dec 2026); older apps ignore it.
   */
  listDisputeReasons: async (ctx, a) => {
    const ids = uuids(a, "taskIds");
    const out: Record<string, { reason: string; mine: boolean; at: string | null }> = {};
    if (ids.length === 0) return out;
    const res = await ctx.db.from("task_disputes").select("task_id, reason, opened_by, created_at").in("task_id", ids)
      .order("created_at", { ascending: false });
    if (res.error) return out;
    for (const r of (res.data ?? []) as { task_id: string; reason: string; opened_by: string | null; created_at: string | null }[]) {
      if (!out[r.task_id]) out[r.task_id] = { reason: r.reason, mine: r.opened_by === ctx.userId, at: r.created_at ?? null };
    }
    return out;
  },
};
