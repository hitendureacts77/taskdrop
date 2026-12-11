import { callApi } from '../../lib/gateway';
import { reusePublic } from '../../lib/freshness';
import { ask } from './core';
import type { TaskKind } from './taskLists';

export type PromotableTask = {
  id: string;
  title: string;
  benchmark_minor: number;
  status: string;
  quotes: number;
};

export const promotableTasks = () => ask<PromotableTask[]>('promotableTasks', {}, []);

/** A promotable post on the picker: open, with fewer workers than wanted ("1 of 5 workers"). */
export type PromotablePost = PromotableTask & {
  category: string | null;
  kind: 'request' | 'service';
  crew_id: string | null;
  filled: number;
  wanted: number;
};

export const PROMOTABLE_PAGE = 10;

/** The caller's promotable posts, newest first, one page at a time. `hasMore` says whether "Show more" has anything. */
export const promotableTasksPage = (kind: TaskKind, offset = 0, limit = PROMOTABLE_PAGE) =>
  ask<{ items: PromotablePost[]; hasMore: boolean }>('promotableTasksPage', { kind, offset, limit }, { items: [], hasMore: false });

/** Daily budgets in whole rupees and campaign lengths in days that `start_promotion` accepts. */
export type PromotionTiers = { budgets: number[]; days: number[] };

/** What migration 114 seeds, used until the settings load and whenever they look wrong. */
export const DEFAULT_PROMOTION_TIERS: PromotionTiers = { budgets: [50, 80, 150, 300], days: [1, 3, 7] };

export const positiveInts = (v: unknown, divisor = 1): number[] | null => {
  if (!Array.isArray(v) || v.length === 0 || v.length > 12) return null;
  const out = v.map((n) => (typeof n === 'number' && Number.isInteger(n) && n > 0 && n % divisor === 0 ? n / divisor : NaN));
  return out.some(Number.isNaN) ? null : [...new Set(out)].sort((a, b) => a - b);
};

/**
 * The tiers the server will accept, from the `settings` rows staff edit in the admin (migration 114), read through the api.
 * The server still refuses anything outside them, so this only decides what the screen offers.
 */
export async function promotionTiers(): Promise<PromotionTiers> {
  try {
    const raw = await reusePublic('promotionTiers', '{}', () => callApi<{ budgetsMinor: unknown; days: unknown }>('promotionTiers'));
    return {
      budgets: positiveInts(raw?.budgetsMinor, 100) ?? DEFAULT_PROMOTION_TIERS.budgets,
      days: positiveInts(raw?.days) ?? DEFAULT_PROMOTION_TIERS.days,
    };
  } catch {
    return DEFAULT_PROMOTION_TIERS;
  }
}

/** Three budgets to show: the lowest three for people earning, the highest three for people hiring. */
export const budgetsForMode = (budgets: number[], worker: boolean): number[] =>
  budgets.length <= 3 ? budgets : worker ? budgets.slice(0, 3) : budgets.slice(-3);

