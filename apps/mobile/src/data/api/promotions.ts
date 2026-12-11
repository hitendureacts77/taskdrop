import { callApi } from '../../lib/gateway';
import { isGuestOp } from '../../lib/guest';
import { reusePublic } from '../../lib/freshness';
import { myId, act, ask, quietly, toMap } from './core';

export type Promotion = {
  id: string;
  task_id: string;
  amount_minor: number;
  days: number;
  status: 'pending' | 'active' | 'expired' | 'cancelled';
  starts_at: string | null;
  ends_at: string | null;
  created_at: string;
  /** listPromotions only (migration 203). */
  day_budget_minor?: number | null;
  spent_minor?: number;
  alerted_count?: number;
  task?: { title: string; kind: 'request' | 'service'; status: string } | null;
};

export const startPromotion = (taskId: string, days: number, amountMinor: number) =>
  act<Promotion>('startPromotion', { taskId, days, amountMinor });
export const activatePromotion = (promotionId: string, paymentId: string) =>
  act<Promotion>('activatePromotion', { promotionId, paymentId });
export const cancelPromotion = (promotionId: string) => act<Promotion>('cancelPromotion', { promotionId });
export const listPromotions = () => ask<Promotion[]>('listPromotions', {}, []);

/** The live ad auction's running order. Rank 1 is the winning campaign. */
export async function adAuctionRanks(): Promise<Map<string, number>> {
  // Reused for a few seconds only while the admin switch "public cache: app" is on (lib/freshness.ts). The
  // empty fallback on a failure is made here, outside the reuse, so it is never kept.
  try {
    if (!(await myId()) && !isGuestOp('adAuctionRanks')) return new Map();
    return toMap(await reusePublic('adAuctionRanks', '{}', () => callApi<Record<string, number>>('adAuctionRanks', {})));
  } catch {
    return new Map();
  }
}

export async function recordAdImpression(taskId: string): Promise<void> {
  await quietly('recordAdImpression', { taskId }, null);
}

export async function recordAdClick(taskId: string): Promise<void> {
  await quietly('recordAdClick', { taskId }, null);
}

// ------------------------------------------------- promotions: bidding (migration 203) ---

/** Everything the Promote screen needs for one post: budget limits, lengths, how busy the area is, its campaign. */
export type PromotionQuote = {
  kind: 'request' | 'service';
  remote: boolean;
  days: number[];
  minDayMinor: number;
  maxDayMinor: number;
  floorMinor: number;
  topSlots: number;
  viewerTopPerDay: number;
  areaKm: number;
  /** Other live promotions of the same kind in the area. */
  others: number;
  /** Average price of a top show in the area over the last 7 days; null when there is none yet. */
  areaPriceMinor: number | null;
  areaTopShowsDay: number | null;
  nearbyActive: number;
  promotion: {
    id: string; status: Promotion['status']; days: number; amountMinor: number; dayBudgetMinor: number | null;
    startsAt: string | null; endsAt: string | null;
  } | null;
};

export const promotionQuote = (taskId: string) => act<PromotionQuote>('promotionQuote', { taskId });
export const setPromoAlerts = (on: boolean) => act<boolean>('setPromoAlerts', { on });

/** A live promotion near the viewer; `top` when it won a top place in this auction (place 1 or 2). */
export type PromotedLive = {
  task_id: string;
  promotion_id: string;
  /** Who posted it: for a service, the helper to lift in Hire-side lists and the helpers map. */
  poster_id: string;
  top: boolean;
  place: number | null;
};

/**
 * Runs the auction for the top places when a list opens: live promoted tasks (kind 'request', for people
 * earning) or services (for people hiring) near a point. `taskIds` is the list the viewer is looking at after
 * their filters; only those can win. The server charges the winners, once per few minutes per viewer.
 */
export async function promotedLive(
  kind: 'request' | 'service',
  near: { lat: number; lng: number; radiusKm?: number } | null,
  opts: { surface?: 'list' | 'home' | 'map' | 'search'; taskIds?: string[] } = {},
): Promise<PromotedLive[]> {
  if (!(await myId())) return [];
  return quietly<PromotedLive[]>('promotedLive', {
    kind, lat: near?.lat ?? null, lng: near?.lng ?? null, radiusKm: Math.round(near?.radiusKm ?? 10),
    surface: opts.surface ?? 'list',
    ...(opts.taskIds ? { taskIds: opts.taskIds.slice(0, 500) } : {}),
  }, []);
}

export type PromoSurface = 'list' | 'home' | 'map' | 'search' | 'alert' | 'detail';

/** One showing of a promoted post that is not a top place (labels, map pins, alerts). Free; never fails the screen. */
export async function recordPromoView(taskId: string, surface: PromoSurface, top: boolean): Promise<void> {
  await quietly('recordPromoView', { taskId, surface, top }, null);
}

/** What the payer of a promotion sees. */
export type PromotionResults = {
  promotionId: string;
  taskId: string;
  kind: 'request' | 'service';
  status: Promotion['status'];
  days: number;
  amountMinor: number;
  dayBudgetMinor: number;
  spentMinor: number;
  todaySpentMinor: number;
  todayBudgetMinor: number;
  startsAt: string | null;
  endsAt: string | null;
  /** When it stops spending: the end, or up to 2 days later while money is left. */
  lastEndAt: string | null;
  topShows: number;
  avgPriceMinor: number | null;
  areaPriceMinor: number | null;
  saw: number;
  onTop: number;
  opened: number;
  bySurface: Partial<Record<PromoSurface | 'other', number>>;
  offersSince: number;
  offersBefore: number;
  alerted: number;
};

export const promotionResults = (promotionId: string) => act<PromotionResults>('promotionResults', { promotionId });

// -------------------------------------------------------------- payments ---

