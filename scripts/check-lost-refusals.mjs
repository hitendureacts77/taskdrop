// A rewritten database function must keep every refusal its previous version had.
//
// Migration 071 rewrote request_withdrawal from an older copy and silently lost
// three checks that 066 had added (plan task 2.14, hole H32). This compares the
// newest definition of each function with the one before it and lists every
// `raise exception '...'` message that disappeared. Drop a refusal on purpose by
// adding it to ACCEPTED below with the reason.
//
//   node scripts/check-lost-refusals.mjs

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'migrations');

/** "schema.function: refusal" pairs dropped on purpose, each with why. */
export const ACCEPTED = new Map([
  // Example: ['public.some_function: The old refusal', 'replaced by the shared guard in 150'],
  [
    'public.raise_task_topup: The most a task can offer is Rs 1,00,000 with the top-up. Pick a smaller top-up.',
    '326: the limit is one crore now (owner, 5 Dec 2026); the same check refuses with the ₹1,00,00,000 wording',
  ],
  [
    'private.bid_limits: An offer must be between ₹20 and ₹1,00,000',
    '326: the limit is one crore now (owner, 5 Dec 2026); the same check refuses with the ₹1,00,00,000 wording',
  ],
  [
    'private.shape_poster_options: You can offer a task first only to someone you hired before',
    '231: the helper to notify is dropped quietly instead (no hold any more), so the task still posts',
  ],
  [
    'private.bids_wait_for_regular: The customer asked someone they hired before first. It opens to everyone in % min',
    '231: the 10-minute first look was removed (owner, 27 Nov 2026); tasks are open to everyone at once',
  ],
  [
    'private.plan_b_open_hold: This worker has not set up payments yet',
    '282: a worker can be hired before adding UPI or bank (owner, 2 Dec 2026); plan_b_checkout_terms still refuses the payment until they have',
  ],
  [
    'public.plan_b_checkout_terms: This worker has not set up payments yet',
    '282: same refusal, reworded for the poster ("Waiting for the worker to add their UPI or bank...")',
  ],
  [
    'public.plan_b_drop_unpaid_hire: They just added their UPI or bank. You can pay now.',
    '332: any unpaid hire can be dropped now; a payment that lands late is sent back by plan_b_mark_paid',
  ],
  [
    'public.plan_b_accept_invite: Your offer changed after the invite. Ask the poster to invite you again.',
    '332: same refusal (price, and now the finish date), reworded: customer, not poster',
  ],
  [
    'public.lock_bid: City Hunt finds cannot be accepted while payments move to pay-per-task. Try again soon.',
    '337: Hunts work with pay per task (owner, 7 Dec 2026): accepting a find opens the normal payment, which opens the find; lock_bid now refuses the opposite, hiring on a Hunt without a find',
  ],
  [
    'private.shape_hunt: Hunts are paused for now. Post it as a normal task and workers will send you offers.',
    '337: Hunts work with pay per task (owner, 7 Dec 2026): accepting a find opens the normal payment, which opens the find',
  ],
  [
    'public.hunt_send_find: Hunts are paused for now, so this one is not taking finds.',
    '337: Hunts work with pay per task (owner, 7 Dec 2026): accepting a find opens the normal payment, which opens the find',
  ],
  [
    'public.start_promotion: Hunts are paused for now, so this one cannot be promoted',
    '337: Hunts run again; only an ended Hunt cannot be promoted',
  ],
  // 339: there is no wallet. These functions stay by name only; each one refuses everybody or answers nothing.
  ...[
    'public.request_withdrawal: Not signed in',
    'public.request_withdrawal: Withdrawals are paused for a few minutes. Nothing was taken from your earnings. Please try again soon.',
    'public.request_withdrawal: Your account is suspended. Contact support.',
    'public.request_withdrawal: Enter an amount to withdraw',
    'public.request_withdrawal: The minimum withdrawal is % rupees',
    'public.request_withdrawal: The most you can withdraw at once is % rupees',
    'public.request_withdrawal: Choose one of your saved bank accounts or UPI IDs',
    'public.request_withdrawal: Add the account holder\'\'s name to this bank account first',
    'public.request_withdrawal: Add a bank account or UPI ID before withdrawing',
    'public.request_withdrawal: Choose the bank account or UPI ID to send the money to',
    'public.request_withdrawal: No wallet found',
    'public.request_withdrawal: That is more than your earnings available to withdraw',
    'public.claim_payout_for_sending: Only the platform sends withdrawals',
    'public.unclaim_payout: Only the platform sends withdrawals',
    'public.record_payout_sent: Only the platform sends withdrawals',
    'public.save_payout_fund_account: Only the platform links payout accounts',
    'public.fail_unsent_payout: Only the platform settles withdrawals',
    'public.record_payout_status: Only the platform settles withdrawals',
    'public.cancel_withdrawal: Not signed in',
    'public.cancel_withdrawal: That withdrawal no longer exists',
    'public.cancel_withdrawal: That is not your withdrawal',
    'public.cancel_withdrawal: That withdrawal was already cancelled',
    'public.cancel_withdrawal: That withdrawal is already being sent and can no longer be cancelled',
    'public.admin_mark_payout: Admins only',
    'public.admin_mark_payout: A payout can be moved to processing, paid or failed',
    'public.admin_mark_payout: That payout no longer exists',
    'public.admin_mark_payout: That payout is already %',
    'public.admin_mark_payout: This withdrawal was sent to RazorpayX, so only RazorpayX can settle it. Use "Check with RazorpayX".',
    'public.set_default_payout_destination: Not signed in',
    'public.set_default_payout_destination: That payout account is not yours',
    'public.settle_my_cleared_earnings: Not signed in',
    'private.fund_task_from_wallet: That task no longer exists',
    'private.fund_task_from_wallet: That quote is higher than what you paid for this job. Choose a quote within what you paid, or cancel the job to get your money back and post it again.',
    'private.fund_task_from_wallet: No offer has been chosen on this task yet',
    'private.fund_task_from_wallet: That quote has no valid price',
    'private.fund_task_from_wallet: Not enough money in your wallet',
    'public.pay_task_from_wallet: Not signed in',
    'public.pay_task_from_wallet: Pay for this task at checkout. Paying from the wallet has closed.',
    'public.pay_task_from_wallet: Payments are paused for a few minutes. Nothing was charged. Please try again soon.',
    'public.pay_task_from_wallet: That task no longer exists',
    'public.pay_task_from_wallet: Only the poster pays for a task',
    'public.settle_payout: Only the platform settles withdrawals',
    'public.settle_payout: A payout settles as paid or failed',
    'public.save_payout_profile: Not signed in',
    'public.save_payout_profile: Enter your full name as it is on your PAN card',
    "public.save_payout_profile: That PAN doesn''t look right. A PAN looks like ABCDE1234F.",
    'public.admin_set_payout_method: Admins only',
    'public.admin_set_payout_method: The payout method is manual or razorpayx',
  ].map((k) => [k, '339: there is no wallet; this function can no longer move anything']),
]);

const HEAD = /create\s+or\s+replace\s+function\s+([a-z_]+\.)?([a-z0-9_]+)\s*\(/gi;

/** The refusals in one function body. */
export function refusalsIn(body) {
  return new Set([...body.matchAll(/raise\s+exception\s+'((?:[^']|'')*)'/gi)].map((m) => m[1]));
}

/** Every definition of every function, in migration order: name -> [{ file, refusals }]. */
export function definitions(files) {
  const defs = new Map();
  for (const { name: file, sql } of files) {
    const starts = [...sql.matchAll(HEAD)];
    starts.forEach((m, i) => {
      const fn = (m[1] ?? 'public.').toLowerCase() + m[2].toLowerCase();
      const body = sql.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : sql.length);
      if (!defs.has(fn)) defs.set(fn, []);
      defs.get(fn).push({ file, refusals: refusalsIn(body) });
    });
  }
  return defs;
}

/** Refusals the newest definition of a function lost against the one before it, minus ACCEPTED. */
export function lostRefusals(files, accepted = ACCEPTED) {
  const lost = [];
  for (const [fn, list] of definitions(files)) {
    if (list.length < 2) continue;
    const [prev, latest] = list.slice(-2);
    for (const r of prev.refusals) {
      if (!latest.refusals.has(r) && !accepted.has(`${fn}: ${r}`)) lost.push({ fn, refusal: r, from: prev.file, to: latest.file });
    }
  }
  return lost;
}

export function readMigrations(dir = MIGRATIONS) {
  return readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((name) => ({ name, sql: readFileSync(join(dir, name), 'utf8') }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const lost = lostRefusals(readMigrations());
  for (const l of lost) console.error(`${l.fn} lost "${l.refusal}" (${l.from} -> ${l.to})`);
  if (lost.length) process.exit(1);
  console.log('Every rewritten function keeps the refusals of its previous version.');
}
