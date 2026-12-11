import { act, ask, quietly } from './core';
import { callMoney } from './payments';

export type PayeeStatus = 'pending' | 'active' | 'rejected' | 'suspended';
export type MoneyMode = {
  flow: 'plan_b';
  provider: 'razorpay_route' | 'simulated';
  paused: boolean;
  payee: { status: PayeeStatus; method: 'upi' | 'bank' | null; hint: string | null; note: string | null } | null;
};
export type TaskHoldStatus =
  | 'awaiting_payment' | 'held' | 'release_asked' | 'released' | 'refund_asked' | 'refunded' | 'split_asked' | 'split' | 'expired';
export type TaskHold = {
  status: TaskHoldStatus;
  stuck: boolean;
  offer_minor: number;
  charged_minor: number;
  fee_minor: number;
  worker_share_minor: number;
  release_minor: number;
  refund_minor: number;
  expires_at: string | null;
  paid_at: string | null;
  settled_at: string | null;
  provider: string;
  mine: 'poster' | 'worker';
  /** False only while awaiting_payment and the worker has no active payout account yet (migration 281). */
  payee_ready?: boolean;
};
export type MoneyLedgerRow = {
  kind: 'paid' | 'on_hold' | 'hold_cancelled' | 'released' | 'fine_paid' | 'refunded';
  amount_minor: number;
  created_at: string;
  task_id: string | null;
  task_title: string | null;
};
export type MoneyLedger = {
  totals: { paid_minor: number; refunded_minor: number; released_minor: number };
  on_hold_for_me_minor: number;
  my_money_held_minor: number;
  rows: MoneyLedgerRow[];
  // Migration 295 (what is held now).
  /** Poster: holds Razorpay keeps now, and those tasks (newest paid first, at most 50). */
  held_count?: number;
  held_tasks?: MoneyHeldTask[];
  /** Worker: share still held (nothing asked of Razorpay yet). */
  held_for_me_now_minor?: number;
  held_for_me_count?: number;
  /** Worker: approved and asked of Razorpay, or released by it in the last 3 days (still travelling to the bank). */
  on_way_minor?: number;
  on_way_count?: number;
};
export type MoneyHeldTask = { task_id: string; task_title: string | null; amount_minor: number; paid_at: string | null };

/** The payment company that is on and the caller's bank or UPI set-up. Null when signed out. */
export const getMoneyMode = () => ask<MoneyMode | null>('getMoneyMode', {}, null);
/** The hold on one task, or null when it has none. */
export const getTaskHold = (taskId: string) => ask<TaskHold | null>('getTaskHold', { taskId }, null);
/** 292: pay once, invite several offers, the first invited helper to accept gets the task. */
export type InviteStatus = 'waiting_payment' | 'invited' | 'accepted' | 'lost' | 'cancelled' | 'declined' | 'expired';
export type InviteRoundStatus = 'awaiting_payment' | 'authorized' | 'capture_asked' | 'captured' | 'cancelled' | 'lapsed' | 'failed';
export type TaskInvites =
  | {
      mine: 'poster';
      status: InviteRoundStatus;
      /** What the poster pays: the dearest invited offer plus the service fee. */
      amount_minor: number;
      /** Before payment: when the unpaid pick ends. After: when invites stop being acceptable. */
      expires_at: string;
      paid_at: string | null;
      provider: string;
      winner_id: string | null;
      invites: {
        worker_id: string;
        bid_id: string;
        status: InviteStatus;
        offer_minor: number;
        charged_minor: number;
        name: string;
        payee_ready: boolean;
      }[];
    }
  | {
      mine: 'worker';
      status: InviteStatus;
      round: InviteRoundStatus;
      offer_minor: number;
      worker_share_minor: number;
      expires_at: string;
      /** The worker must have UPI or bank set up before Accept works. */
      payee_ready: boolean;
      paid: boolean;
    };
/** The task's invite round as the caller may see it, or null when there is none (or nothing for them). */
export const getTaskInvites = (taskId: string) => ask<TaskInvites | null>('getTaskInvites', { taskId }, null);
/** Invite up to 5 offers. Each carries the price the poster saw, so an offer edited since is refused. */
export const inviteHelpers = (taskId: string, picks: { bidId: string; priceMinor: number }[]) =>
  act<TaskInvites>('inviteHelpers', { taskId, invites: picks });
/** Take back one invite (workerId) or all of them (no workerId), before anyone accepts. */
export const cancelInvite = (taskId: string, workerId?: string) =>
  act<TaskInvites>('cancelInvite', workerId ? { taskId, workerId } : { taskId });
/** The invited helper takes the task. The payment is then collected and held at once (moneyCapture). */
export const acceptInvite = async (taskId: string) => {
  const out = await act<{ ok: boolean; status: string }>('acceptInvite', { taskId });
  void callMoney({ action: 'capture', taskId }, 'capture failed').catch(() => {
    // The server retries every hour; nothing for the helper to do.
  });
  return out;
};
export const declineInvite = (taskId: string) => act<TaskInvites | null>('declineInvite', { taskId });
/** The worker takes back their own offer while the task is open and nobody is hired from it (migration 328). */
export const withdrawOffer = (taskId: string) => act<unknown>('withdrawOffer', { taskId });
/** The customer declines one open offer: the worker is told and cannot offer on this task again (migration 328). */
export const declineOffer = (bidId: string) => act<unknown>('declineOffer', { bidId });

export const getMoneyLedger = (limit = 100) => ask<MoneyLedger | null>('getMoneyLedger', { limit }, null);

/** One payout TaskDrop owes or has sent to the worker (RPC my_payouts, migration 341). */
export type MyPayout = {
  id: string;
  hold_id: string;
  task_id: string | null;
  amount_minor: number;
  kind: 'release' | 'fine';
  status: 'due' | 'sending' | 'sent' | 'failed' | 'cancelled';
  utr: string | null;
  sent_at: string | null;
  created_at: string;
};
/** The worker's own payouts. Quiet: an older server without the operation just means no status is shown. */
export const getMyPayouts = () => quietly<MyPayout[]>('getMyPayouts', {}, []);

