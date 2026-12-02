-- STAGING ONLY. Fake money + history so every staging user can test the money screens.
-- Owner ask, 29 Nov 2026: "populate some fake money and more data for staging users".
-- Safe to run again: every insert skips rows that already exist.
-- Every row made here is tagged so staging_money_remove.sql can find it:
--   payout_accounts.provider_account_id 'seed_acc_<user>'
--   task_holds.provider_order_id         'seed_order_<hold>'
--   money_ledger.idem_key                'seed:<kind>:<hold>'
--   reviews.comment ends with            ' ·'   (middle dot)
--   tasks / bids / assignments ids start  'bead0000'
-- Fee maths copies the Plan B defaults seen on staging: service fee 3 % on top, commission 10 % of the offer.

-- Run with: node scripts/run-seed-file.mjs supabase/seed/staging_money.sql (refuses anything but staging).

begin;

-- 1. Get paid: every user gets an active simulated payout account, so anyone can be hired under Plan B.
insert into payout_accounts (user_id, provider, provider_account_id, status, method, method_hint, status_note)
select p.id, 'simulated', 'seed_acc_' || p.id, 'active', 'upi', 'success@razorpay', 'Staging test account'
from profiles p
where not exists (select 1 from payout_accounts pa where pa.user_id = p.id);

-- 2. Old wallet (used only if money_flow goes back to 'wallet'): at least Rs 5,000 + Rs 200 credits each.
update wallets
set balance_minor = greatest(balance_minor, 500000),
    credits_minor = greatest(credits_minor, 20000)
where balance_minor < 500000 or credits_minor < 20000;

-- 2b. A money pack for every named staging account (not the fake city, not e2e throwaways, not deleted):
--     as poster 2 finished + 1 running task, as helper 2 finished + 1 running, the other side a fake-city person.
--     Task, bid and assignment ids start 'bead0000'. Triggers are off for these inserts only (no pushes or alerts),
--     as in fake_world.sql.
set local session_replication_role = replica;

create temp table seed_pack on commit drop as
with me as (
  select p.id, row_number() over (order by p.id) as rn
  from profiles p
  where p.id::text not like 'fa4e0001%'
    and coalesce(p.display_name, '') not in ('Deleted user')
    and coalesce(p.display_name, '') not ilike 'e2e%'
    and coalesce(p.display_name, '') not ilike 'taskdrop.probe%'
    and not exists (select 1 from tasks t where t.id::text like 'bead0000%' and t.poster_id = p.id)
),
fake as (select id, row_number() over (order by id) - 1 as k, count(*) over () as n from profiles where id::text like 'fa4e0001%'),
slot as (select g as n from generate_series(1, 6) g)
select overlay(gen_random_uuid()::text placing 'bead0000' from 1 for 8)::uuid as task_id,
       overlay(gen_random_uuid()::text placing 'bead0000' from 1 for 8)::uuid as bid_id,
       overlay(gen_random_uuid()::text placing 'bead0000' from 1 for 8)::uuid as asg_id,
       case when s.n <= 3 then me.id else f.id end as poster_id,
       case when s.n <= 3 then f.id else me.id end as worker_id,
       me.id as owner_of_pack,
       case when s.n in (3, 6) then 'TASK_STARTED' else 'COMPLETED' end as status,
       (array[30000, 45000, 80000, 120000, 25000, 60000, 150000, 99900])[1 + (me.rn * 3 + s.n) % 8] as price,
       (me.rn * 3 + s.n) % 8 as pick,
       s.n
from me cross join slot s
join fake f on f.k = (me.rn * 7 + s.n * 13) % f.n;

insert into tasks (id, poster_id, pillar, title, description, benchmark_minor, status, flag, loc_label, loc_lat, loc_lng,
  kind, category, difficulty, time_limit_minutes, payout_mode, assignment_mode, locked_bid_id, locked_minor,
  started_at, work_done_at, completed_at, created_at, updated_at)
select task_id, poster_id, 'services',
  (array['Fix a leaking kitchen tap','Design a logo for my bakery','Pick up documents from Ameerpet','Translate a letter to Telugu',
         'Assemble a study table','Edit a 2-minute Instagram reel','Deep clean a 2BHK balcony','Set up home Wi-Fi router'])[1 + pick],
  'Staging test task with fake money. Safe to play with.',
  price, status::task_status, 'none',
  case when pick in (1, 3, 5) then null else 'Kondapur, Hyderabad' end,
  case when pick in (1, 3, 5) then null else 17.46 + ((n * 37) % 20 - 10) / 1000.0 end,
  case when pick in (1, 3, 5) then null else 78.36 + ((n * 53) % 20 - 10) / 1000.0 end,
  'request',
  (array['Home repair','Design','Errands','Writing & Content','Home repair','Video & Photo','Cleaning','Tech help'])[1 + pick],
  'easy', 1440, 'one_time', 'bids', bid_id, price,
  now() - (n * interval '2 days') - interval '5 hours',
  case when status = 'COMPLETED' then now() - (n * interval '2 days') end,
  case when status = 'COMPLETED' then now() - (n * interval '2 days') + interval '1 hour' end,
  now() - (n * interval '2 days') - interval '1 day',
  now() - (n * interval '2 days')
from seed_pack;

insert into task_private (task_id, loc_lat, loc_lng)
select t.id, t.loc_lat, t.loc_lng from tasks t join seed_pack s on s.task_id = t.id where t.loc_lat is not null;

insert into bids (id, task_id, worker_id, price_minor, time_limit_minutes, message, is_locked, created_at)
select bid_id, task_id, worker_id, price, 1440, 'Can do this today.', true, now() - (n * interval '2 days') - interval '20 hours'
from seed_pack;

insert into assignments (id, task_id, bid_id, worker_id, status, escrow_minor, payout_mode)
select asg_id, task_id, bid_id, worker_id, case when status = 'COMPLETED' then 'released' else 'started' end::assignment_status,
  price, 'one_time'
from seed_pack;

set local session_replication_role = origin;

-- 3. Money history: a hold for every hired task that has none.
--    Finished tasks -> released (worker paid). Tasks still running -> held.
create temp table seed_holds on commit drop as
select gen_random_uuid() as id,
       t.id as task_id, t.poster_id, a.worker_id, t.status::text as task_status,
       coalesce(nullif(t.locked_minor, 0), t.benchmark_minor) as offer_minor,
       coalesce(t.started_at, a.created_at, t.created_at) as paid_at,
       coalesce(t.completed_at, t.updated_at) as settled_at
from tasks t
join lateral (select worker_id, created_at from assignments a
              where a.task_id = t.id order by a.created_at desc limit 1) a on true
where t.status in ('COMPLETED','AUTO_COMPLETED','LOCKED','TASK_STARTED','OVERDUE','REVISION_REQUESTED','DISPUTED')
  and coalesce(nullif(t.locked_minor, 0), t.benchmark_minor, 0) > 0
  and a.worker_id <> t.poster_id
  and not exists (select 1 from task_holds h where h.task_id = t.id);

alter table seed_holds
  add column fee_minor bigint, add column commission_minor bigint,
  add column share_minor bigint, add column charged_minor bigint, add column done boolean;
update seed_holds set
  fee_minor = round(offer_minor * 0.03),
  commission_minor = round(offer_minor * 0.10),
  share_minor = offer_minor - round(offer_minor * 0.10),
  charged_minor = offer_minor + round(offer_minor * 0.03),
  done = task_status in ('COMPLETED','AUTO_COMPLETED');

insert into task_holds (id, task_id, poster_id, worker_id, provider, status, offer_minor, charged_minor,
  fee_minor, commission_minor, worker_share_minor, release_minor, refund_minor, release_key,
  release_ref, provider_order_id, provider_payment_id, provider_transfer_id, note,
  paid_at, settled_at, created_at, updated_at)
select id, task_id, poster_id, worker_id, 'simulated',
  case when done then 'released' else 'held' end,
  offer_minor, charged_minor, fee_minor, commission_minor, share_minor,
  case when done then share_minor end, case when done then 0 end,
  case when done then 'release:' || id end,
  case when done then 'seed_release:' || id end,
  'seed_order_' || id, 'seed_pay_' || id, 'seed_tr_' || id, 'Staging seed 29 Nov',
  paid_at, case when done then settled_at end, paid_at, coalesce(case when done then settled_at end, paid_at)
from seed_holds;

insert into money_ledger (hold_id, task_id, user_id, kind, amount_minor, provider_ref, idem_key, created_at)
select id, task_id, poster_id, 'paid', charged_minor, 'seed_pay_' || id, 'seed:paid:' || id, paid_at from seed_holds
union all
select id, task_id, worker_id, 'on_hold', share_minor, 'seed_tr_' || id, 'seed:on_hold:' || id, paid_at from seed_holds
union all
select id, task_id, worker_id, 'released', share_minor, 'seed_release:' || id, 'seed:released:' || id, settled_at from seed_holds where done
union all
select id, task_id, null, 'service_fee', fee_minor, null, 'seed:service_fee:' || id, settled_at from seed_holds where done
union all
select id, task_id, null, 'commission', commission_minor, null, 'seed:commission:' || id, settled_at from seed_holds where done;

-- 4. Reviews both ways on finished tasks that have none.
create temp table seed_reviews on commit drop as
select t.id as task_id, t.poster_id, a.worker_id, coalesce(t.completed_at, t.updated_at) as at,
       abs(hashtext(t.id::text)) as h
from tasks t
join lateral (select worker_id from assignments a where a.task_id = t.id order by a.created_at desc limit 1) a on true
where t.status in ('COMPLETED','AUTO_COMPLETED') and a.worker_id <> t.poster_id;

insert into reviews (task_id, author_id, subject_id, about_role, rating, comment, created_at)
select task_id, poster_id, worker_id, 'worker',
  (array[5,5,5,4,5,4,5,3,5,4])[1 + h % 10],
  (array['Quick and careful, would hire again','On time and friendly','Did exactly what I asked','Great work, thank you','Good job overall','Very helpful','Sent photos as asked','Fast reply and neat work'])[1 + h % 8] || ' ·',
  at + interval '2 hours'
from seed_reviews s
where not exists (select 1 from reviews r where r.task_id = s.task_id and r.author_id = s.poster_id and r.about_role = 'worker')
on conflict do nothing;

insert into reviews (task_id, author_id, subject_id, about_role, rating, comment, created_at)
select task_id, worker_id, poster_id, 'poster',
  (array[5,4,5,5,4,5,3,5])[1 + (h / 7) % 8],
  (array['Clear instructions','Paid quickly','Easy to work with','Friendly and clear','Good task details','Would help again'])[1 + (h / 7) % 6] || ' ·',
  at + interval '3 hours'
from seed_reviews s
where not exists (select 1 from reviews r where r.task_id = s.task_id and r.author_id = s.worker_id and r.about_role = 'poster')
on conflict do nothing;

-- Insert does not refresh profile rating totals; a no-op update of the new rows does.
update reviews set rating = rating where comment like '% ·';

commit;
