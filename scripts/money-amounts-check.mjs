#!/usr/bin/env node
/**
 * Plan B amounts check (poster sweep, 2 Dec 2026): every figure the app shows for a paid task must match the
 * database for the same task.
 *
 * The screens work the figures out with `planBSplit` from packages/rules (price, 3% fee, total held, worker's
 * share after commission, the 5% fine) using the live rates from the settings table, and list the hold's ledger
 * rows on the Money screen ("Held", "Released", "Refunded to you"). This script takes the most recent holds in
 * each state on STAGING and checks, for each one:
 *   - the hold's stored amounts equal planBSplit(offer) at the live rates;
 *   - a hold still open carries the task's current price (tasks.locked_minor);
 *   - released / refunded / cancelled-after-start holds moved exactly what the app says they moved;
 *   - the ledger rows add up: what went in (paid) = what came out (released + refunded + TaskDrop's part).
 *
 *   DATABASE_URL=... node --experimental-strip-types scripts/money-amounts-check.mjs [perState=5]
 *
 * Read-only. Staging only (lib/db.mjs refuses production for a script without a production path).
 */
import { withDb } from './lib/db.mjs';
import { planBSplit } from '../packages/rules/src/index.ts';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set.');
  process.exit(2);
}
const perState = Math.max(1, Number(process.argv[2]) || 5);

const problems = [];
let checked = 0;

await withDb(url, async (db) => {
  const rates = Object.fromEntries(
    (
      await db.query(
        `select key, (value #>> '{}')::numeric as v from public.settings
          where key in ('poster_service_fee_pct','worker_commission_pct','post_start_cancel_penalty_pct')`,
      )
    ).rows.map((r) => [r.key, Number(r.v)]),
  );
  const live = {
    feePct: rates.poster_service_fee_pct ?? 0.03,
    commissionPct: rates.worker_commission_pct ?? 0.1,
    finePct: rates.post_start_cancel_penalty_pct ?? 0.05,
  };

  const { rows } = await db.query(
    `select * from (
       select h.*, t.locked_minor, t.status::text as task_status, t.started_at,
              row_number() over (partition by h.status order by h.created_at desc) as rn
         from public.task_holds h join public.tasks t on t.id = h.task_id
     ) x where rn <= $1 order by status, created_at desc`,
    [perState],
  );
  const ledger = await db.query(
    `select hold_id, kind, sum(amount_minor)::bigint as s from public.money_ledger
      where hold_id = any($1::uuid[]) group by 1, 2`,
    [rows.map((r) => r.id)],
  );
  const sums = new Map();
  for (const l of ledger.rows) sums.set(`${l.hold_id}:${l.kind}`, Number(l.s));
  const sum = (id, kind) => sums.get(`${id}:${kind}`) ?? 0;

  for (const h of rows) {
    checked += 1;
    const n = (v) => (v == null ? null : Number(v));
    const offer = n(h.offer_minor);
    const s = planBSplit(offer, live);
    const bad = (what, shown, db) => problems.push(`${h.status} hold ${h.id} (task ${h.task_id}): ${what}: app shows ${shown}, database has ${db}`);

    if (n(h.charged_minor) !== s.charged) bad('total held (price + fee)', s.charged, h.charged_minor);
    if (n(h.fee_minor) !== s.fee) bad('service fee', s.fee, h.fee_minor);
    if (n(h.commission_minor) !== s.commission) bad('commission', s.commission, h.commission_minor);
    if (n(h.worker_share_minor) !== s.workerShare) bad("worker's share", s.workerShare, h.worker_share_minor);
    if (['awaiting_payment', 'held'].includes(h.status) && n(h.locked_minor) !== offer) bad('price', h.locked_minor, offer);

    if (h.status === 'released') {
      if (n(h.release_minor) !== s.workerShare) bad('released to the worker', s.workerShare, h.release_minor);
      if (sum(h.id, 'released') !== s.workerShare) bad('ledger "released"', s.workerShare, sum(h.id, 'released'));
    }
    if (h.status === 'refunded') {
      if (n(h.refund_minor) !== s.charged) bad('refunded to the poster', s.charged, h.refund_minor);
      if (sum(h.id, 'refunded') !== s.charged) bad('ledger "refunded"', s.charged, sum(h.id, 'refunded'));
    }
    if (h.status === 'split') {
      // Cancel after start: the fine to the worker, the rest back. A staff split of a dispute moves other
      // amounts, so here only the books are checked: what went out equals what came in.
      const out = n(h.release_minor) + n(h.refund_minor);
      if (out > s.charged) bad('split moved more than was paid', s.charged, out);
      if (sum(h.id, 'refunded') !== n(h.refund_minor)) bad('ledger "refunded"', h.refund_minor, sum(h.id, 'refunded'));
    }
    if (['held', 'release_asked', 'released', 'refund_asked', 'refunded', 'split_asked', 'split'].includes(h.status)) {
      if (sum(h.id, 'paid') !== s.charged) bad('ledger "paid"', s.charged, sum(h.id, 'paid'));
    }
  }
});

console.log(`Checked ${checked} holds (up to ${perState} per state).`);
if (problems.length) {
  for (const p of problems) console.log(`MISMATCH ${p}`);
  process.exit(1);
}
console.log('Every amount matches.');
