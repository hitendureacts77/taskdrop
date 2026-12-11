import type { Tables, Enums } from '@taskdrop/db-types';
import { type Profile, act, ask, quietly } from './core';

/** One slot of a crew job. Names only reach the poster and the people hired. */
export type CrewSlot = {
  task_id: string;
  slot: number;
  size: number;
  status: Enums<'task_status'>;
  title: string;
  price_minor: number;
  worker_id: string | null;
  worker_name: string | null;
  worker_avatar: string | null;
};
export type CrewMessage = Tables<'crew_messages'>;

export const crewOverview = (crewId: string) => act<CrewSlot[]>('crewOverview', { crewId });
export const listCrewMessages = (crewId: string) => act<CrewMessage[]>('listCrewMessages', { crewId });
export const sendCrewMessage = (crewId: string, body: string) => act<CrewMessage>('sendCrewMessage', { crewId, body });

/** Someone this poster hired for finished jobs: the Regulars list. */
export type Regular = { profile: Profile; jobs: number; categories: string[]; lastAt: string | null };
export const myRegulars = () => quietly<Regular[]>('myRegulars', {}, []);
/** The same list for the My regulars page, where a failed read must say so rather than read as "No regulars yet". */
export const loadMyRegulars = () => ask<Regular[]>('myRegulars', {}, []);
/**
 * Tell a regular about one of your open tasks (migration 230): one notification with the link, once per
 * helper per task. Nothing is reserved; the task stays open to everyone. `already` = they were told before.
 */
export const notifyHelperAboutTask = (taskId: string, workerId: string) =>
  act<{ sent: boolean; already: boolean }>('notifyHelperAboutTask', { taskId, workerId });
/**
 * Send to my regulars in one tap (migration 294): the same notification as above to every regular, each one
 * once per task. `sent` new now, `already` told before, `skipped` blocked or over the day's limit.
 */
export type RegularsNotified = { sent: number; already: number; skipped: number; total: number };
export const notifyRegularsAboutTask = (taskId: string) => act<RegularsNotified>('notifyRegularsAboutTask', { taskId });
/** The heart on My regulars (migration 294): hide this helper until you finish another job with them. */
export const removeRegular = (workerId: string) => act<{ removed: boolean }>('removeRegular', { workerId });

export const setRepeat = (taskId: string, every: 'week' | 'month' | null) =>
  act<{ id: string; repeat_every: string | null }>('setRepeat', { taskId, every });
/** A new date on an open post, or null to make it open-ended (plan 1.19 J). A crew's posts move together. */
export const setTaskDue = (taskId: string, dueAt: string | null) =>
  act<{ id: string; due_at: string | null }>('setTaskDue', { taskId, dueAt });
/**
 * Move a finished task of mine to the Closed tab (closed = true) or back to Completed (false); owner video notes
 * 5 Dec, migration 325. Its status stays COMPLETED. A crew's finished slots move together.
 */
export const setTaskClosed = (taskId: string, closed: boolean) =>
  act<{ id: string; poster_closed_at: string | null }>('setTaskClosed', { taskId, closed });
/** Raise the top-up on an open post to a bigger step (migration 194). The server works out the new price. */
export const raiseTopUp = (taskId: string, topUpPct: number) =>
  act<{ id: string; topup_pct: number; benchmark_minor: number } | null>('raiseTopUp', { taskId, topUpPct });

export type ProofPhotos = {
  task_id: string;
  title: string;
  category: string | null;
  completed_at: string | null;
  files: import('../../lib/media').ProofFile[];
};
export const workerProofPhotos = (userId: string) => quietly<ProofPhotos[]>('workerProofPhotos', { userId }, []);

/** The Earn side's week: goal, on-time streak and the counts badges are made from. */
export type Streaks = {
  weekStart: string;
  weekEarnedMinor: number;
  weekJobs: number;
  weeklyGoalMinor: number | null;
  onTimeStreak: number;
  jobsDone: number;
  earlyStarts: number;
  fiveStars: number;
  crewJobs: number;
  liveAnswers: number;
  photoJobs: number;
};
export const myStreaks = () => act<Streaks>('myStreaks');
export const setWeeklyGoal = (goalMinor: number | null) =>
  act<{ weekly_goal_minor: number | null }>('setWeeklyGoal', { goalMinor });

// ------------------------------------------------------------ City Hunt ----
// Migration 158. Every rule (who may look or send, the 3-find cap, the time
// limit, what stays locked until accepted) and every rupee is decided in SQL.

