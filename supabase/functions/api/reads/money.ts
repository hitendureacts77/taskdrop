import { type Op, int, isoOrNull, limit, nowIso, coordOrNull, oneOf, rows, rpcOp, uuid, uuids } from "../core.ts";
import { noKeep } from "../publicMemo.ts";
import { PROMOTION_SELECT } from "../columns.ts";
import { MY_LIST_MAX, readFees } from "./shared.ts";

/** Wallet, money, promotions and fees. */
export const MONEY_OPS: Record<string, Op> = {
  // -------------------------------------------------------------- money ----
  // There is no wallet (339). Older apps still ask these four; they get "nothing here".
  getWallet: async (ctx) =>
    ({ user_id: ctx.userId, balance_minor: 0, clearing_minor: 0, credits_minor: 0, currency: "INR", updated_at: nowIso(ctx) }),
  listWalletActivity: async () => [],
  listPayouts: async () => [],
  listPayoutDestinations: async () => [],

  /** Escrow tied up in live, paid-for jobs. With a side, only that side's. */
  getEscrowHeld: async (ctx, a) => {
    const side = a.side == null ? null : oneOf(a, "side", ["poster", "worker"]);
    type Held = { id: string; escrow_minor: number | null; worker_id: string; tasks: { poster_id?: string; funded_at?: string | null } | null };
    // Only the caller's own jobs, asked for in the query so a staff account does not read every assignment (S1-21).
    const base = () => ctx.db.from("assignments").select("id,escrow_minor,status,worker_id,tasks!inner(poster_id,funded_at)")
      .in("status", ["assigned", "started"]).limit(MY_LIST_MAX);
    const [asWorker, asPoster] = await Promise.all([
      side === "poster" ? null : base().eq("worker_id", ctx.userId),
      side === "worker" ? null : base().eq("tasks.poster_id", ctx.userId),
    ]);
    const seen = new Set<string>();
    const list = [...(asWorker ? rows<Held>(asWorker) : []), ...(asPoster ? rows<Held>(asPoster) : [])]
      .filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
    return list
      .filter((r) => {
        if (!r.tasks?.funded_at) return false; // locked but unpaid holds no money
        const poster = r.tasks.poster_id === ctx.userId;
        const worker = r.worker_id === ctx.userId;
        return side === "poster" ? poster : side === "worker" ? worker : poster || worker;
      })
      .reduce((sum, r) => sum + (r.escrow_minor ?? 0), 0);
  },


  /** Plan B (migration 195): which money flow is on, and the caller's payee state. */
  getMoneyMode: rpcOp("my_money_mode"),

  /** Plan B: the hold on one task (null when none), for either side of the task. */
  getTaskHold: rpcOp("my_task_hold", (a) => ({ p_task_id: uuid(a, "taskId") })),
  getTaskInvites: rpcOp("my_task_invites", (a) => ({ p_task_id: uuid(a, "taskId") })),

  /** Plan B: the caller's own money record and totals. */
  getMoneyLedger: rpcOp("my_money_ledger", (a) => ({ p_limit: limit(a, "limit", 100, 500) })),

  /** Plan B (current, migration 341): what TaskDrop owes or has sent the caller, newest first. */
  getMyPayouts: rpcOp("my_payouts"),

  listPromotions: async (ctx) =>
    rows(await ctx.db.from("task_promotions").select(`${PROMOTION_SELECT}, day_budget_minor, spent_minor, alerted_count, task:tasks(title, kind, status)`).eq("user_id", ctx.userId).order("created_at", { ascending: false }).limit(20)),

  /** The Promote screen's facts for one of my posts (migration 203): budget limits, lengths, how busy the area is, campaign. */
  promotionQuote: rpcOp("promotion_quote", (a) => ({ p_task_id: uuid(a, "taskId") })),
  /**
   * The auction for the top places (migration 203): live promotions of one kind near the caller, the top places
   * marked. A new top place is charged its second price in the database, once; the same place again within a few
   * minutes is free, so a retry never charges twice. Never reused (freshness NEVER_REUSE). taskIds: the posts in the
   * list the caller is looking at (after filters); only those can win.
   */
  promotedLive: rpcOp("promoted_live", (a) => ({
    p_kind: oneOf(a, "kind", ["request", "service"]),
    p_lat: coordOrNull(a, "lat", 90),
    p_lng: coordOrNull(a, "lng", 180),
    p_radius_km: int(a, "radiusKm", 1, 100, 10),
    p_surface: oneOf(a, "surface", ["list", "home", "map", "search"], "list"),
    p_task_ids: a.taskIds == null ? null : uuids(a, "taskIds", 500),
  })),
  /** What the payer of one promotion sees: spend, top shows, price, saw it, opened, by place, offers, alerted (owner only). */
  promotionResults: rpcOp("promotion_results", (a) => ({ p_promotion_id: uuid(a, "promotionId") })),

  /** The live ad auction's running order: { [taskId]: rank }. Rank 1 wins. */
  adAuctionRanks: async (ctx) => {
    const res = await ctx.db.rpc("ad_auction");
    // Same `{}` as always, marked so the shared memo (3.5b layer D) never keeps an answer born of an error.
    if (res.error) return noKeep({});
    const out: Record<string, number> = {};
    for (const r of (res.data ?? []) as { task_id: string; rank: number | null }[]) out[r.task_id] = Number(r.rank ?? 0);
    return out;
  },

  /** The live fee settings, with the defaults when a key is missing. */
  platformFees: (ctx) => readFees(ctx),

  /**
   * The promotion budgets and lengths staff set in the admin (migration 114), as stored. The app
   * checks their shape and falls back to its defaults; startPromotion still refuses anything else.
   * The app used to read the settings table itself, which the gateway-only lockdown would stop.
   */
  promotionTiers: async (ctx) => {
    const list = rows<{ key: string; value: unknown }>(
      await ctx.db.from("settings").select("key,value").in("key", ["promotion_daily_budgets_minor", "promotion_durations_days"]),
    );
    const value = (k: string) => list.find((r) => r.key === k)?.value ?? null;
    return { budgetsMinor: value("promotion_daily_budgets_minor"), days: value("promotion_durations_days") };
  },

  /** Platform fees the caller actually paid since a date, from the rows that moved the money. */
  feesSince: async (ctx, a) => {
    const iso = isoOrNull(a, "since") ?? "1970-01-01T00:00:00Z";
    // The commission is read here, not taken from the app: an argument named
    // "commission" is still accepted (the old app sends one) and ignored.
    const { commission } = await readFees(ctx);
    const [posted, worked] = await Promise.all([
      ctx.db.from("tasks").select("id, locked_minor, funded_at, assignments(escrow_minor)").eq("poster_id", ctx.userId)
        .not("funded_at", "is", null).gte("funded_at", iso),
      ctx.db.from("assignments").select("worker_id, tasks!inner(locked_minor, status, completed_at)").eq("worker_id", ctx.userId)
        // Only work this person was paid for: a worker who left pays no fee, and the next worker's price is not theirs (T22).
        .eq("status", "released"),
    ]);
    let serviceMinor = 0;
    for (const t of (posted.data ?? []) as { locked_minor: number | null; assignments: { escrow_minor: number }[] | null }[]) {
      const held = Math.max(0, ...(t.assignments ?? []).map((x) => x.escrow_minor));
      serviceMinor += Math.max(0, held - (t.locked_minor ?? 0));
    }
    let commissionMinor = 0;
    for (const x of (worked.data ?? []) as { tasks: { locked_minor: number | null; status: string; completed_at: string | null } | null }[]) {
      const t = x.tasks;
      if (!t || !["COMPLETED", "AUTO_COMPLETED"].includes(t.status)) continue;
      if (t.completed_at && t.completed_at < iso) continue;
      commissionMinor += Math.round((t.locked_minor ?? 0) * commission);
    }
    return { serviceMinor, commissionMinor };
  },
};
