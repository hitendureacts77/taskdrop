import { distanceKm } from "../_shared/rules.ts";
import { type Ctx, type Op, limit, oneOf, take } from "./core.ts";
import { MEDIA_OPS } from "./media.ts";
import { READ_OPS, remoteOpenTasks } from "./reads.ts";

/**
 * Home in one request (speed review J2, C8). Home used to wait on four requests one after another: the profile
 * (for the home place), two searches (near and a wide 60-row read kept only for its remote rows), the posters of
 * the rows, then the signed links of their pictures. This op answers all of that at once, and, on the first load
 * only, the promoted places for the same rows.
 *
 * Nothing here is new data: each part is exactly what the matching single op would answer the same caller
 * (searchTasks, attachPosters, signMedia, promotedLive, the caller's own home place), so a batched answer shows
 * nothing a single op would not. The old ops are unchanged and still used by older app builds.
 */

/** The same reach as the app's Home (apps/mobile/src/lib/homePlace.ts; a test keeps them equal). */
export const HOME_FEED_RADIUS_KM = 25;
export const HOME_FEED_REMOTE_MAX = 10;

type Row = Record<string, unknown> & { id: string; loc_lat: number | null; loc_lng: number | null; media_path?: string | null };
type At = { lat: number; lng: number };

/** The caller's own home place (the area on their profile), or null when none is set. */
async function homePlace(ctx: Ctx): Promise<At | null> {
  const me = take<{ loc_lat: unknown; loc_lng: unknown } | null>(
    await ctx.db.from("profiles").select("loc_lat, loc_lng").eq("id", ctx.userId).maybeSingle(),
  );
  const lat = me?.loc_lat;
  const lng = me?.loc_lng;
  return typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

/** Near listings nearest first, then remote ones (no pin) newest first: the app's nearThenRemote (lib/homePlace.ts). */
export function nearThenRemote<T extends Row>(near: readonly T[], remote: readonly T[], at: At): T[] {
  const pinned = near
    .filter((t) => t.loc_lat != null && t.loc_lng != null)
    .map((t) => ({ t, d: distanceKm(at, { lat: t.loc_lat, lng: t.loc_lng }) ?? Infinity }))
    .sort((x, y) => x.d - y.d)
    .map((x) => x.t);
  const seen = new Set(pinned.map((t) => t.id));
  const far = remote.filter((t) => (t.loc_lat == null || t.loc_lng == null) && !seen.has(t.id)).slice(0, HOME_FEED_REMOTE_MAX);
  return [...pinned, ...far];
}

/** The lists Earn Home shows with their posters; only these may be asked through listWithPosters. */
export const POSTER_LISTS = ["remoteTasks", "tasksNear", "recommendedTasks", "urgentTasks"] as const;

export const HOME_OPS: Record<string, Op> = {
  /**
   * One of Earn Home's lists with each task's poster attached: what attachPosters(<list>(...)) answers, in one
   * request instead of two back to back (speed review J2). args: op (one of POSTER_LISTS), args (that op's own
   * arguments, checked by it). Rows keep the list's order and its own extra fields (tasksNear's km); a task the
   * caller can no longer see drops out, as with attachPosters.
   */
  listWithPosters: async (ctx, a) => {
    const op = oneOf(a, "op", POSTER_LISTS);
    const inner = a.args && typeof a.args === "object" && !Array.isArray(a.args) ? (a.args as Record<string, unknown>) : {};
    const found = (await READ_OPS[op](ctx, inner)) as Row[];
    if (!Array.isArray(found) || found.length === 0) return [];
    const attached = (await READ_OPS.attachPosters(ctx, { taskIds: found.map((t) => t.id) })) as Row[];
    const byId = new Map(attached.map((t) => [t.id, t]));
    return found.flatMap((t) => {
      const full = byId.get(t.id);
      return full ? [{ ...t, ...full }] : [];
    });
  },

  /**
   * Home's feed, ready to draw. args: kind ('request' for Earn, 'service' for Hire), limit (near rows, default 20),
   * around (true: listings around the caller's home place, then remote ones; Hire's plain Home), promo (true: also
   * run the auction for the top places, surface 'home', for exactly these rows; the app asks only on a first load).
   *
   * Answers { at, rows, media, promoted }: the home place used (null when none), the rows with their poster, the
   * signed card-size links of their pictures ({ path: url }), and the promoted places (null when not asked or
   * refused, then the app asks promotedLive itself).
   */
  homeFeed: async (ctx, a) => {
    const kind = oneOf(a, "kind", ["request", "service"], "request");
    const n = limit(a, "limit", 20, 40);
    const around = a.around === true;
    const promo = a.promo === true;

    const at = await homePlace(ctx);
    let found: Row[];
    if (around && at) {
      // Only the remote rows of the old wide read were ever shown: read those (at most HOME_FEED_REMOTE_MAX) directly.
      const [near, remote] = await Promise.all([
        READ_OPS.searchTasks(ctx, { kind, near: { lat: at.lat, lng: at.lng, radiusKm: HOME_FEED_RADIUS_KM }, limit: n }) as Promise<Row[]>,
        remoteOpenTasks(ctx, kind, HOME_FEED_REMOTE_MAX) as Promise<Row[]>,
      ]);
      found = nearThenRemote(near, remote, at);
    } else {
      found = (await READ_OPS.searchTasks(ctx, { kind, limit: n })) as Row[];
    }

    const ids = found.map((t) => t.id);
    // Posters (and the caller's view of each row) exactly as attachPosters answers them.
    const rows = ids.length ? ((await READ_OPS.attachPosters(ctx, { taskIds: ids })) as Row[]) : [];
    const paths = [...new Set(rows.map((r) => r.media_path).filter((p): p is string => typeof p === "string" && p.length > 0))];

    const [media, promoted] = await Promise.all([
      paths.length ? (MEDIA_OPS.signMedia(ctx, { paths: paths.slice(0, 200), size: "card" }) as Promise<Record<string, string>>).catch(() => ({})) : Promise.resolve({}),
      promo && rows.length
        ? Promise.resolve(READ_OPS.promotedLive(ctx, {
          kind, lat: at?.lat ?? null, lng: at?.lng ?? null, radiusKm: 10, surface: "home", taskIds: rows.map((r) => r.id),
        })).catch(() => null)
        : Promise.resolve(null),
    ]);
    return { at, rows, media, promoted };
  },
};
