import { type Op, bad, oneOf, rows, take, uuid } from "../core.ts";
import { dueAtOrNull, topUpPct } from "./shared.ts";

/** Changes to one of your own tasks. */
export const TASK_CHANGE_OPS: Record<string, Op> = {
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
   * everything (own open request only, upward only, new price, crew slots, the ₹1,00,00,000 cap, migration 326).
   */
  raiseTopUp: async (ctx, a) => {
    const taskId = uuid(a, "taskId");
    const pct = topUpPct(a);
    if (pct === 0) throw bad("topUpPct");
    const out = rows<{ id: string; topup_pct: number; benchmark_minor: number }>(
      await ctx.db.rpc("raise_task_topup", { p_task_id: taskId, p_pct: pct }),
    );
    return out[0] ?? null;
  },
};
