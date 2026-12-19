import { type Op, countBy, limit, rows, rpcOp, take, uuid, uuids } from "../core.ts";
import { LIST_CAP, LIVE_HIRE, PAST_HIRE, PAST_TASK, myPastCounts, pageRange, partOf, wholeCrews } from "../lists.ts";
import { ASSIGNMENT_SELECT, BID_SELECT, TASKS_PARTY_EMBED, TASK_PARTY_SELECT, redactTask } from "../columns.ts";
import { LIVE_HOLDS, MY_LIST_MAX, type Row, type Task, taskMoney, withMoney, jobsDoneBy, profilesById, openTasksQuery, kindArg, liveInvites } from "./shared.ts";

/** The caller's own task, offer and job lists. */
export const TASK_LIST_OPS: Record<string, Op> = {
  // ------------------------------------------------------------- tasks ----
  listOpenTasks: async (ctx, a) =>
    rows(await openTasksQuery(ctx, kindArg(a)).order("created_at", { ascending: false }).limit(limit(a))),

  // The three "My" lists take an optional `part` ("active", or "past" a page at a time): see lists.ts (F17).
  listMyTasks: async (ctx, a) => {
    const kind = kindArg(a);
    const part = partOf(a);
    const mine = () => ctx.db.from("tasks").select(TASK_PARTY_SELECT).eq("poster_id", ctx.userId).eq("kind", kind);
    // Only a request is hired and paid for; a service listing has no money to read.
    const paid = (tasks: Task[]) => (kind === "request" ? withMoney(ctx, tasks) : tasks);
    if (part === "all") return paid(rows<Task>(await mine().order("created_at", { ascending: false }).limit(MY_LIST_MAX)));
    const list = part === "active"
      ? mine().not("status", "in", `(${PAST_TASK.join(",")})`).order("created_at", { ascending: false }).limit(LIST_CAP)
      : mine().in("status", [...PAST_TASK]).order("created_at", { ascending: false }).order("id", { ascending: false })
        .range(...pageRange(a));
    return paid(await wholeCrews(rows<Task>(await list), (ids) => mine().in("crew_id", ids)));
  },

  listMyBids: async (ctx, a) => {
    const part = partOf(a);
    // With a part the embed is an inner join, so the rows can be filtered by the task's state.
    const embed = part === "all" ? TASKS_PARTY_EMBED : `tasks!inner(${TASK_PARTY_SELECT})`;
    let query = ctx.db.from("bids").select(`${BID_SELECT}, ${embed}`).eq("worker_id", ctx.userId);
    // Active: offers still waiting. Past: offers on tasks that stopped taking them and that no accept came of.
    if (part === "active") query = query.eq("tasks.status", "OPEN");
    if (part === "past") query = query.neq("tasks.status", "OPEN").eq("is_locked", false);
    const ordered = query.order("created_at", { ascending: false });
    const list = rows<Row & { id: string; task_id: string; tasks: Task | null }>(
      await (part === "past" ? ordered.order("id", { ascending: false }).range(...pageRange(a)) : ordered.limit(MY_LIST_MAX)),
    );
    // A past offer whose task I was hired on is shown by the hire, which may be on a page not loaded yet: say so.
    const hired = part === "past" && list.length
      ? new Set(rows<{ task_id: string }>(
        await ctx.db.from("assignments").select("task_id").eq("worker_id", ctx.userId).in("task_id", list.map((b) => b.task_id)),
      ).map((r) => r.task_id))
      : null;
    // Offers a customer has invited me on (they paid once; the first invited worker to accept gets the task): the server
    // says which, for me only (my_live_invites reads auth.uid()). Without the function, or if it fails, no row is marked.
    const invites = part === "active" && list.length ? await liveInvites(ctx) : null;
    // Only an accepted offer makes the bidder a party to the task; for the rest the money fields are dropped.
    return list.map((b) => ({
      ...b,
      ...(invites?.get(b.task_id) ?? {}),
      ...(hired ? { hired: hired.has(b.task_id) } : {}),
      tasks: b.tasks && b.tasks.poster_id !== ctx.userId && b.tasks.locked_bid_id !== b.id ? redactTask(b.tasks) : b.tasks,
    }));
  },

  listMyAssignments: async (ctx, a) => {
    const part = partOf(a);
    // With a part, the worker's own offer price comes along: its offer row may not be on a loaded page.
    const select = `${ASSIGNMENT_SELECT}, ${TASKS_PARTY_EMBED}${part === "all" ? "" : ", bids(price_minor)"}`;
    let query = ctx.db.from("assignments").select(select).eq("worker_id", ctx.userId);
    if (part === "active") query = query.in("status", [...LIVE_HIRE]);
    if (part === "past") query = query.in("status", [...PAST_HIRE]);
    const ordered = query.order("created_at", { ascending: false });
    const hires = rows<Row & { status: string; bid_id: string; tasks: Task | null }>(
      await (part === "past" ? ordered.order("id", { ascending: false }).range(...pageRange(a)) : ordered.limit(MY_LIST_MAX)),
    );
    // A hire that ended is not on the next worker's deal (T22): the price and payment fields go, unless the deal on the
    // task is still this worker's own (a cancelled job), the rule listMyBids has.
    const jobs = hires.map((j) =>
      j.tasks && !LIVE_HOLDS.includes(j.status) && j.tasks.locked_bid_id !== j.bid_id ? { ...j, tasks: redactTask(j.tasks) } : j
    );
    // my_task_money gives a worker only the hold made for them, so an ended hire keeps its own "₹X is yours".
    const money = await taskMoney(ctx, jobs.flatMap((j) => (j.tasks ? [j.tasks.id] : [])));
    return jobs.map((j) => (j.tasks && money[j.tasks.id] ? { ...j, tasks: { ...j.tasks, money: money[j.tasks.id] } } : j));
  },

  myPastCounts,

  /**
   * Incoming quotes on a task, cheapest first, each with the worker's profile. `once_hired`: this worker was hired on
   * the task before, so the offer is part of its record and cannot be declined.
   */
  listBidsForTask: async (ctx, a) => {
    const taskId = uuid(a, "taskId");
    const [bidsRes, hiredRes] = await Promise.all([
      ctx.db.from("bids").select(BID_SELECT).eq("task_id", taskId).order("price_minor"),
      ctx.db.from("assignments").select("worker_id").eq("task_id", taskId),
    ]);
    const bids = rows<Row & { worker_id: string }>(bidsRes);
    const hired = new Set(rows<{ worker_id: string }>(hiredRes).map((h) => h.worker_id));
    const ids = bids.map((b) => b.worker_id);
    const [people, done] = await Promise.all([profilesById(ctx, ids), jobsDoneBy(ctx, ids)]);
    return bids.map((b) => ({
      ...b,
      once_hired: hired.has(b.worker_id),
      worker_jobs_done: done ? (done.get(b.worker_id) ?? 0) : null,
      profiles: people.get(b.worker_id) ?? null,
    }));
  },

  /**
   * The offers on an open task as any signed-in worker may see them (migration 324, V08b): { total, offers }, each
   * offer only its price, when it was sent, the time it needs, the worker's name and rating, and `mine`. Never the
   * message, ids, contacts or place; the SQL function decides who may see what (blocks, hidden, head start, Hunt).
   */
  listTaskOffers: rpcOp("task_offer_board", (a) => ({ p_task: uuid(a, "taskId") })),

  /** How many quotes each of these tasks has: { [taskId]: count }. */
  countBidsByTask: async (ctx, a) => {
    const ids = uuids(a, "taskIds");
    if (ids.length === 0) return {};
    const list = rows<{ task_id: string }>(await ctx.db.from("bids").select("task_id").in("task_id", ids));
    return countBy(list, (r) => r.task_id);
  },

  /** Which of these tasks the caller has already sent an offer on (one offer per task). */
  myBidTaskIds: async (ctx, a) => {
    const ids = uuids(a, "taskIds", 100);
    if (ids.length === 0) return [];
    return rows<{ task_id: string }>(await ctx.db.from("bids").select("task_id").eq("worker_id", ctx.userId).in("task_id", ids))
      .map((r) => r.task_id);
  },
};
