import { type Op, limit, num, rows, rpcOp, take, uuid, uuids } from "../core.ts";
import { profilesById } from "./shared.ts";

/** Hunts, streaks, regulars, the map, age. */
export const SOCIAL_OPS: Record<string, Op> = {
  // ------------------------------------------------------- City Hunt ----
  /**
   * The finds on a Hunt (migration 158). The poster gets every find with the photo, place, pin, price and note
   * left out until they accept it; a finder gets their own finds; anyone else gets nothing. Decided in SQL.
   */
  huntFinds: rpcOp("hunt_finds_for_task", (a) => ({ p_task: uuid(a, "taskId") })),
  /** How many are looking and how many finds were sent, per Hunt, and the caller's own part. Numbers only. */
  huntCounts: async (ctx, a) => {
    const ids = uuids(a, "taskIds", 100);
    if (ids.length === 0) return [];
    return rows(await ctx.db.rpc("hunt_counts", { p_tasks: ids }));
  },
  /** The Earn side's weekly goal, on-time streak and badge counts. */
  myStreaks: rpcOp("my_streaks"),
  /**
   * People this poster hired for finished jobs, most jobs first, with the
   * categories they did: the Regulars list and the "offer it to them first" hint.
   */
  myRegulars: async (ctx) => {
    const done = rows<{ category: string | null; completed_at: string | null; assignments: { worker_id: string; status: string }[] | null }>(
      await ctx.db.from("tasks").select("category, completed_at, assignments(worker_id, status)")
        .eq("poster_id", ctx.userId).in("status", ["COMPLETED", "AUTO_COMPLETED"])
        .order("completed_at", { ascending: false }).limit(200),
    );
    const byWorker = new Map<string, { jobs: number; categories: Set<string>; lastAt: string | null }>();
    for (const t of done) {
      for (const as of t.assignments ?? []) {
        // Only the helper who was paid did the job: one who backed out (refunded) and was replaced did not (B67).
        if (as.status !== "released") continue;
        const seen = byWorker.get(as.worker_id) ?? { jobs: 0, categories: new Set<string>(), lastAt: t.completed_at };
        seen.jobs += 1;
        if (t.category) seen.categories.add(t.category);
        byWorker.set(as.worker_id, seen);
      }
    }
    if (byWorker.size === 0) return [];
    // Removed with the heart (migration 294): hidden until a newer finished job with them, like private.regulars_of.
    const removed = new Map<string, number>();
    if (byWorker.size > 0) {
      for (const r of rows<{ worker_id: string; created_at: string }>(
        await ctx.db.from("regulars_removed").select("worker_id, created_at").eq("poster_id", ctx.userId),
      )) removed.set(r.worker_id, Date.parse(r.created_at));
    }
    const stillRegular = (id: string, lastAt: string | null) => {
      const at = removed.get(id);
      return at === undefined || (lastAt !== null && Date.parse(lastAt) > at);
    };
    const people = await profilesById(ctx, [...byWorker.keys()]);
    // Not someone this poster blocked, nor a closed account: they cannot be notified (can_notify_helper refuses
    // both), so the list showed a Notify button that always failed (account sweep, 2 Dec).
    const blocked = new Set(
      rows<{ blocked_id: string }>(
        await ctx.db.from("blocks").select("blocked_id").eq("blocker_id", ctx.userId).in("blocked_id", [...byWorker.keys()]),
      ).map((b) => b.blocked_id),
    );
    return [...byWorker.entries()]
      .filter(([id, s]) => people.has(id) && id !== ctx.userId && !people.get(id)?.deleted_at && !blocked.has(id) && stillRegular(id, s.lastAt))
      .map(([id, s]) => ({ profile: people.get(id), jobs: s.jobs, categories: [...s.categories], lastAt: s.lastAt }))
      .sort((x, y) => y.jobs - x.jobs)
      // The same cap as "Send to my regulars" (private.regulars_of), so the count on its button matches.
      .slice(0, 50);
  },

  /**
   * Who is on the map around a point (migrations 159 + 160): the caller's people (finished a task together) who
   * chose to share, with a live spot rounded to a ~550 m cell (kind "mine"), and other signed-in adults who chose
   * "everyone nearby" (kind "nearby": first name only, no photo, a ~2 km cell, within 25 km). Nearest first. The SQL
   * function does the rounding and every check; no exact position is ever read.
   */
  mapPeople: rpcOp("map_people_around", (a) => ({
    p_lat: num(a, "lat", -90, 90),
    p_lng: num(a, "lng", -180, 180),
    p_radius_km: num(a, "radiusKm", 0, 50),
  })),

  /** The caller's own sharing choice: { share_live, consented_at, notice_version, audience }, or null if never set. */
  mapSharing: async (ctx) =>
    take(await ctx.db.from("map_sharing").select("share_live, consented_at, notice_version, audience").eq("user_id", ctx.userId).maybeSingle()),

  ageStatus: async (ctx) => {
    const res = await ctx.db.from("age_checks").select("passed").eq("user_id", ctx.userId).maybeSingle();
    return Boolean((take(res) as { passed?: boolean } | null)?.passed);
  },

  // ------------------------------------------------- privacy choices (migration 442) ----
  /** The latest answer to each privacy notice: { signup: { version, choice, at }, ... }. */
  myConsents: rpcOp("my_consents"),
  /** What TaskDrop holds about the caller, for "Download my data". */
  myDataCopy: rpcOp("my_data_summary"),
  /** Who may act for the caller if they die or cannot act, or null. */
  myNominee: async (ctx) =>
    take(await ctx.db.from("data_nominees").select("name, contact, relation").eq("user_id", ctx.userId).maybeSingle()),
};
