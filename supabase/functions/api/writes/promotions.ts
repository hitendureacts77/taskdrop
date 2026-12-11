import { type Op, MONEY_MAX, bool, int, oneOf, rpcOp, uuid } from "../core.ts";
import { taskOnly } from "./shared.ts";

/** Promotions, ad counting and alert settings. */
export const PROMOTION_OPS: Record<string, Op> = {
  // ---- promotions and ads ----
  startPromotion: rpcOp("start_promotion", (a) => ({
    ...taskOnly(a),
    p_days: int(a, "days", 1, 30),
    p_amount_minor: int(a, "amountMinor", 1, MONEY_MAX),
  })),
  activatePromotion: rpcOp("activate_promotion", (a) => ({
    p_promotion_id: uuid(a, "promotionId"),
    p_payment_id: uuid(a, "paymentId"),
  })),
  cancelPromotion: rpcOp("cancel_promotion", (a) => ({ p_promotion_id: uuid(a, "promotionId") })),
  /** Best-effort: a feed that renders must not fail because delivery could not be logged. */
  recordAdImpression: async ({ db }, a) => {
    await db.rpc("record_ad_impression", taskOnly(a));
    return null;
  },
  recordAdClick: async ({ db }, a) => {
    await db.rpc("record_ad_click", taskOnly(a));
    return null;
  },
  /** Free and best-effort (migration 203): one showing of a promoted post that is not a top place, and where. */
  recordPromoView: async ({ db }, a) => {
    await db.rpc("record_promo_view", {
      ...taskOnly(a),
      p_surface: oneOf(a, "surface", ["list", "home", "map", "search", "alert", "detail", "other"], "other"),
      p_top: bool(a, "top"),
    });
    return null;
  },
  /** Change my push switches or task alert choices (migration 322); a missing key keeps its value. */
  setNotificationSettings: rpcOp("notification_settings_set", (a) => {
    const opt = (k: string) => (a[k] == null ? null : bool(a, k));
    return {
      p_offers: opt("offers"), p_messages: opt("messages"), p_updates: opt("updates"), p_tips: opt("tips"),
      p_alerts_on: opt("alertsOn"),
      p_alerts_per_day: a.alertsPerDay == null ? null : int(a, "alertsPerDay", 1, 5),
      p_pause_days: a.pauseDays == null ? null : int(a, "pauseDays", 0, 7),
    };
  }),
  setPromoAlerts: rpcOp("set_promo_alerts", (a) => ({ p_on: bool(a, "on", true) })),
};
