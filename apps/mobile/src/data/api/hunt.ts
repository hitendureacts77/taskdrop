import type { Database, Tables } from '@taskdrop/db-types';
import { act, quietly } from './core';

/** One find as its reader may see it: the locked fields are null until the poster accepts it (or it is your own). */
export type HuntFind = Database['public']['Functions']['hunt_finds_for_task']['Returns'][number];
export type HuntCounts = Database['public']['Functions']['hunt_counts']['Returns'][number];

export const huntFinds = (taskId: string) => act<HuntFind[]>('huntFinds', { taskId });
export const huntCounts = (taskIds: string[]) =>
  taskIds.length ? quietly<HuntCounts[]>('huntCounts', { taskIds: taskIds.slice(0, 100) }, []) : Promise.resolve([] as HuntCounts[]);
export const huntLook = (taskId: string) =>
  act<{ taskId: string; lookers: number; finds: number; looking: boolean }>('huntLook', { taskId });
export const huntSendFind = (input: {
  taskId: string;
  photoPath: string | null;
  placeName: string | null;
  lat: number | null;
  lng: number | null;
  priceNote: string | null;
  note: string | null;
}) => act<Tables<'hunt_finds'>>('huntSendFind', input);
/**
 * "This is it": the finder is hired and the status comes back LOCKED; the payment comes next and opens
 * the find (asked again after paying, it opens a find that did not open by itself).
 */
export const huntAcceptFind = (findId: string) =>
  act<{ taskId: string; findId: string; status: string; paidMinor: number | null }>('huntAcceptFind', { findId });
export const huntDeclineFind = (findId: string, reason: 'not_it' | 'gone' | 'too_far' | 'other') =>
  act<{ findId: string; status: string }>('huntDeclineFind', { findId, reason });
export const huntAskPart = (findId: string, part: 'photo' | 'place' | 'pin' | 'price') =>
  act<{ findId: string; askedPart: string }>('huntAskPart', { findId, part });
