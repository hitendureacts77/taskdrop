import { type Task, type Assignment, type Profile, act, ask } from './core';

export const getTask = (taskId: string) => act<Task | null>('getTask', { taskId });

export type TaskDetail = {
  task: Task;
  /** The typed address (flat, building, landmark). Only the poster and the person hired get it; everyone else gets null. */
  address?: string | null;
  /** The exact spot on the map, for the same people as the address. The task's own loc_lat/loc_lng is only the area. */
  pin?: { lat: number; lng: number } | null;
  assignment: Assignment | null;
  poster: Profile | null;
  worker: Profile | null;
};

export const getTaskDetail = (taskId: string) => act<TaskDetail | null>('getTaskDetail', { taskId });

/** My own review of a task (one per task, migration 284). */
export type MyReview = { rating: number; comment: string | null; createdAt: string };
/** Who was hired on one of my tasks, what was held for it, and my own review of it. */
export type MyTaskPerson = {
  taskId: string;
  /** null when nobody was hired, or the hired account is gone (then `hired` is still true). */
  worker: Profile | null;
  hired: boolean;
  escrowMinor: number | null;
  myReview: MyReview | null;
};
/** One read for up to 100 of my tasks (replaces looking each person up with getTaskDetail). */
export const myTaskPeople = (taskIds: string[]) =>
  taskIds.length === 0 ? Promise.resolve([] as MyTaskPerson[]) : act<MyTaskPerson[]>('myTaskPeople', { taskIds: taskIds.slice(0, 100) });

/** Escrow tied up in live jobs. With a side, only that side. */
export const getEscrowHeld = (side?: 'poster' | 'worker') => ask<number>('getEscrowHeld', { side: side ?? null }, 0);

// ----------------------------------------------------- the money of a task -----
// Pay per task, the payment company holds the money (docs/design/plan-b-money/DESIGN.md). Every figure is paise.

