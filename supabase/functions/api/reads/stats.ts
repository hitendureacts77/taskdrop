import { type Op, bad, int, limit, coordOrNull, oneOf, rpcOp, str, take } from "../core.ts";
import { catalogKind, catalogRefusal, catalogContactRefusal, catalogArgs, catalogCall } from "./shared.ts";

/** Stats, catalog and trending lists. */
export const STATS_OPS: Record<string, Op> = {
  myStats: rpcOp("my_stats", (a) => ({ p_role: oneOf(a, "role", ["worker", "poster"]) })),
  /** What would stop the caller deleting their account right now (migration 087). */
  accountDeletionCheck: rpcOp("account_deletion_check"),
  platformStats: rpcOp("platform_stats", (a) => ({ p_days: int(a, "days", 1, 3650, 30) })),
  platformHighlights: rpcOp("platform_highlights"),
  /**
   * The sign-in page's three real numbers (review I2, migration 323): open tasks, workers active now and the top pay
   * posted today, for a launch area, 25 km around a rough point, or all of India. Each is null below 3. The point is
   * rounded to 0.1 degree here too, so a precise one never reaches the database and the shared answer is reused.
   */
  liveCounts: rpcOp("live_counts", (a) => {
    const lat = coordOrNull(a, "lat", 90);
    const lng = coordOrNull(a, "lng", 180);
    if ((lat === null) !== (lng === null)) throw bad(lat === null ? "lat" : "lng");
    const round = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
    return { p_lat: round(lat), p_lng: round(lng) };
  }),
  listCatalog: rpcOp("catalog_list", (a) => ({ p_kind: catalogKind(a) })),
  checkCatalogTerm: async (ctx, a) => {
    const kind = catalogKind(a);
    const text = str(a, "text", 60);
    const refused = catalogContactRefusal(kind, text);
    if (refused) return refused;
    const res = catalogRefusal(kind, take<Record<string, unknown>>(await catalogCall(ctx, "catalog_check_for", await catalogArgs(kind, text))));
    void ctx.catalogEmbeddings?.().catch(() => {});
    return res;
  },
  trendingCategories: rpcOp("trending_categories", (a) => ({ p_limit: limit(a, "limit", 8, 50) })),
  topEarners: rpcOp("top_earners", (a) => ({
    p_kind: oneOf(a, "kind", ["top_rated", "most_active", "new_talent"]),
    p_limit: limit(a, "limit", 10, 50),
  })),
};
