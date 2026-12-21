import { FEES, TIMING, distanceKm } from "../../_shared/rules.ts";
import { type Args, type CatalogFn, type Ctx, type DbResult, type Op, GENERIC, MONEY_MAX, OpError, bad, int, limit, nowIso, num, oneOf, rows, str, take } from "../core.ts";
import { type Understanding, fitOf, titleHasAll, nearConcepts, nearLine, rankedSearch, refreshCatalogSynonyms, relevantOnly, suggestConcepts, understand, whyLine } from "../search.ts";
import { findContactIssue } from "../../_shared/contacts.ts";
import { embedText, toVectorLiteral } from "../../_shared/meaning.ts";
import { PROFILE_PUBLIC_SELECT, TASK_PUBLIC_SELECT, redactTask } from "../columns.ts";

/** Most rows one "my" list returns. Said here so a long list is cut on purpose, not by the database's own row cap (S1-21). */
export const MY_LIST_MAX = 500;

export type Row = Record<string, unknown>;
/** A learned skill as the worker's own screens read it (migration 293). */
export const LEARNED_SKILL_SELECT = "category_key, category, skill, jobs_done, last_done_at, hidden";
export type Task = Row & { id: string; poster_id: string; status: string; loc_lat: number | null; loc_lng: number | null };

/** Holds that make a worker a party to the deal (H91); a refunded one is a hire that ended. */
export const LIVE_HOLDS = ["assigned", "started", "released"];

/**
 * Task rows that may belong to someone else, with the money and hiring fields kept only on the ones the caller is a
 * party to (task 2.18 A): their own posts, and tasks they are hired on. `hired` is the set of task ids the caller
 * already knows they are hired on; without it, one lookup is made, and only when a row that is not the caller's own
 * is past OPEN (an assignment exists only after the offer is accepted).
 */
export async function forCaller<T extends Task>(ctx: Ctx, list: T[], hired?: Set<string>): Promise<T[]> {
  const others = list.filter((t) => t.poster_id !== ctx.userId);
  if (others.length === 0) return list;
  let mine = hired ?? new Set<string>();
  if (!hired && others.some((t) => t.status !== "OPEN")) {
    const res = await ctx.db.from("assignments").select("task_id").in("task_id", others.map((t) => t.id)).eq("worker_id", ctx.userId)
      .in("status", LIVE_HOLDS);
    mine = new Set(rows<{ task_id: string }>(res).map((r) => r.task_id));
  }
  return list.map((t) => (t.poster_id === ctx.userId || mine.has(t.id) ? t : redactTask(t)));
}

/** One task's recorded money, as my_task_money (migration 334) gives it to the two people on the hire. */
export type TaskMoney = Row & { payee?: string | null; by_invite?: boolean | null };

/** The recorded money for these tasks, in one call. A failed read is "nothing known", never a failed list. */
export async function taskMoney(ctx: Ctx, ids: string[]): Promise<Record<string, TaskMoney>> {
  if (ids.length === 0) return {};
  try {
    const res = await ctx.db.rpc("my_task_money", { p_task_ids: [...new Set(ids)] });
    const data = res.error ? null : res.data;
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, TaskMoney>) : {};
  } catch {
    return {};
  }
}

/** The tasks with their recorded money as `money`, only on those that have any. */
export async function withMoney<T extends Task>(ctx: Ctx, list: T[]): Promise<T[]> {
  const money = await taskMoney(ctx, list.map((t) => t.id));
  return list.map((t) => (money[t.id] ? { ...t, money: money[t.id] } : t));
}

/** Profiles for a set of ids, keyed by id. Public fields only: the private ones are never in an answer about a person. */
export async function profilesById(ctx: Ctx, ids: (string | null | undefined)[]): Promise<Map<string, Row>> {
  const want = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (want.length === 0) return new Map();
  const people = rows<Row & { id: string }>(await ctx.db.from("profiles").select(PROFILE_PUBLIC_SELECT).in("id", want));
  return new Map(people.map((p) => [p.id, p]));
}

/**
 * The public cards of the people on these tasks (posters, and with `workers` the hired workers too), keyed by id
 * (task_people, migration 315). Asked beside the task read, so a screen waits one round trip less (F8, F9). The
 * database decides as for the two reads it replaces: the caller's own row rules. Never throws: a failed or empty
 * answer only means the caller reads the missing profiles the old way.
 */
export async function peopleOfTasks(ctx: Ctx, taskIds: string[], workers = false): Promise<Map<string, Row>> {
  try {
    const res = await ctx.db.rpc("task_people", { p_task_ids: taskIds, p_workers: workers });
    const list = !res.error && Array.isArray(res.data) ? (res.data as Row[]) : [];
    return new Map(list.filter((x) => typeof x?.display_name !== "undefined").map((x) => [String(x.id), x]));
  } catch {
    return new Map();
  }
}

/**
 * How many tasks each of these workers finished and was paid for (workers_jobs_done, migration 438), the number their
 * public profile shows. Null when it could not be read, so the app leaves it out instead of saying 0. Never throws.
 */
export async function jobsDoneBy(ctx: Ctx, workerIds: string[]): Promise<Map<string, number> | null> {
  const ids = [...new Set(workerIds)];
  // The function answers for 100 people at a time.
  const groups = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, (i + 1) * 100));
  try {
    const answers = await Promise.all(groups.map((g) => ctx.db.rpc("workers_jobs_done", { p_ids: g })));
    if (answers.some((res) => res.error || !Array.isArray(res.data))) return null;
    const rows = answers.flatMap((res) => res.data as { worker_id: string; jobs_done: number }[]);
    return new Map(rows.map((r) => [r.worker_id, Number(r.jobs_done)]));
  } catch {
    return null;
  }
}

/** `known` plus a profiles read for any of `ids` it does not have. */
export async function withProfiles(ctx: Ctx, known: Map<string, Row>, ids: (string | null | undefined)[]): Promise<Map<string, Row>> {
  const missing = ids.filter((id) => id && !known.has(id));
  if (missing.length === 0) return known;
  return new Map([...known, ...(await profilesById(ctx, missing))]);
}

/**
 * Open posts of one kind that the caller could take on (never their own). A City Hunt that has stopped taking finds
 * (hunt_until passed) stays OPEN while its poster reviews, but nobody can act on it any more, so it is left out (B86).
 * A task whose date has passed stays: it is open until someone is picked, and the server switches it to no fixed
 * date within 15 minutes (plan 1.19 J, migration 216).
 */
export function openTasksQuery(ctx: Ctx, kind: "request" | "service") {
  return ctx.db
    .from("tasks")
    .select(TASK_PUBLIC_SELECT)
    .eq("status", "OPEN")
    .or(`hunt_until.is.null,hunt_until.gt.${nowIso(ctx)}`)
    .eq("kind", kind)
    .neq("poster_id", ctx.userId);
}

/** Open posts of one kind with no pin (can be done from anywhere), newest first: Home's remote rows (./home.ts). */
export async function remoteOpenTasks(ctx: Ctx, kind: "request" | "service", n: number): Promise<Task[]> {
  return rows<Task>(await openTasksQuery(ctx, kind).is("loc_lat", null).order("created_at", { ascending: false }).limit(n));
}

/** The two kinds of catalog term. */
export const catalogKind = (a: Args) => oneOf(a, "kind", ["skill", "category"]);

/** What a refused word is told, in words a person can act on. */
export function catalogRefusalMessage(kind: string, reason: unknown): string {
  const thing = kind === "category" ? "category" : "skill";
  switch (reason) {
    case "length": return "Keep it between 2 and 30 letters.";
    case "letters": return `Type the ${thing} in English letters.`;
    case "contact":
    case "rude": return `A ${thing} can't have a phone number, email, link or rude words. Type just the ${thing}.`;
    case "hidden": return "That one can't be used. Pick another.";
    default: return "That one can't be used. Pick another.";
  }
}

/** Adds the `message` to a refused answer; any other answer passes through. */
export function catalogRefusal(kind: string, res: unknown): unknown {
  if (res && typeof res === "object" && (res as { result?: unknown }).result === "refused") {
    return { ...(res as object), message: catalogRefusalMessage(kind, (res as { reason?: unknown }).reason) };
  }
  return res;
}

/** A phone number, email or link is refused here, before the database or the model is asked. */
export function catalogContactRefusal(kind: string, text: string): { result: "refused"; reason: "contact"; message: string } | null {
  if (!findContactIssue(text)) return null;
  return { result: "refused", reason: "contact", message: catalogRefusalMessage(kind, "contact") };
}

/**
 * The arguments for catalog_check_for / catalog_add_for. The meaning vector is always worked out here, never taken
 * from the app (migration 228); null when the model is not available. The threshold lives in the database
 * (private.catalog_settings.min_meaning) and the caller's id is added by `ctx.catalogRpc`.
 */
export async function catalogArgs(kind: string, text: string): Promise<Record<string, unknown>> {
  const v = await embedText(text);
  return { p_kind: kind, p_text: text, p_embedding: v ? toVectorLiteral(v) : null };
}

/** Calls a service-role catalog function for the caller, or refuses when the server has no service key. */
export function catalogCall(ctx: Ctx, fn: CatalogFn, args: Record<string, unknown>): PromiseLike<DbResult> {
  if (!ctx.catalogRpc) throw new OpError(GENERIC, "INTERNAL");
  return ctx.catalogRpc(fn, args);
}

export const kindArg = (a: Args) => oneOf(a, "kind", ["request", "service"], "request");

export type NearBox = { minLat: number; maxLat: number; minLng: number | null; maxLng: number | null };

/**
 * A latitude/longitude box that holds every spot within `radius` km of `at`, for narrowing a distance read in SQL
 * before the exact distance is worked out (B34: capping the newest rows first, then filtering by distance, dropped
 * nearby posts). Slightly wider than the circle, never narrower: 111 km a degree (the exact figure is 111.2), and the
 * longitude span is taken at the box edge farthest from the equator. The longitude bound is left off (null) where it
 * would wrap past 180 degrees or reach a pole; past 2,000 km there is no box at all (null).
 */
export function nearBox(at: { lat: number; lng: number }, radius: number): NearBox | null {
  if (!(radius >= 0) || radius > 2000) return null;
  const dLat = radius / 111;
  const minLat = Math.max(-90, at.lat - dLat);
  const maxLat = Math.min(90, at.lat + dLat);
  const edge = Math.max(Math.abs(minLat), Math.abs(maxLat));
  if (edge >= 89) return { minLat, maxLat, minLng: null, maxLng: null };
  const dLng = radius / (111 * Math.cos((edge * Math.PI) / 180));
  if (at.lng - dLng < -180 || at.lng + dLng > 180) return { minLat, maxLat, minLng: null, maxLng: null };
  return { minLat, maxLat, minLng: at.lng - dLng, maxLng: at.lng + dLng };
}

/** `q` narrowed to the box (PostgREST gte/lte on loc_lat and loc_lng); unchanged when there is no box. */
export function inBox<Q extends { gte(c: string, v: number): Q; lte(c: string, v: number): Q }>(q: Q, box: NearBox | null): Q {
  if (!box) return q;
  const out = q.gte("loc_lat", box.minLat).lte("loc_lat", box.maxLat);
  return box.minLng !== null && box.maxLng !== null ? out.gte("loc_lng", box.minLng).lte("loc_lng", box.maxLng) : out;
}

/** How many rows a radius search reads inside its box before the exact distance cut, for a page of `n`. */
export const nearFetch = (n: number) => Math.min(500, Math.max(n * 3, 200));

export type Near = { lat: number; lng: number; radius: number };

/** The optional `near` argument, `{ lat, lng, radiusKm }`, checked before anything is asked of the database; null when absent. */
export function nearArgOf(a: Args): Near | null {
  const nearArg = a.near as Args | null | undefined;
  if (nearArg != null && typeof nearArg !== "object") throw bad("near");
  return nearArg
    ? { lat: num(nearArg, "lat", -90, 90), lng: num(nearArg, "lng", -180, 180), radius: num(nearArg, "radiusKm", 0, 20000) }
    : null;
}

/**
 * Whether a task is in reach of a worker at `near` (B156): a remote task (no pin) can be done from anywhere, an
 * in-person one only within the radius.
 */
export const inReach = (near: Near) => (t: { loc_lat: unknown; loc_lng: unknown }): boolean => {
  if (t.loc_lat == null) return true;
  const km = distanceKm(near, { lat: t.loc_lat as number | null, lng: t.loc_lng as number | null });
  return km !== null && km <= near.radius;
};

/**
 * Open requests in reach of `near` (B156): pinned ones read inside the box around it (in SQL, before the cap, B34)
 * and kept only within the radius, and remote ones from anywhere. `read` adds the list's own filter, order and cap
 * to each of the two reads; the caller orders the merged list.
 */
export async function requestsInReach(
  ctx: Ctx,
  near: Near,
  read: (q: ReturnType<typeof openTasksQuery>) => PromiseLike<DbResult>,
): Promise<Task[]> {
  const [pinned, remote] = await Promise.all([
    read(inBox(openTasksQuery(ctx, "request").not("loc_lat", "is", null), nearBox(near, near.radius))),
    read(openTasksQuery(ctx, "request").is("loc_lat", null)),
  ]);
  return [...rows<Task>(pinned).filter(inReach(near)), ...rows<Task>(remote)];
}

/** Newest first, by `created_at`. */
export const newestFirst = (x: { created_at?: unknown }, y: { created_at?: unknown }) =>
  String(y.created_at ?? "").localeCompare(String(x.created_at ?? ""));

/** Soonest due first, undated last (the urgent list's order). */
export const soonestDue = (x: { due_at?: unknown }, y: { due_at?: unknown }) => {
  const due = (t: { due_at?: unknown }) => (typeof t.due_at === "string" ? Date.parse(t.due_at) : Infinity);
  return due(x) - due(y);
};

/** A task still holding money: chosen and paid for, but not yet finished. */
export const IN_PROGRESS = new Set(["LOCKED", "TASK_STARTED", "OVERDUE", "WORK_DONE", "REVISION_REQUESTED", "DISPUTED"]);

export type LiveFees = { commission: number; posterFee: number; clearingDays: number; cancelFine: number; flow: "plan_b" };

/**
 * The fee settings as they are now (the admin can change them), with the
 * built-in rules as the fallback when a key is missing or unreadable.
 */
export async function readFees(ctx: Ctx): Promise<LiveFees> {
  const res = await ctx.db.from("settings").select("key,value")
    .in("key", ["worker_commission_pct", "poster_service_fee_pct", "clearing_period_days", "post_start_cancel_penalty_pct"]);
  const list = (res.data ?? []) as { key: string; value: unknown }[];
  // A missing, empty or out-of-range value is "unreadable": the built-in rule is used, not 0%.
  const get = (k: string, d: number, max = 1) => {
    const raw = list.find((r) => r.key === k)?.value;
    if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) return d;
    const v = Number(raw);
    return Number.isFinite(v) && v >= 0 && v < max ? v : d;
  };
  return {
    commission: get("worker_commission_pct", FEES.WORKER_COMMISSION_PCT),
    posterFee: get("poster_service_fee_pct", FEES.POSTER_SERVICE_FEE_PCT),
    clearingDays: get("clearing_period_days", TIMING.CLEARING_PERIOD_DAYS, 366),
    // The Terms point at How fees work for this one too.
    cancelFine: get("post_start_cancel_penalty_pct", FEES.POST_START_CANCEL_PENALTY_PCT),
    // Pay per task is the only money flow (339). Older apps still read it here.
    flow: "plan_b",
  };
}


/** `drop`: the chip ids the searcher took off (smart search). */
export const dropArg = (a: Args): string[] =>
  Array.isArray(a.drop) ? a.drop.filter((x): x is string => typeof x === "string" && /^[a-z]{2,20}$/.test(x)).slice(0, 10) : [];

/**
 * Ranked rows, best first. With a point: only those within the exact radius, and a small nudge for being closer
 * (up to half the weight of the freshness part), so two equally good matches show the nearer one first.
 * When the search names a kind of work, posts plainly about another kind are left out and close kinds come after
 * the real matches with a line saying so (fitOf in ./search.ts).
 */
export function orderRanked<T extends { id: string; loc_lat: unknown; loc_lng: unknown; title?: unknown; description?: unknown; category?: unknown }>(
  found: T[],
  ranked: { ids: { id: string; score: number }[]; u: Understanding },
  near: Near | null,
): (T & { match_why: string | null })[] {
  const score = new Map(ranked.ids.map((r) => [r.id, r.score]));
  return found
    .map((t) => {
      const fit = fitOf(t, ranked.u);
      if (fit === "off") return null;
      let s = score.get(t.id) ?? 0;
      // A close kind of work never outranks a real match.
      if (fit === "near") s -= 10;
      // A title with every word of the search comes before one that only matched by meaning or in the text.
      if (titleHasAll(t, ranked.u)) s += 0.6;
      if (near) {
        const km = distanceKm(near, { lat: t.loc_lat as number | null, lng: t.loc_lng as number | null });
        if (km === null || km > near.radius) return null;
        s += 0.05 * (1 - km / Math.max(near.radius, 0.1));
      }
      return { t: { ...t, match_why: fit === "near" ? nearLine(t, ranked.u) : whyLine(t, ranked.u) }, s };
    })
    .filter((x): x is { t: T & { match_why: string | null }; s: number } => x !== null)
    .sort((x, y) => y.s - x.s)
    .map((x) => x.t)
    .filter(dropRepeats());
}

/** Keeps the first of two posts that are the same words from the same person (the same task posted twice). */
function dropRepeats() {
  const seen = new Set<string>();
  return (t: { id: string; title?: unknown; description?: unknown; poster_id?: unknown }) => {
    // Without words there is nothing to compare, so nothing is a repeat.
    if (!String(t.title ?? "").trim()) return true;
    const key = `${String(t.poster_id ?? t.id)}|${String(t.title ?? "").trim().toLowerCase()}|${String(t.description ?? "").trim().toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
}

/** The rows for ranked ids, read the way the caller may see them (members: row level security; guests: guest_open_posts). */
export type RowsFor = (ctx: Ctx, kind: "request" | "service", ids: string[]) => Promise<Task[]>;
export const memberRows: RowsFor = async (ctx, kind, ids) => rows<Task>(await openTasksQuery(ctx, kind).in("id", ids));

/**
 * The two smart search hint reads, for members and guests alike: `rowsFor` decides what the caller may see, `viewer`
 * leaves the caller's own posts out. Every count uses the same ranked search as the list.
 */
export function searchHintOps(rowsFor: RowsFor, viewer: (ctx: Ctx) => string | null): Record<"searchSuggest" | "searchFallbacks", Op> {
  /** How many open posts a search finds (within the radius when `near` is given). */
  const countFor = async (ctx: Ctx, kind: "request" | "service", text: string, near: Near | null): Promise<number> => {
    const ranked = await rankedSearch(ctx.db as never, { kind, text, viewer: viewer(ctx), box: near ? nearBox(near, near.radius) : null, limit: 200 });
    if (!ranked || ranked.ids.length === 0) return 0;
    const list = await rowsFor(ctx, kind, ranked.ids.map((r) => r.id));
    return near ? orderRanked(list, ranked, near).length : relevantOnly(list, ranked.u).length;
  };
  /** How many remote posts (no pin) a search finds anywhere. */
  const remoteCount = async (ctx: Ctx, kind: "request" | "service", text: string): Promise<number> => {
    const ranked = await rankedSearch(ctx.db as never, { kind, text, viewer: viewer(ctx), limit: 200 });
    if (!ranked || ranked.ids.length === 0) return 0;
    return relevantOnly(await rowsFor(ctx, kind, ranked.ids.map((r) => r.id)), ranked.u).filter((t) => t.loc_lat == null).length;
  };
  return {
    /**
     * "Looks like you mean" while typing, and the chips once searched: the kinds of work a search points to, each
     * with how many open posts match it (within the area when `near` is given), plus the spelling fix if one was made.
     * `counts: false` skips the counts, for every keystroke.
     */
    searchSuggest: async (ctx, a) => {
      await refreshCatalogSynonyms();
      const near = nearArgOf(a);
      const text = typeof a.q === "string" ? a.q.trim().slice(0, 200) : "";
      const kind = kindArg(a);
      const u = understand(text, { drop: dropArg(a), exact: a.exact === true });
      const found = suggestConcepts(text);
      const suggestions = a.counts === false
        ? found.map((c) => ({ id: c.id, label: c.label, count: null }))
        : await Promise.all(found.map(async (c) => ({ id: c.id, label: c.label, count: await countFor(ctx, kind, c.says[0], near) })));
      return { corrected: u.corrected, chips: u.chips, suggestions };
    },
    /** Next steps when a search finds nothing: how many within 25 km, how many remote, close kinds of work. */
    searchFallbacks: async (ctx, a) => {
      await refreshCatalogSynonyms();
      const near = nearArgOf(a);
      const text = typeof a.q === "string" ? a.q.trim().slice(0, 200) : "";
      if (!text) return { wider: null, remote: 0, related: null };
      const kind = kindArg(a);
      const u = understand(text, { drop: dropArg(a) });
      const wideKm = 25;
      const close = nearConcepts(u.chips);
      const [wider, remote, relatedCounts] = await Promise.all([
        near && near.radius < wideKm
          ? countFor(ctx, kind, text, { ...near, radius: wideKm }).then((count) => ({ km: wideKm, count }))
          : Promise.resolve(null),
        remoteCount(ctx, kind, text),
        Promise.all(close.map((c) => countFor(ctx, kind, c.says[0], near))),
      ]);
      const related = close.length
        ? { labels: close.map((c) => c.label), q: close.map((c) => c.says[0]).join(" "), count: relatedCounts.reduce((x, y) => x + y, 0) }
        : null;
      return { wider, remote, related };
    },
  };
}

/**
 * searchTasks' rows. `onRanked` hears the ranked ids before the rows are read, so a caller can ask for something
 * else about them in the same round trip.
 */
export async function searchRows(ctx: Ctx, a: Args, onRanked?: (ids: string[]) => void): Promise<Task[]> {
  // Checked before anything is asked of the database.
  const near = nearArgOf(a);
  const text = typeof a.q === "string" ? a.q.trim().slice(0, 200) : "";
  const n = limit(a);
  const pillar = a.pillar != null ? str(a, "pillar", 40) : null;
  const minMinor = typeof a.minMinor === "number" ? int(a, "minMinor", 0, MONEY_MAX) : null;
  const maxMinor = typeof a.maxMinor === "number" ? int(a, "maxMinor", 0, MONEY_MAX) : null;

  if (text) {
    const ranked = await rankedSearch(ctx.db as never, {
      kind: kindArg(a), text, drop: dropArg(a), exact: a.exact === true, viewer: ctx.userId, pillar, minMinor, maxMinor,
      box: near ? nearBox(near, near.radius) : null, limit: near ? nearFetch(n) : Math.max(n, 60),
    });
    if (ranked) {
      ctx.searchFill?.();
      if (ranked.ids.length === 0) return [];
      onRanked?.(ranked.ids.map((r) => r.id));
      // Read through row level security, so hidden and blocked posts stay out exactly as before.
      const found = rows<Task>(await openTasksQuery(ctx, kindArg(a)).in("id", ranked.ids.map((r) => r.id)));
      return orderRanked(found, ranked, near).slice(0, n);
    }
    // search_posts is not in the database yet: the old word match below.
  }

  let q = openTasksQuery(ctx, kindArg(a));
  if (text) {
    // Commas and parens would break out of PostgREST's or() filter grammar.
    const safe = text.replace(/[,()*%\\]/g, " ").trim();
    if (safe) q = q.or(`title.ilike.%${safe}%,description.ilike.%${safe}%`);
  }
  if (pillar != null) q = q.eq("pillar", pillar);
  if (minMinor != null) q = q.gte("benchmark_minor", minMinor);
  if (maxMinor != null) q = q.lte("benchmark_minor", maxMinor);
  if (!near) return rows<Task>(await q.order("created_at", { ascending: false }).limit(n));

  // With a point, SQL first narrows to a box around it and reads more than a page (B34: capping first and
  // filtering after dropped nearby tasks behind newer far-away ones). The exact distance is then checked here,
  // newest first as before, and only then is the page cut. A task with no pin cannot be shown to be within any
  // radius, so it is not.
  const found = rows<Task>(await inBox(q, nearBox(near, near.radius)).order("created_at", { ascending: false }).limit(nearFetch(n)));
  return found.filter((t) => {
    const km = distanceKm(near, { lat: t.loc_lat, lng: t.loc_lng });
    return km !== null && km <= near.radius;
  }).slice(0, n);
}

/** My live invites by task: { invited, invite_minor, invite_expires_at }. Never throws: an older database has no function. */
export async function liveInvites(ctx: Ctx): Promise<Map<string, Row> | null> {
  try {
    const res = await ctx.db.rpc("my_live_invites");
    if (res.error || !Array.isArray(res.data)) return null;
    const out = new Map<string, Row>();
    for (const r of res.data as Row[]) {
      if (typeof r?.task_id === "string") out.set(r.task_id, { invited: true, invite_minor: r.offer_minor ?? null, invite_expires_at: r.expires_at ?? null });
    }
    return out;
  } catch {
    return null;
  }
}
