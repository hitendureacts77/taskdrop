/**
 * Paging for the "My" lists and Saved (full app review F17 / C15).
 *
 * Nothing changes for a call without these arguments (old app builds): the whole list, as before.
 *   part: "active"  everything still going, never paged (what the screens count and act on)
 *   part: "past"    finished history, newest first, `limit` (default 30) at a time from `offset`
 *   myPastCounts    how many cards the history tabs hold, so a tab's number is right before its pages are loaded
 * Answers keep their shape: the same rows in the same order.
 */
import { type Args, type Ctx, type Op, int, limit, nowIso, oneOf, rows } from "./core.ts";

/** Rows per history page. */
export const PAGE = 30;
/** The most one call returns, paged or not (S1-21). */
export const LIST_CAP = 500;

export type Part = "all" | "active" | "past";

export const partOf = (a: Args): Part => (a.part == null ? "all" : oneOf(a, "part", ["active", "past"]));

/** The first and last row (inclusive) of the page asked for. */
export function pageRange(a: Args, fallback = PAGE): [number, number] {
  const n = limit(a, "limit", fallback, LIST_CAP);
  const offset = int(a, "offset", 0, 100_000, 0);
  return [offset, offset + n - 1];
}

/** A finished task: nothing about it waits on anyone. */
export const PAST_TASK = ["COMPLETED", "AUTO_COMPLETED", "CANCELLED"] as const;
/** A hire still going, and one that is over. */
export const LIVE_HIRE = ["assigned", "started"] as const;
export const PAST_HIRE = ["released", "refunded"] as const;

type SlotRow = { id: string; crew_id?: string | null; crew_slot?: number | null; created_at?: string };

/**
 * A crew is several task rows and one card, so a page never shows part of one: the other slots of every crew in
 * `list` are read and added. Order stays newest first.
 */
export async function wholeCrews<T extends SlotRow>(
  list: T[],
  readCrews: (crewIds: string[]) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<T[]> {
  const crewIds = [...new Set(list.map((t) => t.crew_id).filter((x): x is string => Boolean(x)))];
  if (crewIds.length === 0) return list;
  const res = await readCrews(crewIds);
  if (res.error || !Array.isArray(res.data)) return list;
  const have = new Set(list.map((t) => t.id));
  const more = (res.data as T[]).filter((t) => !have.has(t.id));
  if (more.length === 0) return list;
  return [...list, ...more].sort((x, y) => String(y.created_at ?? "").localeCompare(String(x.created_at ?? "")));
}

/**
 * One crew counts once, in the tab crewSummary (apps/mobile/src/lib/crewCards.ts) puts a finished crew in. A finished
 * task the customer moved to Closed (poster_closed_at, migration 325) counts as closed, like the app's posterTabOf.
 */
export function pastTaskCounts(
  list: { status: string; crew_id: string | null; poster_closed_at?: string | null }[],
  liveCrews: Set<string>,
): { completed: number; closed: number } {
  let completed = 0;
  let closed = 0;
  const crews = new Map<string, boolean>();
  for (const t of list) {
    const done = t.status !== "CANCELLED" && !t.poster_closed_at;
    if (!t.crew_id) {
      if (done) completed++;
      else closed++;
    } else if (!liveCrews.has(t.crew_id)) {
      crews.set(t.crew_id, (crews.get(t.crew_id) ?? false) || done);
    }
  }
  for (const done of crews.values()) {
    if (done) completed++;
    else closed++;
  }
  return { completed, closed };
}

/**
 * The worker's Closed tab (apps/mobile/src/lib/taskRows.ts workerRows): hires that are over, plus offers that no
 * hire came from on tasks no longer taking offers. A hire that ended while the task went back to offers is not over
 * when the worker's offer is still in: it shows under Offers instead.
 */
export function pastWorkCount(
  hires: { task_id: string; status: string; bids?: { is_locked: boolean } | null; tasks?: { status: string } | null }[],
  deadOffers: { task_id: string }[],
): number {
  const hired = new Set(hires.map((h) => h.task_id));
  const offered = (h: (typeof hires)[number]) => h.status === "refunded" && h.tasks?.status === "OPEN" && h.bids?.is_locked === false;
  const over = hires.filter((h) => (PAST_HIRE as readonly string[]).includes(h.status) && !offered(h)).length;
  return over + deadOffers.filter((b) => !hired.has(b.task_id)).length;
}

/** The numbers on the history tabs, from rows of two or three short columns. */
export const myPastCounts: Op = async (ctx: Ctx, a: Args) => {
  if (oneOf(a, "side", ["poster", "worker"]) === "poster") {
    const list = rows<{ status: string; crew_id: string | null; poster_closed_at: string | null }>(
      await ctx.db.from("tasks").select("status, crew_id, poster_closed_at").eq("poster_id", ctx.userId).eq("kind", "request").limit(LIST_CAP * 2),
    );
    const past = (PAST_TASK as readonly string[]);
    const live = new Set(list.filter((t) => t.crew_id && !past.includes(t.status)).map((t) => t.crew_id!));
    return pastTaskCounts(list.filter((t) => past.includes(t.status)), live);
  }
  const [hires, offers, saved] = await Promise.all([
    ctx.db.from("assignments").select("task_id, status, tasks(status), bids(is_locked)").eq("worker_id", ctx.userId).limit(LIST_CAP * 2),
    ctx.db.from("bids").select("task_id, tasks!inner(status)").eq("worker_id", ctx.userId).neq("tasks.status", "OPEN")
      .limit(LIST_CAP * 2),
    ctx.db.from("saved_tasks").select("task_id, tasks!inner(status, hunt_until)", { count: "exact", head: true })
      .eq("user_id", ctx.userId).eq("tasks.status", "OPEN")
      .or("hunt_until.is.null,hunt_until.gt." + nowIso(ctx), { referencedTable: "tasks" }),
  ]);
  return {
    closed: pastWorkCount(rows(hires), rows(offers)),
    saved: (saved as { count?: number | null }).count ?? null,
  };
};
