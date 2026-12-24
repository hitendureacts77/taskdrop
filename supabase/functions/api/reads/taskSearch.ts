import { type DbResult, type Op, limit, rows, take, uuid, uuids } from "../core.ts";
import { ASSIGNMENT_SELECT, BID_SELECT, PROFILE_PUBLIC_SELECT, TASK_PARTY_SELECT } from "../columns.ts";
import { type Row, type Task, LIVE_HOLDS, forCaller, taskMoney, profilesById, peopleOfTasks, withProfiles, memberRows, searchHintOps, searchRows } from "./shared.ts";

/** Searching and opening one task. */
export const TASK_SEARCH_OPS: Record<string, Op> = {
  /**
   * Open tasks matching the search screen's filters. Every filter is optional. With words (`q`), the posts are the
   * ones that match what was meant, best first (smart search, migration 223, ./search.ts); each carries `match_why`,
   * the short line saying why it came up. `drop` takes chips off, `exact: true` keeps the spelling as typed.
   */
  searchTasks: (ctx, a) => searchRows(ctx, a),

  ...searchHintOps(memberRows, (ctx) => ctx.userId),

  /** Attach each task's poster profile, for feed rows that show identity. */
  attachPosters: async (ctx, a) => {
    const ids = uuids(a, "taskIds");
    if (ids.length === 0) return [];
    const tasks = await forCaller(ctx, rows<Task>(await ctx.db.from("tasks").select(TASK_PARTY_SELECT).in("id", ids)));
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const people = await profilesById(ctx, tasks.map((t) => t.poster_id));
    // Same order the caller asked in; anything no longer visible drops out.
    return ids
      .map((id) => byId.get(id))
      .filter((t): t is Task => Boolean(t))
      .map((t) => ({ ...t, poster: people.get(t.poster_id) ?? null }));
  },

  /**
   * searchTasks with each task's poster attached: what attachPosters(searchTasks(...)) answers, in one request
   * instead of two back to back. Same filters and arguments as searchTasks. Explore waited 13 s on that pair on
   * a busy moment (2026-10-29): each request paid its own sign-in check and queue on the server.
   */
  searchTasksWithPosters: async (ctx, a) => {
    // With words, the ranked ids are known before the rows: their posters are asked for beside them (F9).
    let early: Promise<Map<string, Row>> | undefined;
    const found = await searchRows(ctx, a, (ids) => {
      early = peopleOfTasks(ctx, ids);
    });
    if (found.length === 0) return [];
    const people = await withProfiles(ctx, (await early) ?? new Map(), found.map((t) => t.poster_id));
    return found.map((t) => ({ ...t, poster: people.get(t.poster_id) ?? null }));
  },

  getTask: async (ctx, a) => {
    const taskId = uuid(a, "taskId");
    // The hired-worker check runs beside the read, so a worker's page waits no longer for it.
    const [taskRes, hiredRes] = await Promise.all([
      ctx.db.from("tasks").select(TASK_PARTY_SELECT).eq("id", taskId).maybeSingle(),
      // Only a live hold counts as hired (H91): a worker whose hire was dropped is not on the new deal.
      ctx.db.from("assignments").select("task_id").eq("task_id", taskId).eq("worker_id", ctx.userId)
        .in("status", LIVE_HOLDS).limit(1),
    ]);
    const task = take<Task | null>(taskRes);
    if (!task) return null;
    return (await forCaller(ctx, [task], new Set(rows<{ task_id: string }>(hiredRes).map((r) => r.task_id))))[0];
  },

  /** The task, the assignment holding its escrow, and both people, in one round trip. */
  getTaskDetail: async (ctx, a) => {
    const taskId = uuid(a, "taskId");
    // The task, its holds, its typed address, the people on it and its money do not depend on each other: ask for all
    // at once (this answer is what a job screen waits on, so each round trip saved is a shorter grey wait, B11, F8).
    const [taskRes, assignmentsRes, privateRow, onIt, money] = await Promise.all([
      ctx.db.from("tasks").select(TASK_PARTY_SELECT).eq("id", taskId).maybeSingle(),
      ctx.db.from("assignments").select(ASSIGNMENT_SELECT).eq("task_id", taskId).order("created_at", { ascending: false }),
      // The typed address (migration 126) and the exact pin (074): row-level security lets only the poster, the hired
      // worker (from the start of the work until it is finished and paid, 438) and staff read them.
      // A failed read (migration not applied yet) is just "no address", never a failed task page.
      ctx.db.from("task_private").select("address, loc_lat, loc_lng").eq("task_id", taskId).maybeSingle(),
      peopleOfTasks(ctx, [taskId], true),
      taskMoney(ctx, [taskId]),
    ]);
    const taskRow = take<Task | null>(taskRes);
    if (!taskRow) return null;
    const list = rows<Row & { status: string; worker_id: string }>(assignmentsRes);
    // The poster and the hired worker see the money fields; anyone else who can read the task does not. Only a live
    // hold counts (H91): a worker whose hire was dropped, or who lost the race to start, does not see the new deal's.
    const hired = new Set(
      list.filter((x) => x.worker_id === ctx.userId && LIVE_HOLDS.includes(x.status)).map(() => taskRow.id),
    );
    const task = (await forCaller(ctx, [taskRow], hired))[0];
    // A task can carry stale holds from workers who lost the race to start.
    const assignment = list.find((x) => x.status === "started" || x.status === "released") ?? list[0] ?? null;
    const people = await withProfiles(ctx, onIt, [task.poster_id, assignment?.worker_id]);
    const exact = privateRow.data as { address?: string | null; loc_lat?: number | null; loc_lng?: number | null } | null;
    return {
      task: money[task.id] ? { ...task, money: money[task.id] } : task,
      address: exact?.address ?? null,
      // The public pin is rounded to the area, so a customer who set only a pin never reached the worker (24 Dec 2026).
      pin: exact?.loc_lat != null && exact.loc_lng != null ? { lat: exact.loc_lat, lng: exact.loc_lng } : null,
      assignment,
      poster: people.get(task.poster_id) ?? null,
      worker: assignment ? (people.get(assignment.worker_id) ?? null) : null,
    };
  },

  /**
   * For a list of my tasks, in one read: who was hired, what was held for it, and my own review of it (2 Dec 2026).
   * My tasks used to look the person up one task at a time and only for the first 12, so later finished cards had
   * no name ("?", "Done"), and nothing told the card a review was already given. Only tasks the caller posted or
   * was hired on come back; the review is the caller's own (one per task, migration 284).
   */
  myTaskPeople: async (ctx, a) => {
    const ids = uuids(a, "taskIds", 100);
    if (ids.length === 0) return [];
    const [tasksRes, assignmentsRes, reviewsRes] = await Promise.all([
      ctx.db.from("tasks").select("id, poster_id").in("id", ids),
      ctx.db.from("assignments").select(ASSIGNMENT_SELECT).in("task_id", ids).order("created_at", { ascending: false }),
      ctx.db.from("reviews").select("task_id, rating, comment, created_at").eq("author_id", ctx.userId).in("task_id", ids),
    ]);
    const tasks = rows<{ id: string; poster_id: string }>(tasksRes);
    const holds = rows<Row & { task_id: string; status: string; worker_id: string; escrow_minor: number | null }>(assignmentsRes);
    const reviews = rows<{ task_id: string; rating: number; comment: string | null; created_at: string }>(reviewsRes);
    // The same pick as getTaskDetail: the hold that started (or was paid out), else the newest.
    const holdOf = (taskId: string) => {
      const mine = holds.filter((h) => h.task_id === taskId);
      return mine.find((h) => h.status === "started" || h.status === "released") ?? mine[0] ?? null;
    };
    const parts = tasks
      .map((t) => ({ t, hold: holdOf(t.id) }))
      .filter(({ t, hold }) => t.poster_id === ctx.userId || hold?.worker_id === ctx.userId);
    const people = await profilesById(ctx, parts.map((x) => x.hold?.worker_id));
    return parts.map(({ t, hold }) => {
      const review = reviews.find((r) => r.task_id === t.id) ?? null;
      return {
        taskId: t.id,
        worker: hold ? (people.get(hold.worker_id) ?? null) : null,
        // A hire whose profile is gone (account deleted) still has a hold: the card says so instead of guessing.
        hired: Boolean(hold),
        escrowMinor: hold?.escrow_minor ?? null,
        myReview: review ? { rating: review.rating, comment: review.comment, createdAt: review.created_at } : null,
      };
    });
  },

  getPosterStats: async (ctx, a) => {
    const posterId = uuid(a, "posterId");
    const [profile, tasks] = await Promise.all([
      ctx.db.from("profiles").select(PROFILE_PUBLIC_SELECT).eq("id", posterId).maybeSingle(),
      // Counted by the database: no rows come back, and a long history is not cut by the row limit.
      ctx.db.from("tasks").select("id", { count: "exact", head: true }).eq("poster_id", posterId),
    ]);
    const list = rows(tasks);
    return { profile: take(profile), requestsPosted: (tasks as DbResult).count ?? list.length };
  },

  /** My offer on a task, or null. `once_hired`: I was hired on it before, so the offer cannot be withdrawn. */
  getMyBid: async (ctx, a) => {
    const taskId = uuid(a, "taskId");
    const [bidRes, hiredRes] = await Promise.all([
      ctx.db.from("bids").select(BID_SELECT).eq("task_id", taskId).eq("worker_id", ctx.userId).maybeSingle(),
      ctx.db.from("assignments").select("task_id").eq("task_id", taskId).eq("worker_id", ctx.userId).limit(1),
    ]);
    const bid = take<Row | null>(bidRes);
    return bid ? { ...bid, once_hired: rows(hiredRes).length > 0 } : null;
  },

  /** Whether the caller may quote on a task, and why not when they may not. */
  canQuoteOn: async (ctx, a) => {
    const taskId = uuid(a, "taskId");
    const res = await ctx.db.from("tasks").select("poster_id,status,kind,hunt_window").eq("id", taskId).maybeSingle();
    const t = res.data as { poster_id: string; status: string; kind: string; hunt_window: string | null } | null;
    if (res.error || !t) return { allowed: true }; // let the write decide
    if (t.poster_id === ctx.userId) {
      return { allowed: false, code: "own", reason: "This is your own request — you cannot send an offer for it." };
    }
    if (t.kind !== "request") {
      return {
        allowed: false,
        code: "closed",
        reason: "This is a worker’s service, not a request — only requests take offers.",
      };
    }
    if (t.hunt_window) return { allowed: false, code: "closed", reason: "This is a Hunt: send a find instead of an offer." };
    if (t.status !== "OPEN") return { allowed: false, code: "closed", reason: "This request is no longer open for offers." };
    const [mine, passed] = await Promise.all([
      ctx.db.from("bids").select("id").eq("task_id", taskId).eq("worker_id", ctx.userId).maybeSingle(),
      // 328: after a customer declines this worker's offer on this task, no new offer from them.
      ctx.db.from("offer_declines").select("task_id").eq("task_id", taskId).eq("worker_id", ctx.userId).maybeSingle(),
    ]);
    if (passed.data) return { allowed: false, code: "declined", reason: "The customer passed on your offer for this task. You can offer on other tasks." };
    if (mine.data) return { allowed: false, code: "duplicate", reason: "You already sent an offer for this task. You can edit it until the customer picks someone." };
    return { allowed: true };
  },
};
