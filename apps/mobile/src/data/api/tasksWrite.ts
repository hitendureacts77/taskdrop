import { ApiError } from '../../lib/errors';
import { count } from '../../lib/monitoring';
import { noteOfferSent } from '../../lib/appPrompt';
import type { AutoHire } from '../../lib/offerWords';
import { getAppConfig } from '../../lib/appConfig';
import { outsideAreaMessage } from '../../lib/launchAreas';
import type { Enums } from '@taskdrop/db-types';
import type { IdeaKind } from '../../lib/onlyOnTaskDrop';
import { type Task, type Bid, type Profile, act, quietly } from './core';
import type { TaskKind } from './taskLists';
import { primeProfile } from './profiles';

export type NewTask = {
  posterId: string;
  pillar: Enums<'pillar'>;
  title: string;
  description?: string;
  benchmarkMinor: number;
  /** The share added with the top-up bar; benchmarkMinor already includes it. */
  topUpPct?: number;
  /**
   * Priced per hour, day or month (owner, 2 Dec 2026): benchmarkMinor stays the total and must equal
   * priceRateMinor x priceQty (the server checks). Left out for a whole-task price.
   */
  priceUnit?: 'task' | 'hour' | 'day' | 'month';
  priceQty?: number;
  priceRateMinor?: number;
  timeLimitMinutes: number;
  flag?: Enums<'task_flag'>;
  media?: { kind: 'image' | 'video'; path: string; seconds?: number } | null;
  /** The whole line, with the door when one was typed: kept for the poster and the person hired. */
  locLabel?: string | null;
  /** What the map calls the pin (lib/place.ts areaOfPlace): the only part of the place everyone sees. */
  locArea?: string | null;
  locLat?: number | null;
  locLng?: number | null;
  category?: string | null;
  skills?: string[];
  difficulty?: 'easy' | 'medium' | 'hard' | null;
  assignmentMode?: 'bids' | 'auto';
  dueAt?: string | null;
  milestones?: { title: string; pct: number }[];
  kind?: TaskKind;
} & PosterOptionsInput;

/**
 * The options a poster switched on in the Options step (migration 134). The
 * server sets the Flash Drop and Regulars windows itself and refuses any
 * combination it does not accept.
 */
export type PosterOptionsInput = {
  /** Flash Drop: Auto-hire within 30 minutes, helpers nearby told at once. */
  flash?: boolean;
  /** A quick paid question about a place, answered with a live photo. */
  liveAnswer?: boolean;
  /** Crew: how many helpers (2 to 10); benchmarkMinor is the whole budget, split evenly. */
  crewSize?: number;
  repeatEvery?: 'week' | 'month' | null;
  /** Someone hired before who also gets a notification with the link; the task is open to everyone. */
  preferWorkerId?: string | null;
  wantPhotos?: boolean;
  /** Let the helper show the photos on their profile. */
  photosPublic?: boolean;
  /** City Hunt (migration 158): how long it runs, and what a find must show. The reward is the price. */
  huntWindow?: '2h' | 'today' | '3d';
  huntNeeds?: ('photo' | 'place' | 'pin' | 'price')[];
  /** The Only on TaskDrop kind the post started from (migration 321); the server works out the badge from it. */
  idea?: IdeaKind;
};

export async function createTask(input: NewTask): Promise<Task> {
  const { posterId: _poster, ...rest } = input;
  // Launch areas (admin, migration 260): a job with a place outside every area is not sent. The api refuses it too.
  const outside = outsideAreaMessage(getAppConfig().launchAreas, input.locLat, input.locLng);
  if (outside) throw new ApiError(outside, 'FEATURE_OFF', outside, 'launch_areas');
  const task = await act<Task>('createTask', { ...rest });
  count('task.posted');
  return task;
}

export async function placeBid(input: {
  taskId: string;
  workerId: string;
  priceMinor: number;
  timeLimitMinutes: number;
  message?: string;
  /** The worker's own finish date (plan 1.19 J); asked for when the task's date has passed. */
  proposedDueAt?: string | null;
  /** An auto-hire task, offered at or under its price: the server may hire at once. */
  mayHire?: boolean;
}): Promise<Bid & { autoHire?: AutoHire }> {
  const { workerId, mayHire, ...rest } = input;
  const bid = await act<Bid>('placeBid', { ...rest });
  const autoHire = mayHire ? await readAutoHire(input.taskId) : undefined;
  noteOfferSent(workerId, autoHire === 'missed');
  return { ...bid, autoHire };
}

/** The hire happens after the insert has answered (an after-insert trigger), so the offer is read back. */
export async function readAutoHire(taskId: string): Promise<AutoHire> {
  try {
    const mine = await act<Bid | null>('getMyBid', { taskId });
    return mine ? (mine.is_locked ? 'hired' : 'missed') : 'unknown';
  } catch {
    return 'unknown';
  }
}

export const getMyBid = (taskId: string, _userId: string) => act<Bid | null>('getMyBid', { taskId });

export const updateBid = (
  bidId: string,
  edits: { priceMinor: number; timeLimitMinutes: number; message: string | null; proposedDueAt?: string | null },
) => act<Bid>('updateBid', { bidId, ...edits });

export type QuoteVerdict =
  | { allowed: true }
  | { allowed: false; code: 'own' | 'closed' | 'duplicate' | 'declined'; reason: string };

/** Whether this person may quote on this task, asked before the button is offered. */
export const canQuoteOn = (taskId: string, _userId: string) =>
  quietly<QuoteVerdict>('canQuoteOn', { taskId }, { allowed: true });

/** Which of these tasks this person has already sent an offer on (one offer per task, up to 100 ids). */
export const myBidTaskIds = (taskIds: string[]) => quietly<string[]>('myBidTaskIds', { taskIds: taskIds.slice(0, 100) }, []);

/** The server refused a second offer on the same task. */
export const isDuplicateOffer = (e: unknown) => e instanceof ApiError && e.code === 'DUPLICATE';

export type ProfileEdits = {
  displayName?: string;
  skills?: string[];
  locLabel?: string | null;
  locLat?: number | null;
  locLng?: number | null;
  /** Storage path of the profile photo, never a URL. */
  avatarUrl?: string | null;
  onboarded?: boolean;
};

export async function updateProfile(_userId: string, edits: ProfileEdits): Promise<Profile> {
  const row = await act<Profile>('updateProfile', { ...edits });
  primeProfile(row);
  return row;
}

// ------------------------------------------------------------- lifecycle --

