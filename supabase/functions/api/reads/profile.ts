import { distanceKm } from "../../_shared/rules.ts";
import { type Op, RESERVED_USERNAMES, limit, num, oneOf, rows, rpcOp, take, uuid } from "../core.ts";
import { CREW_MESSAGE_SELECT, PROFILE_OWNER_SELECT, PROFILE_PUBLIC_SELECT, REVIEW_SELECT } from "../columns.ts";
import { type Row, profilesById, openTasksQuery, nearBox, inBox } from "./shared.ts";

/** Profiles, helpers near you, reviews. */
export const PROFILE_OPS: Record<string, Op> = {
  // ------------------------------------------------------------- people ----
  getProfile: async (ctx, a) => {
    const id = uuid(a, "userId");
    // Your own row adds the referral code and weekly goal; anyone else's is the public fields only.
    // payout_upi (empty since migration 073, replaced by payout_destinations) and the sign-out cutoff fields are in no answer (H13, H45).
    return take(await ctx.db.from("profiles").select(id === ctx.userId ? PROFILE_OWNER_SELECT : PROFILE_PUBLIC_SELECT).eq("id", id).maybeSingle());
  },

  isAdmin: async (ctx) => {
    const res = await ctx.db.from("user_roles").select("role").eq("user_id", ctx.userId).eq("role", "admin").maybeSingle();
    return !res.error && Boolean(res.data);
  },

  /** Is this @handle free? Same rule as the database check. */
  usernameAvailable: async (ctx, a) => {
    const handle = typeof a.username === "string" ? a.username.trim().toLowerCase() : "";
    if (!/^[a-z0-9_]{3,20}$/.test(handle)) return false;
    // Saving a reserved name is refused (writes.ts), so it is never shown as free (B69).
    if (RESERVED_USERNAMES.has(handle)) return false;
    const res = await ctx.db.from("profiles").select("id").eq("username", handle).maybeSingle();
    if (res.error) return false;
    const hit = res.data as { id: string } | null;
    if (hit) return hit.id === ctx.userId;
    // A suspended person's profile is hidden (migration 409), but their username is still taken. If this cannot be
    // asked, the name shows as free and saving it is refused, as for any name taken in the meantime.
    const taken = await ctx.db.rpc("username_taken", { p_username: handle });
    return taken.error !== null || taken.data !== true;
  },

  /** Workers around lately, most recent first; only people who offer work; never the caller. */
  listActiveWorkers: async (ctx, a) => {
    const since = new Date((ctx.now?.() ?? new Date()).getTime() - 30 * 60_000).toISOString();
    const res = await ctx.db.from("profiles").select(PROFILE_PUBLIC_SELECT).gt("last_seen_at", since).not("onboarded_at", "is", null)
      .is("deleted_at", null) // deleted accounts never show in a list (B30)
      // PostgREST wants the empty array literally: skills=neq.{}
      .filter("skills", "neq", "{}").neq("id", ctx.userId)
      .order("last_seen_at", { ascending: false }).limit(limit(a, "limit", 12));
    return res.error ? [] : (res.data ?? []);
  },

  /**
   * People who offer work around a point, nearest first, for a poster's map.
   * Only the public, rounded area (migration 074) is used and sent, never the
   * private spot, and only the few fields a map card shows. Each comes with
   * their newest open service listing (`top_service`) and how many they have,
   * so the map can say what they offer; people with a listing but no skills
   * count as helpers too.
   */
  workersNear: async (ctx, a) => {
    const at = { lat: num(a, "lat", -90, 90), lng: num(a, "lng", -180, 180) };
    const radius = num(a, "radiusKm", 0, 20000);
    const cols = "id, display_name, username, avatar_url, skills, worker_rating_avg, worker_rating_count, last_seen_at, loc_lat, loc_lng, loc_label";
    // Narrowed to a box around the point before the 300 cap, so people seen more recently far away cannot crowd
    // out helpers nearby (B34).
    const box = nearBox(at, radius);
    const people = () =>
      inBox(ctx.db.from("profiles").select(cols)
        .not("onboarded_at", "is", null).is("deleted_at", null).not("loc_lat", "is", null).neq("id", ctx.userId), box);
    // Open service listings, newest first. B68: one newest-500 read across the whole country let a nearby older
    // listing drop out, so listings with a pin are read inside the same box, and listings with no pin (most of
    // them: a service is often not tied to a spot) are read on their own. Which helper a listing belongs to, and
    // how far away they are, still comes from the helper's public area below.
    const listingQuery = () =>
      ctx.db.from("tasks").select("id, poster_id, title, benchmark_minor, category, created_at")
        .eq("status", "OPEN").eq("kind", "service").neq("poster_id", ctx.userId);
    const [res, pinned, unpinned] = await Promise.all([
      // PostgREST wants the empty array literally: skills=neq.{}
      people().filter("skills", "neq", "{}").order("last_seen_at", { ascending: false, nullsFirst: false }).limit(300),
      inBox(listingQuery(), box).order("created_at", { ascending: false }).limit(500),
      listingQuery().is("loc_lat", null).order("created_at", { ascending: false }).limit(500),
    ]);
    // Listings fail soft: helpers still show, just without a service.
    // With no box (a huge radius) both reads can return the same unpinned listing: keep it once.
    const offerById = new Map<string, Row>();
    for (const r of [pinned, unpinned]) {
      if (r.error) continue;
      for (const t of (r.data ?? []) as Row[]) if (typeof t.poster_id === "string") offerById.set(String(t.id), t);
    }
    const listings = [...offerById.values()]
      .sort((x, y) => String(y.created_at ?? "").localeCompare(String(x.created_at ?? "")))
      .map((t) => ({
        id: String(t.id), poster_id: String(t.poster_id), title: String(t.title ?? ""),
        price_minor: Number(t.benchmark_minor ?? 0), category: (t.category as string | null) ?? null,
      }));
    const byPoster = new Map<string, typeof listings>();
    for (const l of listings) byPoster.set(l.poster_id, [...(byPoster.get(l.poster_id) ?? []), l]);
    const found = rows<Row & { id: string; loc_lat: number; loc_lng: number }>(res);
    const seen = new Set(found.map((p) => p.id));
    // Sellers with a listing pinned inside the box are asked for first, so unpinned listings from anywhere cannot
    // crowd them out of the 300.
    const posterIds = (r: typeof pinned) => (r.error ? [] : ((r.data ?? []) as Row[]).map((t) => t.poster_id));
    const sellersOnly = [...new Set([...posterIds(pinned), ...posterIds(unpinned)])]
      .filter((id): id is string => typeof id === "string" && !seen.has(id)).slice(0, 300);
    // Up to 300 ids, asked 100 at a time so the request address stays short.
    const chunks: string[][] = [];
    for (let i = 0; i < sellersOnly.length; i += 100) chunks.push(sellersOnly.slice(i, i + 100));
    for (const more of await Promise.all(chunks.map((ids) => people().in("id", ids)))) {
      if (!more.error) found.push(...((more.data ?? []) as typeof found));
    }
    return found
      .map((p) => {
        const mine = byPoster.get(p.id) ?? [];
        const top = mine[0];
        return {
          ...p,
          km: distanceKm(at, { lat: p.loc_lat, lng: p.loc_lng }) ?? Infinity,
          top_service: top ? { id: top.id, title: top.title, price_minor: top.price_minor, category: top.category } : null,
          service_count: mine.length,
        };
      })
      .filter((x) => x.km <= radius)
      .sort((x, y) => x.km - y.km)
      .slice(0, limit(a, "limit", 12));
  },

  /** One helper's open service listings, newest first: the cards on the map's helper sheet. */
  workerServices: async (ctx, a) =>
    rows(
      await openTasksQuery(ctx, "service").eq("poster_id", uuid(a, "userId"))
        .order("created_at", { ascending: false }).limit(limit(a, "limit", 10, 20)),
    ),

  /** Reviews about someone in one role. Poster and worker reputations are never merged. */
  listReviewsAbout: async (ctx, a) => {
    const list = rows<Row & { author_id: string }>(
      await ctx.db.from("reviews").select(REVIEW_SELECT).eq("subject_id", uuid(a, "userId"))
        .eq("about_role", oneOf(a, "role", ["admin", "poster", "worker"]))
        .order("created_at", { ascending: false }).limit(limit(a, "limit", 10)),
    );
    const people = await profilesById(ctx, list.map((r) => r.author_id));
    return list.map((r) => ({ ...r, author: people.get(r.author_id) ?? null }));
  },

  publicProfileStats: rpcOp("public_profile_stats", (a) => ({ p_user: uuid(a, "userId") })),

  // -------------------------------------------------- poster options ----
  /** A crew job's slots; names only for the crew itself (migration 134). */
  crewOverview: rpcOp("crew_overview", (a) => ({ p_crew: uuid(a, "crewId") })),
  listCrewMessages: async (ctx, a) =>
    rows(
      await ctx.db.from("crew_messages").select(CREW_MESSAGE_SELECT).eq("crew_id", uuid(a, "crewId"))
        .order("created_at", { ascending: true }).limit(limit(a, "limit", 200, 500)),
    ),
  /** Before-and-after photos a helper's customers let them show. */
  workerProofPhotos: rpcOp("worker_proof_photos", (a) => ({ p_worker: uuid(a, "userId") })),
};
