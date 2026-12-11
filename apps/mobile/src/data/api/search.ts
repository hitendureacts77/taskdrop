import { ApiError } from '../../lib/errors';
import type { Enums } from '@taskdrop/db-types';
import { type Task, type Profile, myId, act, hint } from './core';
import type { TaskKind } from './taskLists';
import type { PromotedLive } from './promotions';

export type TaskSearch = {
  q?: string;
  pillar?: Enums<'pillar'> | null;
  minMinor?: number | null;
  maxMinor?: number | null;
  limit?: number;
  kind?: TaskKind;
  near?: { lat: number; lng: number; radiusKm: number } | null;
  /** Smart search: chip ids the person removed ("Searching for" pills). */
  drop?: string[];
  /** Smart search: keep the spelling as typed (no correction). */
  exact?: boolean;
};

export const searchTasks = (input: TaskSearch = {}) => act<Task[]>('searchTasks', { ...input });

/** A search result row: the post plus why it matched ("Same need: plumber, leak"), when the server says. */
export type TaskWithPoster = Task & { poster: Profile | null; match_why?: string | null };

export type SearchChip = { id: string; label: string };
export type SearchSuggestion = { id: string; label: string; count: number | null };
export type SearchSuggestResult = { corrected: string | null; chips: SearchChip[]; suggestions: SearchSuggestion[] };
export type SearchSuggestInput = {
  q: string;
  kind: 'request' | 'service';
  near?: { lat: number; lng: number; radiusKm: number } | null;
  drop?: string[];
  exact?: boolean;
  /** false skips the counts (fast; use while typing). */
  counts?: boolean;
};

/** What the search understood (chips), a spelling fix, and what the person may mean. */
export const searchSuggest = (input: SearchSuggestInput) =>
  hint<SearchSuggestResult>('searchSuggest', { ...input }, { corrected: null, chips: [], suggestions: [] });

export type SearchFallbacks = {
  wider: { km: number; count: number } | null;
  remote: number;
  related: { labels: string[]; q: string; count: number } | null;
};
export type SearchFallbacksInput = {
  q: string;
  kind: 'request' | 'service';
  near?: { lat: number; lng: number; radiusKm: number } | null;
  drop?: string[];
};

/** For an empty result: a wider area, remote jobs, close matches. */
export const searchFallbacks = (input: SearchFallbacksInput) =>
  hint<SearchFallbacks>('searchFallbacks', { ...input }, { wider: null, remote: 0, related: null });

export async function attachPosters(tasks: Task[]): Promise<TaskWithPoster[]> {
  if (tasks.length === 0) return [];
  return act<TaskWithPoster[]>('attachPosters', { taskIds: tasks.map((t) => t.id) });
}

/**
 * searchTasks with each task's poster attached, in one request instead of two back to back (Explore once
 * waited 13 s on the pair). A server that does not know the operation yet gets the two old calls.
 */
export async function searchTasksWithPosters(input: TaskSearch = {}): Promise<TaskWithPoster[]> {
  try {
    return await act<TaskWithPoster[]>('searchTasksWithPosters', { ...input });
  } catch (e) {
    if (!(e instanceof ApiError) || e.code !== 'UNKNOWN_OP') throw e;
    return attachPosters(await searchTasks(input));
  }
}

/** Home's feed ready to draw, in one request (speed review J2, C8): see `homeFeed` in supabase/functions/api/home.ts. */
export type HomeFeed = {
  /** The caller's home place the feed was read around, or null when none is set. */
  at: { lat: number; lng: number } | null;
  rows: TaskWithPoster[];
  /** Card-size signed links of the rows' pictures, by path. */
  media: Record<string, string>;
  /** The auction for these rows (surface 'home'), or null when not asked or refused. */
  promoted: PromotedLive[] | null;
};

/**
 * Home's feed in one request: the home place, the rows (near then remote with `around`), their posters, their
 * picture links and, with `promo`, the promoted places. Null when the server does not know the op yet: the caller
 * then reads Home the old way.
 */
export async function homeFeed(input: { kind: TaskKind; around?: boolean; promo?: boolean; limit?: number }): Promise<HomeFeed | null> {
  try {
    const got = await act<HomeFeed | null>('homeFeed', { ...input });
    return got && Array.isArray(got.rows) ? got : null;
  } catch (e) {
    if (!(e instanceof ApiError) || e.code !== 'UNKNOWN_OP') throw e;
    return null;
  }
}

/** The Earn Home lists the server can answer with their posters attached (POSTER_LISTS in supabase/functions/api/home.ts). */
export type PosterList = 'remoteTasks' | 'tasksNear' | 'recommendedTasks' | 'urgentTasks';

/**
 * `read()` then attachPosters, in one request when signed in (speed review J2): the server runs the list `op` with
 * `args` (the same arguments `read` sends) and attaches the posters. Rows keep the list's order and its own fields
 * (tasksNear's km). A guest, or an older server, gets the two old reads.
 */
export async function listWithPosters<T extends Task>(op: PosterList, args: Record<string, unknown>, read: () => Promise<T[]>): Promise<(T & TaskWithPoster)[]> {
  if (await myId()) {
    try {
      return await act<(T & TaskWithPoster)[]>('listWithPosters', { op, args });
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'UNKNOWN_OP') throw e;
    }
  }
  const rows = await read();
  const attached = new Map((await attachPosters(rows)).map((x) => [x.id, x]));
  return rows.flatMap((x) => {
    const full = attached.get(x.id);
    return full ? [{ ...x, ...full }] : [];
  });
}

