import { distanceKm } from "../../_shared/rules.ts";
import { type DbResult, type Op, countBy, int, limit, num, oneOf, rows, strings, uuid } from "../core.ts";
import { type PromotableRow, crewFilled, isPromotable, pageOf, toPromotable } from "../promotable.ts";
import { type LearnedSkill, type MatchTask, rankWorkForYou } from "../workMatch.ts";
import { PROOF_SELECT } from "../columns.ts";
import { type Row, LEARNED_SKILL_SELECT, type Task, openTasksQuery, nearBox, inBox, nearFetch, nearArgOf, requestsInReach, newestFirst, soonestDue } from "./shared.ts";

/** Proofs, and the tasks that are found for a helper. */
export const DISCOVER_OPS: Record<string, Op> = {
  getProof: async (ctx, a) => {
    const res = await ctx.db.from("task_proofs").select(PROOF_SELECT).eq("task_id", uuid(a, "taskId"))
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    return res.error ? null : (res.data ?? null);
  },

  /**
   * Every proof sent on a task, newest first (migration 310): after "Ask for changes" the job screen keeps the
   * earlier proof in view as history, and tells it apart from the new one. Row rules: the worker and the poster.
   */
  listProofs: async (ctx, a) => {
    const res = await ctx.db.from("task_proofs").select(PROOF_SELECT).eq("task_id", uuid(a, "taskId"))
      .order("created_at", { ascending: false }).limit(20);
    return res.error ? [] : (res.data ?? []);
  },

  promotableTasks: async (ctx) => {
    const list = rows<{ id: string; title: string; benchmark_minor: number; status: string }>(
      await ctx.db.from("tasks").select("id,title,benchmark_minor,status").eq("poster_id", ctx.userId)
        .in("status", ["OPEN"]).order("created_at", { ascending: false }).limit(30),
    );
    if (list.length === 0) return [];
    const counts = countBy(
      rows<{ task_id: string }>(await ctx.db.from("bids").select("task_id").in("task_id", list.map((r) => r.id))),
      (b) => b.task_id,
    );
    return list.map((r) => ({ ...r, quotes: counts[r.id] ?? 0 }));
  },

  /**
   * One page of the caller's own posts that can be promoted: open, and with fewer workers than wanted
   * (task 1.21 row D). Newest first, `limit` (default 10) at a time from `offset`; `hasMore` says whether another
   * page follows. `kind` keeps tasks (request) and services apart so the two colours never mix.
   */
  promotableTasksPage: async (ctx, a) => {
    const n = limit(a, "limit", 10, 30);
    const offset = int(a, "offset", 0, 5000, 0);
    const kind = oneOf(a, "kind", ["request", "service"], "request");
    const fetched = rows<PromotableRow>(
      await ctx.db.from("tasks")
        .select("id,title,category,kind,benchmark_minor,status,crew_id,crew_size,crew_slot,hunt_until")
        .eq("poster_id", ctx.userId).eq("kind", kind).eq("status", "OPEN")
        .order("created_at", { ascending: false }).order("id", { ascending: false })
        .range(offset, offset + n),
    );
    const { items, hasMore } = pageOf(fetched, n);
    if (items.length === 0) return { items: [], hasMore: false };
    const crewIds = [...new Set(items.map((r) => r.crew_id).filter((x): x is string => Boolean(x)))];
    const filled = crewIds.length
      ? crewFilled(rows<{ crew_id: string | null; status: string }>(await ctx.db.from("tasks").select("crew_id,status").in("crew_id", crewIds)))
      : {};
    const counts = countBy(
      rows<{ task_id: string }>(await ctx.db.from("bids").select("task_id").in("task_id", items.map((r) => r.id))),
      (b) => b.task_id,
    );
    return { items: items.filter((r) => isPromotable(r, filled, Date.now())).map((r) => toPromotable(r, counts, filled)), hasMore };
  },

  /**
   * Open requests that match the caller's skills, best match first. With `near` (`{ lat, lng, radiusKm }`, the
   * worker's area), in-person requests are only those within the radius; remote ones come from anywhere (B156).
   */
  recommendedTasks: async (ctx, a) => {
    const n = limit(a, "limit", 10, 60);
    const near = nearArgOf(a);
    const newest = (q: ReturnType<typeof openTasksQuery>) => q.order("created_at", { ascending: false }).limit(60);
    const found = (near
      ? (await requestsInReach(ctx, near, newest)).sort(newestFirst)
      : rows<Task>(await newest(openTasksQuery(ctx, "request")))) as (Task & {
      title: string; category: string | null; skills: string[] | null; description: string;
    })[];
    const needles = strings(a, "skills")
      .map((s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim())
      .filter(Boolean);
    if (needles.length === 0) return found.slice(0, n);
    const score = (t: (typeof found)[number]) => {
      const hay = [t.title, t.category ?? "", (t.skills ?? []).join(" "), t.description]
        .join(" ").toLowerCase().replace(/_/g, " ");
      return needles.reduce((sum, s) => sum + (hay.includes(s) ? 1 : 0), 0);
    };
    return found.map((t) => ({ t, s: score(t) })).sort((x, y) => y.s - x.s).map((x) => x.t).slice(0, n);
  },

  /**
   * "Work for you" (row K): open requests the caller has not sent an offer on, ranked by the skills they picked and
   * the skills they learned from finished jobs (migration 293), best first; each matched one carries `match` and
   * `match_why` ("You did 3 Repairs jobs"). Posts that match nothing follow, newest first. With `near`, only
   * in-person requests in reach plus remote ones, as in recommendedTasks (B156).
   */
  workForYou: async (ctx, a) => {
    const n = limit(a, "limit", 40, 60);
    const near = nearArgOf(a);
    const [profile, learnedRes] = await Promise.all([
      ctx.db.from("profiles").select("skills").eq("id", ctx.userId).maybeSingle(),
      ctx.db.from("worker_learned_skills").select(LEARNED_SKILL_SELECT).eq("worker_id", ctx.userId).eq("hidden", false),
    ]);
    const chosen = ((profile.data as { skills?: string[] | null } | null)?.skills ?? []).filter((s) => typeof s === "string");
    // A failed learned read only loses the extra ranking, never the list.
    const learned = learnedRes.error ? [] : rows<LearnedSkill>(learnedRes);
    // Category text was typed by posters: a quote or backslash could upset the filter's list, so those are left to
    // the newest-posts read (they still rank there).
    const cats = [...new Set(learned.map((l) => l.category))].filter((c) => !/["\\]/.test(c)).slice(0, 30);
    const read = async (shape: (q: ReturnType<typeof openTasksQuery>) => PromiseLike<DbResult>) =>
      near ? await requestsInReach(ctx, near, shape) : rows<Task>(await shape(openTasksQuery(ctx, "request")));
    const newest = (q: ReturnType<typeof openTasksQuery>) => q.order("created_at", { ascending: false }).limit(60);
    // The newest posts, plus the newest in the categories they learned, so a fitting post is not lost behind 60 others.
    const [recent, fitting] = await Promise.all([
      read(newest),
      // A failed extra read only loses the extra posts, never the list.
      cats.length ? read((q) => newest(q.in("category", cats))).catch((): Task[] => []) : Promise.resolve([] as Task[]),
    ]);
    const byId = new Map<string, Task>();
    for (const t of [...fitting, ...recent]) if (!byId.has(t.id)) byId.set(t.id, t);
    const ids = [...byId.keys()];
    const quoted = ids.length
      ? new Set(rows<{ task_id: string }>(
        await ctx.db.from("bids").select("task_id").eq("worker_id", ctx.userId).in("task_id", ids),
      ).map((r) => r.task_id))
      : new Set<string>();
    const open = [...byId.values()].filter((t) => !quoted.has(t.id)) as (Task & MatchTask)[];
    return rankWorkForYou(open, chosen, learned, ctx.now?.() ?? new Date()).slice(0, n);
  },

  /** The skills the caller learned from finished jobs (migration 293), most jobs first; hidden ones included. */
  myLearnedSkills: async (ctx) =>
    rows(
      await ctx.db.from("worker_learned_skills").select(LEARNED_SKILL_SELECT).eq("worker_id", ctx.userId)
        .order("jobs_done", { ascending: false }).order("last_done_at", { ascending: false }).limit(50),
    ),

  /** Open requests that can be done from anywhere: no pin at all. */
  remoteTasks: async (ctx, a) =>
    rows(
      await openTasksQuery(ctx, "request").is("loc_lat", null).order("created_at", { ascending: false })
        .limit(limit(a, "limit", 5)),
    ),

  /** Open, pinned requests within a radius, nearest first, each with its distance. */
  tasksNear: async (ctx, a) => {
    const at = { lat: num(a, "lat", -90, 90), lng: num(a, "lng", -180, 180) };
    const radius = num(a, "radiusKm", 0, 20000);
    // Narrowed to a box around the point before the cap, so newer far-away tasks cannot crowd out near ones (B34).
    const found = rows<Task>(
      await inBox(openTasksQuery(ctx, "request").not("loc_lat", "is", null), nearBox(at, radius))
        .order("created_at", { ascending: false }).limit(200),
    );
    return found
      .map((t) => ({ ...t, km: distanceKm(at, { lat: t.loc_lat, lng: t.loc_lng }) ?? Infinity }))
      .filter((x) => x.km <= radius)
      .sort((x, y) => x.km - y.km)
      .slice(0, limit(a, "limit", 5));
  },

  /** Urgent open requests, soonest due first. With `near`, only those in reach of it, as in recommendedTasks (B156). */
  urgentTasks: async (ctx, a) => {
    const n = limit(a, "limit", 3);
    const near = nearArgOf(a);
    const soonest = (q: ReturnType<typeof openTasksQuery>) =>
      // Emergencies (migration 267) are urgent too, so they stay in this list.
      q.in("flag", ["urgent", "emergency"]).order("due_at", { ascending: true, nullsFirst: false });
    if (!near) return rows(await soonest(openTasksQuery(ctx, "request")).limit(n));
    // The pinned read is cut to the circle after SQL, so each read takes more than a page.
    return (await requestsInReach(ctx, near, (q) => soonest(q).limit(nearFetch(n)))).sort(soonestDue).slice(0, n);
  },
};
