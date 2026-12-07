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
  [
    'public.request_withdrawal: Not signed in',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.request_withdrawal: Withdrawals are paused for a few minutes. Nothing was taken from your earnings. Please try again soon.',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.request_withdrawal: Your account is suspended. Contact support.',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.request_withdrawal: Enter an amount to withdraw',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.request_withdrawal: The minimum withdrawal is % rupees',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.request_withdrawal: The most you can withdraw at once is % rupees',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.request_withdrawal: Choose one of your saved bank accounts or UPI IDs',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.request_withdrawal: Add the account holder\'\'s name to this bank account first',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.request_withdrawal: Add a bank account or UPI ID before withdrawing',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.request_withdrawal: Choose the bank account or UPI ID to send the money to',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.request_withdrawal: No wallet found',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.request_withdrawal: That is more than your earnings available to withdraw',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.claim_payout_for_sending: Only the platform sends withdrawals',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.unclaim_payout: Only the platform sends withdrawals',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.record_payout_sent: Only the platform sends withdrawals',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.save_payout_fund_account: Only the platform links payout accounts',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.fail_unsent_payout: Only the platform settles withdrawals',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
  [
    'public.record_payout_status: Only the platform settles withdrawals',
    '339: there is no wallet; this wallet function now only answers wallet_closed',
  ],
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
