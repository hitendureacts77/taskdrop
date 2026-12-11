import type { Tables } from '@taskdrop/db-types';
import { act, quietly } from './core';

export type Proof = Omit<Tables<'task_proofs'>, 'files'> & { files: import('../../lib/media').ProofFile[] };

export const submitProof = (input: {
  taskId: string;
  workerId: string;
  summary: string;
  files: import('../../lib/media').ProofFile[];
}) => act<Proof>('submitProof', { taskId: input.taskId, summary: input.summary.trim(), files: input.files });

/** Report a person or a task to the team (migration 093). */
export const reportContent = (targetType: 'user' | 'task' | 'message' | 'review', targetId: string, reason: string) =>
  act<string | null>('reportContent', { targetType, targetId, reason: reason.trim() });
export const blockUser = (userId: string) => act<null>('blockUser', { userId });
export type BlockedUser = { id: string; name: string; blockedAt: string };
export const listBlockedUsers = () => act<BlockedUser[]>('listBlockedUsers');
export const unblockUser = (userId: string) => act<null>('unblockUser', { userId });

export const getProof = (taskId: string) => quietly<Proof | null>('getProof', { taskId }, null);
/** Every proof sent on a task, newest first: the earlier ones stay in view after "Ask for changes" (migration 310). */
export const listProofs = (taskId: string) => quietly<Proof[]>('listProofs', { taskId }, []);

// -------------------------------------------------------- poster options --

