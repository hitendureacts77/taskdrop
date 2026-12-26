import { apiError } from '../lib/errors';
import { callApi } from '../lib/gateway';
import { clientHeaders } from '../lib/appInfo';
import { currentUserId, supabase } from '../lib/supabase';
import { subscribeLive } from '../lib/live';
import { UNREAD_WINDOW, unreadSummary } from '../lib/unread';
import { forgetEverything, reusePublic, reuseWhileFresh } from '../lib/freshness';
import type { Tables } from '@taskdrop/db-types';
import { guestGate, primeProfile, listMyTasks, listMyAssignments, type Task, type Profile } from './api';
import { TICKET_CATEGORIES, type SupportMessage, type SupportTicket, type TicketCategory } from '../lib/supportTicket';
import { isGuestOp } from '../lib/guest';
import type { Idea, IdeaComment, IdeaKind, IdeaStatus } from '../lib/ideas';
import type { FeedbackFile } from '../lib/media';
import { passwordProblem } from '../lib/passwordRules';
import type { ChatState } from '../lib/chatWindow';

/**
 * The second-wave features: notifications, saved tasks, help & support,
 * feedback, referrals, explore, public profiles, presence and sign-in extras.
 * Each call is one named request to the server (supabase/functions/api).
 */

const myId = currentUserId;

async function act<T>(op: string, args: Record<string, unknown> = {}, signedOutMessage = 'Sign in first'): Promise<T> {
  // A guest may make the public reads; a write opens the "Make your account" pop-up (data/api.ts).
  await guestGate(op, signedOutMessage);
  return callApi<T>(op, args);
}

/**
 * A same-for-everyone read (lib/freshness.ts PUBLIC_REUSE_MS, the server's PUBLIC_MEMO_OPS). Reused for a
 * short time only while the admin switch "public cache: app" is on; off, this is exactly act(). A failure
 * still throws, and is never kept.
 */
async function actPublic<T>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  await guestGate(op, 'Sign in first');
  return reusePublic<T>(op, JSON.stringify(args), () => callApi<T>(op, args));
}

async function ask<T>(op: string, args: Record<string, unknown>, signedOut: T): Promise<T> {
  if (!(await myId()) && !isGuestOp(op)) return signedOut;
  return callApi<T>(op, args);
}

async function quietly<T>(op: string, args: Record<string, unknown>, fallback: T): Promise<T> {
  try {
    return await ask<T>(op, args, fallback);
  } catch {
    return fallback;
  }
}

// ------------------------------------------------------------ notifications --

export type Notification = Tables<'notifications'>;

export const listNotifications = (limit = 50) => ask<Notification[]>('listNotifications', { limit }, []);

/** What reaches my phone (migration 322). Money and safety are always on and are not in here. */
export type NotificationSettings = {
  offers: boolean;
  messages: boolean;
  updates: boolean;
  tips: boolean;
  alerts: {
    /** Task alerts (Earn): on or off, after the default (on once you have finished a task). */
    on: boolean;
    per_day: 1 | 3 | 5;
    /** While paused, when the pause ends. */
    paused_until: string | null;
    finished_task: boolean;
    /** False while the team has task alerts switched off for everyone. */
    available: boolean;
  };
};

export type NotificationSettingsChange = Partial<{
  offers: boolean;
  messages: boolean;
  updates: boolean;
  tips: boolean;
  alertsOn: boolean;
  alertsPerDay: 1 | 3 | 5;
  /** 0 ends a pause. */
  pauseDays: 0 | 1 | 7;
}>;

export const getNotificationSettings = () => act<NotificationSettings>('getNotificationSettings');

export const setNotificationSettings = (change: NotificationSettingsChange) =>
  act<NotificationSettings>('setNotificationSettings', change);

export const countUnreadNotifications = () => quietly<number>('countUnreadNotifications', {}, 0);

/** Which side a notification belongs to: 'both' when it has no task. */
export type NotificationSide = 'poster' | 'worker' | 'both';

export async function notificationSides(rows: Notification[]): Promise<Map<string, NotificationSide>> {
  if (rows.length === 0) return new Map();
  const sides = await ask<Record<string, NotificationSide>>(
    'notificationSides',
    { rows: rows.map((r) => ({ id: r.id, task_id: r.task_id })) },
    {},
  );
  return new Map(Object.entries(sides));
}

/**
 * The bell's count for one side. Every open header recounts on every screen change, so a count from
 * moments ago, with no alert, write or sign-in since, is reused (lib/freshness.ts). A failure is never kept.
 */
export const countUnreadFor = (side: 'poster' | 'worker') =>
  reuseWhileFresh('countUnreadFor', side, () => ask<number>('countUnreadFor', { side }, 0)).catch(() => 0);

/**
 * The bell's number (no chat messages) and the Messages dot for one side, from the same newest UNREAD_WINDOW alerts the
 * Notifications screen lists, with the same side rule (W3-12), so the badge always equals the list.
 * Reused for a few seconds like the old count (lib/freshness.ts).
 */
export const unreadSummaryFor = (side: 'poster' | 'worker') =>
  reuseWhileFresh('listNotifications', `summary:${side}`, async () => {
    const list = await listNotifications(UNREAD_WINDOW);
    const sides = await notificationSides(list.filter((n) => !n.read_at));
    return unreadSummary(list, sides, side);
  }).catch(() => ({ total: 0, messages: 0 }));

/** Screens that show a bell number or the Messages dot listen here, to recount after something was marked read. */
const unreadListeners = new Set<() => void>();
export function onUnreadChanged(fn: () => void): () => void {
  unreadListeners.add(fn);
  return () => unreadListeners.delete(fn);
}

/** No ids = every unread alert (the server's rule), so a caller with nothing to mark must not call this. */
export async function markNotificationsRead(ids?: string[]): Promise<void> {
  await ask('markNotificationsRead', { ids: ids ?? [] }, null);
  for (const fn of [...unreadListeners]) fn();
}

/**
 * Opening a conversation reads it: the "New message" alerts about this task are marked read, so the Messages dot
 * and the bell number go down. Nothing to mark means no call (an empty list would mean "everything").
 */
export async function markChatRead(taskId: string): Promise<void> {
  const list = await listNotifications(UNREAD_WINDOW);
  const ids = list.filter((n) => n.kind === 'message' && n.task_id === taskId && !n.read_at).map((n) => n.id);
  if (ids.length > 0) await markNotificationsRead(ids);
}

/**
 * The bell no longer lists chat messages (1.38 E), so an alert for a chat the Inbox does not show could never be
 * opened and its dot would stay for ever: those are marked read when the Inbox has loaded its list.
 */
export async function markStrayChatAlertsRead(shownTaskIds: readonly string[]): Promise<void> {
  const shown = new Set(shownTaskIds);
  const list = await listNotifications(UNREAD_WINDOW);
  const ids = list.filter((n) => n.kind === 'message' && !n.read_at && !(n.task_id && shown.has(n.task_id))).map((n) => n.id);
  if (ids.length > 0) await markNotificationsRead(ids);
}

/**
 * "A notification was written for this user", live, without reading it: for listeners that only recount or
 * refetch (SyncProvider, the header's bell). Saves the getNotification round trip per ping (speed review C6).
 */
export function subscribeToPings(_userId: string, onPing: () => void): () => void {
  return subscribeLive((ping) => {
    // Also after the channel came back from a drop: a ping may have been missed (review C18).
    if ((ping.kind === 'notification' && ping.id) || (ping.kind === 'resync' && ping.again)) onPing();
  });
}

/** A new chat message in any of this person's tasks (the Inbox re-reads its list, review B13). */
export function subscribeToChatPings(onPing: () => void): () => void {
  return subscribeLive((ping) => {
    if (ping.kind === 'message') onPing();
  });
}

/**
 * New notifications for this user, live. Returns an unsubscribe function. On
 * each ping the row is fetched from the server.
 */
// One ping, one read: every listener (the phone push, the win pop-up) shares the same getNotification.
const reading = new Map<string, Promise<Notification | null>>();
function readNotification(id: string): Promise<Notification | null> {
  let p = reading.get(id);
  if (!p) {
    p = ask<Notification | null>('getNotification', { id }, null).finally(() => reading.delete(id));
    reading.set(id, p);
  }
  return p;
}

export function subscribeToNotifications(_userId: string, onInsert: (n: Notification) => void, onMissed?: () => void): () => void {
  return subscribeLive((ping) => {
    if (ping.kind === 'resync' && ping.again) return onMissed?.();
    if (ping.kind !== 'notification' || !ping.id) return;
    void readNotification(ping.id)
      .then((n) => {
        if (n) onInsert(n);
      })
      .catch(() => {});
  });
}

// ------------------------------------------------------------- saved tasks --

export async function listSavedTaskIds(): Promise<Set<string>> {
  return new Set(await ask<string[]>('listSavedTaskIds', {}, []));
}

export const listSavedTasks = (page?: { limit?: number; offset?: number }) => ask<Task[]>('listSavedTasks', { ...page }, []);

export async function setSaved(taskId: string, saved: boolean): Promise<void> {
  await act('setSaved', { taskId, saved }, 'Sign in to save tasks');
}

// ---------------------------------------------------------- help & support --

export type Ticket = SupportTicket;
export type TicketMessage = SupportMessage;
export { TICKET_CATEGORIES, type TicketCategory };

export const listTickets = () => ask<SupportTicket[]>('listTickets', {}, []);

export const getTicket = (id: string) =>
  act<{ ticket: SupportTicket; messages: SupportMessage[] } | null>('getTicket', { ticketId: id });

/** Optional extras (Piece S): the task the message is about, and up to 3 photo references. An old server ignores them. */
export type TicketExtras = { taskId?: string | null; attachments?: string[] };

export const openTicket = (category: TicketCategory, body: string, page?: string, extras: TicketExtras = {}) =>
  act<SupportTicket>('openTicket', {
    category,
    body,
    page: page ?? null,
    ...(extras.taskId ? { taskId: extras.taskId } : {}),
    ...(extras.attachments?.length ? { attachments: extras.attachments } : {}),
  });

export const replyTicket = (ticketId: string, body: string, attachments: string[] = []) =>
  act<SupportMessage>('replyTicket', { ticketId, body, ...(attachments.length ? { attachments } : {}) });

export const resolveTicket = (ticketId: string) => act<SupportTicket>('resolveTicket', { ticketId });

export const reopenTicket = (ticketId: string) => act<SupportTicket>('reopenTicket', { ticketId });

export const rateTicket = (ticketId: string, rating: number, note?: string) =>
  act<SupportTicket>('rateTicket', { ticketId, rating, ...(note?.trim() ? { note: note.trim().slice(0, 500) } : {}) });

export type SupportTask = { id: string; title: string; role: 'posted' | 'working'; at: string };

/** The person's recent tasks to link a message to: ones they posted, and ones they are working on. Newest first. */
export async function listSupportTasks(userId: string, limit = 8): Promise<SupportTask[]> {
  const [posted, working] = await Promise.all([
    listMyTasks(userId).catch(() => [] as Task[]),
    listMyAssignments(userId).catch(() => []),
  ]);
  const rows: SupportTask[] = [
    ...posted.map((t) => ({ id: t.id, title: t.title, role: 'posted' as const, at: t.updated_at })),
    ...working.flatMap((x) => (x.tasks ? [{ id: x.tasks.id, title: x.tasks.title, role: 'working' as const, at: x.tasks.updated_at }] : [])),
  ];
  const seen = new Set<string>();
  return rows
    .sort((p, q) => Date.parse(q.at) - Date.parse(p.at))
    .filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)))
    .slice(0, limit);
}

// ---------------------------------------------------------------- feedback --

export type FeedbackKind = 'broken' | 'idea' | 'confusing' | 'praise';

export async function sendFeedback(kind: FeedbackKind, body: string, page?: string, attachments: FeedbackFile[] = []): Promise<void> {
  const text = body.trim();
  if (text.length < 3) throw new Error('Write a little more first');
  await act(
    'sendFeedback',
    { kind, body: text, page: page ?? null, ...(attachments.length ? { attachments } : {}) },
    'Sign in to send feedback',
  );
}

// ------------------------------------------------------ feedback board (136) --

export type IdeaQuery = {
  sort?: 'top' | 'new';
  status?: IdeaStatus | null;
  category?: IdeaKind | null;
  search?: string;
  limit?: number;
  offset?: number;
};

/** The public board: ideas people posted, most voted first unless asked for the newest. */
export const listIdeas = (q: IdeaQuery = {}) =>
  ask<Idea[]>(
    'listFeedbackBoard',
    {
      sort: q.sort ?? 'top',
      status: q.status ?? null,
      category: q.category ?? null,
      search: q.search?.trim() || null,
      limit: q.limit ?? 30,
      offset: q.offset ?? 0,
    },
    [],
  );

/** One idea and its comments; null once it has been hidden or removed. */
export const getIdea = (id: string) =>
  act<{ post: Idea; comments: IdeaComment[] } | null>('getFeedbackPost', { postId: id });

export async function postIdea(title: string, body: string, category: IdeaKind, attachments: FeedbackFile[] = []): Promise<Idea> {
  const t = title.trim();
  if (t.length < 3) throw new Error('Give your idea a short title first');
  return act<Idea>(
    'postFeedbackIdea',
    { title: t, body: body.trim(), category, ...(attachments.length ? { attachments } : {}) },
    'Sign in to suggest an idea',
  );
}

export const voteIdea = (id: string, on: boolean) =>
  act<{ votes: number; iVoted: boolean }>('voteFeedbackIdea', { postId: id, on }, 'Sign in to vote');

export const commentOnIdea = (id: string, body: string) =>
  act<IdeaComment>('commentFeedbackIdea', { postId: id, body: body.trim() }, 'Sign in to comment');

// ----------------------------------------------------- questions on a task --

/** A worker's question on a task and the poster's public answer (migration 140). */
export type TaskQuestion = {
  id: string;
  body: string;
  answer: string | null;
  answeredAt: string | null;
  /** First name only. */
  asker: string;
  mine: boolean;
  createdAt: string;
};

/** Empty when there are none or the task is closed to the caller; null when they could not be read (or are not switched on yet). */
export const listTaskQuestions = (taskId: string) => quietly<TaskQuestion[] | null>('listTaskQuestions', { taskId }, null);

export const askTaskQuestion = (taskId: string, body: string) =>
  act<TaskQuestion>('askTaskQuestion', { taskId, body: body.trim() }, 'Sign in to ask a question');

export const answerTaskQuestion = (questionId: string, answer: string) =>
  act<{ id: string; answer: string; answeredAt: string }>('answerTaskQuestion', { questionId, answer: answer.trim() });

/** Tasks finished near a point today and helpers active there now; null when it could not be counted. */
export type NearbyPulse = { doneToday: number; activeNow: number };
export const nearbyPulse = (near: { lat: number; lng: number }, radiusKm = 5) =>
  quietly<NearbyPulse | null>('nearbyPulse', { lat: near.lat, lng: near.lng, radiusKm }, null);

// --------------------------------------------------------------- referrals --

export const applyReferralCode = (code: string) => act<boolean>('applyReferralCode', { code });

export const countMyReferrals = () => quietly<number>('countMyReferrals', {}, 0);

// ------------------------------------------------------- explore / trending --

export type Highlights = {
  activeNow: number;
  activeToday: number;
  openTasks: number;
  completedToday: number;
  liveWorkers: number;
};

export const platformHighlights = () => actPublic<Highlights>('platformHighlights');

/**
 * The sign-in page's real numbers (review I2): for a launch area (named), 25 km around a rough point, or all of India
 * (no point). Each number is null below 3; `at` is when the server counted. Null when they could not be read.
 */
export type LiveCounts = { area: string | null; openTasks: number | null; activeNow: number | null; topPayTodayMinor: number | null; at: string };
export const liveCounts = (near: { lat: number; lng: number } | null) =>
  quietly<LiveCounts | null>('liveCounts', near ? { lat: Math.round(near.lat * 10) / 10, lng: Math.round(near.lng * 10) / 10 } : {}, null);

export type TrendingCategory = {
  category: string;
  open_count: number;
  recent_count: number;
  avg_budget_minor: number;
};

export const trendingCategories = (limit = 8) => actPublic<TrendingCategory[]>('trendingCategories', { limit });

export type EarnerKind = 'top_rated' | 'most_active' | 'new_talent';
export type Earner = {
  id: string;
  display_name: string;
  username: string | null;
  avatar_url: string | null;
  rating: number | null;
  rating_count: number;
  jobs_done: number;
  skill: string | null;
};

export const topEarners = (kind: EarnerKind, limit = 10) => actPublic<Earner[]>('topEarners', { kind, limit });

/** A person's public numbers. No "verified" mark since migration 438: people choose by rating and finished tasks. */
export type PublicStats = {
  jobsDone: number;
  tasksPosted: number;
  tasksCompletedAsPoster: number;
  /** Times they left a task after starting it (migration 340). */
  leftAfterStart?: number;
};
export const publicProfileStats = (userId: string) => act<PublicStats>('publicProfileStats', { userId });

/** A worker's area for the Earn Home lists: in-person tasks only within `radiusKm` of it, remote ones from anywhere (B156). */
export type Reach = { lat: number; lng: number; radiusKm: number };

/** Open tasks that match this worker's skills, best match first; with `near`, only those in reach of it. */
export const recommendedTasks = (skills: string[], limit = 10, near?: Reach | null) =>
  act<Task[]>('recommendedTasks', near ? { skills, limit, near } : { skills, limit });

/** A skill learned from finished jobs (migration 293): kept by the server, never typed by the worker. */
export type LearnedSkill = {
  category_key: string;
  category: string;
  /** The skill tag the category teaches ("Repairs"), or null when none fits. */
  skill: string | null;
  jobs_done: number;
  last_done_at: string;
  hidden: boolean;
};

/** Why a post is in "Work for you": a learned skill ("You did 3 Repairs jobs") or a picked one. */
export type WorkMatch = { kind: 'learned' | 'chosen'; label: string; jobs: number; why: string };
export type WorkForYouTask = Task & { match: WorkMatch | null; match_why: string | null };

/** Open requests ranked by the worker's picked and learned skills, not yet offered on; with `near`, only in reach. */
export const workForYou = (limit = 40, near?: Reach | null) =>
  act<WorkForYouTask[]>('workForYou', near ? { limit, near } : { limit });

/** The caller's learned skills, most jobs first, hidden ones included. */
export const myLearnedSkills = () => act<LearnedSkill[]>('myLearnedSkills', {});

/** Hide a learned skill that is wrong, or show it again. */
export const hideLearnedSkill = (categoryKey: string, hidden: boolean) =>
  act<boolean>('hideLearnedSkill', { categoryKey, hidden });

/** How a learned skill reads in a list: "Repairs ×3". */
export const learnedSkillLabel = (l: Pick<LearnedSkill, 'skill' | 'category' | 'jobs_done'>) =>
  `${l.skill?.trim() || l.category.trim()} ×${l.jobs_done}`;

// ----------------------------------------------------------------- inbox ----

export type Thread = {
  taskId: string;
  title: string;
  lastBody: string;
  lastAt: string;
  lastFromMe: boolean;
  status: string;
  /** Whether the chat may still be written to; null if the check failed. */
  chat?: ChatState | null;
};

export const listThreads = () => ask<Thread[]>('listThreads', {}, []);

// ---------------------------------------------------------------- disputes --

export const listMyDisputes = () => ask<Task[]>('listMyDisputes', {}, []);

/** `at`: when it was reported (servers from 4 Dec 2026 on; older ones leave it out). */
export type DisputeReason = { reason: string; mine: boolean; at?: string | null };

export async function listDisputeReasons(taskIds: string[]): Promise<Map<string, DisputeReason>> {
  if (taskIds.length === 0) return new Map();
  return new Map(Object.entries(await quietly<Record<string, DisputeReason>>('listDisputeReasons', { taskIds }, {})));
}

// ------------------------------------------------------ profile & presence --

/** Is this @handle free? */
/** null: could not check (no connection). Not the same as taken; saving it will still catch a clash. */
export async function usernameAvailable(username: string): Promise<boolean | null> {
  const handle = username.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(handle)) return false;
  return quietly<boolean | null>('usernameAvailable', { username: handle }, null);
}

export type EarnGoal = 'business' | 'gig' | 'other';

export type ProfileExtras = {
  username?: string | null;
  bio?: string | null;
  workerBio?: string | null;
  languages?: string[];
  intent?: 'post' | 'earn' | 'both' | null;
  /** Why they earn (migration 179): sales for an existing business, gig-style earning, or something else. */
  earnGoal?: EarnGoal | null;
  workerOnboarded?: boolean;
};

export async function updateProfileExtras(_userId: string, edits: ProfileExtras): Promise<Profile> {
  const row = await act<Profile>('updateProfileExtras', { ...edits });
  primeProfile(row);
  return row;
}

let lastPresence = 0;

/**
 * Record that this person has TaskDrop open. At most every 45s; never throws. Resolves true when a request was
 * made, false when the throttle skipped it. It carries no position (the People map layer and its shared spots
 * were removed in task 1.21 row A).
 */
export async function touchPresence(_userId: string): Promise<boolean> {
  if (Date.now() - lastPresence < 45_000) return false;
  lastPresence = Date.now();
  await quietly('touchPresence', {}, null);
  return true;
}

// ------------------------------------------------------------------ fees -----

export type Fees = {
  commission: number;
  posterFee: number;
  /** Paid to the worker when the customer cancels after work started. Absent from older servers. */
  cancelFine?: number;
};

export const platformFees = () =>
  quietly<Fees>('platformFees', {}, { commission: 0.1, posterFee: 0.03, cancelFine: 0.05 });

/** Platform fees this person actually paid since `since`. */
export const feesSince = (since: Date | null, commission: number) =>
  ask<{ serviceMinor: number; commissionMinor: number }>(
    'feesSince',
    { since: since?.toISOString() ?? null, commission },
    { serviceMinor: 0, commissionMinor: 0 },
  );

// ---------------------------------------------------------- password auth ---

const PW_URL = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/password-auth`;

/** Sign in with @username + password. */
export async function signInWithUsername(username: string, password: string): Promise<void> {
  const res = await fetch(PW_URL, {
    method: 'POST',
    headers: {
      apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
      'Content-Type': 'application/json',
      ...clientHeaders(),
    },
    body: JSON.stringify({ username, password }),
  });
  const out = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    error?: string;
  };
  if (!res.ok || !out.access_token || !out.refresh_token) {
    throw new Error(out.error ?? 'Could not sign in');
  }
  const { error } = await supabase.auth.setSession({
    access_token: out.access_token,
    refresh_token: out.refresh_token,
  });
  if (error) throw apiError(error);
}

/**
 * A refused password change. `needCurrent`: the server wants the current password first (H30). `saved`: the password was
 * changed, only this device could not be signed back in.
 */
export class PasswordChangeError extends Error {
  constructor(message: string, readonly needCurrent: boolean, readonly saved = false) {
    super(message);
  }
}

/**
 * Set or change the password for username sign-in (hole H30). The server decides: 12 characters and more,
 * and the current password once the person has one, unless they signed in by text code or Google in the last
 * 15 minutes (the forgotten-password path). It also sends the person a notice of the change.
 */
export async function changePassword(newPassword: string, currentPassword?: string): Promise<void> {
  const problem = passwordProblem(newPassword);
  if (problem) throw new PasswordChangeError(problem, false);
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new PasswordChangeError('Sign in again, then try once more.', false);
  const res = await fetch(PW_URL, {
    method: 'POST',
    headers: {
      apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...clientHeaders(),
    },
    body: JSON.stringify({ action: 'change', new_password: newPassword, current_password: currentPassword || undefined }),
  }).catch(() => null);
  if (!res) throw new PasswordChangeError('No connection. Try again.', false);
  const out = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    needCurrent?: boolean;
    access_token?: string;
    refresh_token?: string;
  };
  if (!res.ok || !out.ok) throw new PasswordChangeError(out.error ?? 'Could not set the password', Boolean(out.needCurrent));
  // Supabase ended every session with the change; the server signed this device back in. Keep that session
  // (it also carries password_set_at, so the form asks for the current password next time).
  if (out.access_token && out.refresh_token) {
    const { error } = await supabase.auth.setSession({ access_token: out.access_token, refresh_token: out.refresh_token });
    if (!error) return;
  }
  throw new PasswordChangeError('Password set. Please sign in again with your new password.', false, true);
}

/**
 * End this person's sessions on the server (migration 142). `all: true` is "Sign out of all devices" and includes this
 * one, so the caller then clears its own copy; `all: false` keeps this device and signs the others out (after a
 * password change). The other devices' tokens stop working on their next call, not within the hour.
 */
export const endMySessions = (all: boolean) => act<{ ended: number }>('endMySessions', { all });

/** One thing that has to be settled before an account can be deleted. */
export type DeletionBlocker = { code: string; message: string };

/** What stands in the way of deleting this account, and whether some records stay (anonymised). */
export const accountDeletionCheck = () =>
  act<{ blockers: DeletionBlocker[]; keepsRecords: boolean }>('accountDeletionCheck');

/**
 * Delete this account for good (migration 087). The server signs it out
 * everywhere, so only this device's copy of the session is left to clear.
 */
export async function deleteMyAccount(): Promise<void> {
  await act('deleteMyAccount', { confirm: 'DELETE MY ACCOUNT' });
  // Nothing remembered for this account outlives it, even before the sign-out below is heard (3.5b, H69).
  forgetEverything();
  await supabase.auth.signOut({ scope: 'local' });
}

/** Which sign-in methods this account has. */
export async function verificationState(): Promise<{ phone: boolean; email: boolean; google: boolean; hasPassword: boolean }> {
  const { data } = await supabase.auth.getUser();
  const u = data.user;
  const email = u?.email ?? '';
  const providers = ((u?.app_metadata?.providers as string[] | undefined) ?? [u?.app_metadata?.provider])
    .filter(Boolean) as string[];
  // A phone account's placeholder address, in either form (supabase/functions/_shared/phoneAddress.ts).
  const phone = /@phone\.taskdrop\.(app|invalid)$/i.test(email);
  const google = providers.includes('google');
  // Written by password-auth when the person sets a password (H30). Older passwords are found by the server.
  const hasPassword = typeof u?.app_metadata?.password_set_at === 'string';
  return { phone, email: google || (!phone && Boolean(u?.email_confirmed_at)), google, hasPassword };
}

// ------------------------------------------------------------- remote work --

export const remoteTasks = (limit = 5) => act<Task[]>('remoteTasks', { limit });

export const tasksNear = (near: { lat: number; lng: number }, radiusKm: number, limit = 5) =>
  act<(Task & { km: number })[]>('tasksNear', { lat: near.lat, lng: near.lng, radiusKm, limit });

/** A helper on a poster's map: the public card fields and the rounded area only. */
export type NearbyWorker = Pick<
  Profile,
  'id' | 'display_name' | 'username' | 'avatar_url' | 'skills' | 'worker_rating_avg' | 'worker_rating_count' | 'last_seen_at' | 'loc_lat' | 'loc_lng' | 'loc_label'
> & {
  km: number;
  /** Their newest open service listing, for the map label; null when they only list skills. */
  top_service?: { id: string; title: string; price_minor: number; category: string | null } | null;
  service_count?: number;
};

export const workersNear = (near: { lat: number; lng: number }, radiusKm: number, limit = 12) =>
  act<NearbyWorker[]>('workersNear', { lat: near.lat, lng: near.lng, radiusKm, limit });

/** One helper's open service listings, newest first (the helper sheet on the map). */
export const workerServices = (userId: string, limit = 10) => act<Task[]>('workerServices', { userId, limit });

/** Urgent open tasks, soonest due first; with `near`, only those in reach of it. */
export const urgentTasks = (limit = 3, near?: Reach | null) => act<Task[]>('urgentTasks', near ? { limit, near } : { limit });
