import { formatINR } from '../../components/ui';
import { isHunt } from '../../lib/hunt';
import { type Theme } from '../../theme';
import { categoryLabel } from '../../components/WorkCard';
import { roughPlace } from '../../lib/place';
import type { Profile } from '../../data/api';
import { ASK_FOR_PRICE } from '../../lib/serviceWords';
import { isOnlyOnTaskDrop } from '../../lib/onlyOnTaskDrop';

/**
 * Home feed — pixel parity with docs/design/_design_markup.html lines 35-139
 * (header, search hint, filter chips, feed title, skeleton loaders, feed
 * cards with sponsored/identity/tag/media-thumb/price/buttons, urgent strip).
 * Data/handlers mirror docs/design/_design_source.jsx renderVals() lines
 * 108-135 (feed) and 335-342 (urgent). Mode-aware: workers see posters'
 * requests, posters see taskers' services, from the live OPEN-tasks query.
 */

export type FeedRow = {
  id: string;
  sponsored: boolean;
  /** Winning position in the live ad auction; 1 is best, 0 when organic. */
  adRank: number;
  who: string;
  rating: string;
  whoMeta: string;
  tag: 'SERVICES' | 'PRODUCTS' | 'LOCAL HELP';
  /** The task's category as the list card shows it (Tutoring & Education): the page's eyebrow (B179). */
  category?: string;
  title: string;
  meta: string;
  amountMinor: number;
  hasMedia: boolean;
  glyph: '▶' | '▤' | '';
  /** Storage path for the attached file, and what kind it is. */
  mediaPath: string | null;
  mediaKind: 'image' | 'video' | null;
  mediaSeconds: number | null;
  dur: string | null;
  body: string;
  by: string | null;
  /** The poster's options (Flash Drop, crew, photos...), as short labels; absent on older rows. */
  options?: string[];
  /** A City Hunt: finders send finds, not offers. */
  hunt?: boolean;
  /** Only on TaskDrop (Unique, option 2): the server marked it from the kind it was posted from. */
  only?: boolean;
  /** An auto-hire task, and one with a place (the safety card): what a one-tap Accept needs to know. */
  auto?: boolean;
  inPerson?: boolean;
  /** Smart search: why this result matched ("Same need: plumber, leak"); only on search results. */
  why?: string | null;
  /**
   * What the task is and who stands behind it, from the list that opened it, so the task page draws a worker's
   * service right on its first frame (the poster's name, the rate, delivery, place) and never shows another
   * listing's facts. The page still reads the task for the rest.
   */
  kind?: 'request' | 'service';
  posterId?: string;
  poster?: Profile | null;
  /** A service's delivery time, in minutes. */
  minutes?: number;
  /** Where the task is (rounded for strangers by the database); null both when it is remote. */
  lat?: number | null;
  lng?: number | null;
};

// Must match the pillar names in CreateScreen.tsx exactly — this list and
// SearchScreen's copy are the display side of the same 'services' /
// 'procurement' / 'local_intel' pillar enum CreateScreen names "Services",
// "Products", "Local Intel". Keep the three in sync.
export const FILTER_LABELS = ['Services', 'Products', 'Local Intel'];

/** A card's price; a helper's service may have none (owner, 1 Dec 2026), and then never reads ₹0. */
export const priceWords = (minor: number) => (minor > 0 ? formatINR(minor) : ASK_FOR_PRICE);

// Live Supabase rows (id,title,pillar,benchmark_minor,flag,loc_label) don't carry
// identity/media/body — map them into the same card shape with what we have.
export type LiveTask = {
  id: string;
  title: string;
  pillar: string;
  benchmark_minor: number;
  flag: string;
  loc_label: string | null;
  media_kind: string | null;
  media_path: string | null;
  media_seconds: number | null;
  hunt_until?: string | null;
  only_on_taskdrop?: boolean | null;
  assignment_mode?: string | null;
  loc_lat?: number | null;
  match_why?: string | null;
  poster: {
    display_name: string;
    poster_rating_avg: number | string;
    poster_rating_count: number;
    loc_label: string | null;
  } | null;
};

const PILLAR_TAG: Record<string, FeedRow['tag']> = {
  services: 'SERVICES',
  procurement: 'PRODUCTS',
  local_intel: 'LOCAL HELP',
};

export function liveToFeedRow(task: LiveTask, worker: boolean): FeedRow {
  return {
    id: task.id,
    sponsored: false,
    adRank: 0,
    who: task.poster?.display_name ?? (worker ? 'Customer' : 'Worker'),
    // A new account genuinely has no rating; a dash says so without faking 0.0.
    rating:
      task.poster && task.poster.poster_rating_count > 0
        ? Number(task.poster.poster_rating_avg).toFixed(1)
        : 'new',
    // The person, not the job. The job's location is on the line below, and
    // printing the same long address twice on one card helps nobody.
    whoMeta: roughPlace(task.poster?.loc_label) ?? 'new here',
    tag: PILLAR_TAG[task.pillar] ?? 'SERVICES',
    category: categoryLabel(task),
    title: task.title,
    meta:
      task.flag === 'emergency'
        ? 'Emergency'
        : task.flag === 'urgent'
          ? 'Urgent'
          : (roughPlace(task.loc_label) ?? 'Area not shared'),
    amountMinor: task.benchmark_minor,
    why: task.match_why ?? null,
    // Media comes from the row now. hasMedia used to be hard-coded false, so an
    // attached photo was uploaded and then shown to nobody.
    hasMedia: Boolean(task.media_path),
    glyph: task.media_kind === 'video' ? '▶' : task.media_path ? '▤' : '',
    mediaPath: task.media_path ?? null,
    mediaKind:
      task.media_kind === 'video' || task.media_kind === 'image' ? task.media_kind : null,
    mediaSeconds: task.media_seconds ?? null,
    dur: task.media_seconds ? `${task.media_seconds}s` : null,
    body: '',
    by: null,
    hunt: isHunt(task),
    only: isOnlyOnTaskDrop(task),
    auto: task.assignment_mode === 'auto',
    inPerson: task.loc_lat != null,
  };
}

export function tagInk(t: Theme, tag: FeedRow['tag']): string {
  if (tag === 'SERVICES') return t.colors.accentDeep;
  if (tag === 'PRODUCTS') return t.colors.purple;
  return t.colors.blue;
}
