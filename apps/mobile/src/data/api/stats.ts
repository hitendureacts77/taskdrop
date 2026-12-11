import { act } from './core';

export type PosterStatsMine = {
  role: 'poster';
  spentMinor: number;
  escrowHeldMinor: number;
  posted: number;
  open: number;
  live: number;
  completed: number;
  cancelled: number;
  quotesReceived: number;
  rating: number | null;
  ratingCount: number;
};

export type WorkerStatsMine = {
  role: 'worker';
  earnedMinor: number;
  quotesPlaced: number;
  quotesWon: number;
  jobsLive: number;
  jobsDone: number;
  rating: number | null;
  ratingCount: number;
};

export type MyStats = PosterStatsMine | WorkerStatsMine;

export const myStats = (role: 'worker' | 'poster') => act<MyStats>('myStats', { role });

// ------------------------------------------------------------ promotions ---

