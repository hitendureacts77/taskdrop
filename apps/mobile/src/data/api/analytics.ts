import { act, quietly } from './core';

export type PlatformStats = {
  windowDays: number;
  gmvMinor: number;
  revenueMinor: number;
  escrowHeldMinor: number;
  payoutsPendingMinor: number;
  tasksPosted: number;
  tasksCompleted: number;
  tasksCancelled: number;
  tasksOpen: number;
  tasksLive: number;
  disputesOpen: number;
  quotesPlaced: number;
  quotedRate: number;
  newUsers: number;
  totalUsers: number;
  activeUsers: number;
  avgWorkerRating: number;
  daily: { day: string; posted: number; completed: number; revenue_minor: number }[];
};

export const isAdmin = (_userId: string) => quietly<boolean>('isAdmin', {}, false);

export const platformStats = (days = 30) => act<PlatformStats>('platformStats', { days });

// -------------------------------------------------------------- messages ---

