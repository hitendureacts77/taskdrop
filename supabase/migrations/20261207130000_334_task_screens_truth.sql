-- 334: the money facts behind my own task cards, many tasks in one read (plan 1.36).
--
-- The lists and the task page worked amounts out again from the price, so a split decision showed the full price to
-- both people, a full refund showed a fine, and a hire waiting for the worker's UPI read as "the customer has not
-- paid". my_task_hold (195) has the recorded figures but answers for one task at a time.
--
-- my_task_money answers for a list: { task_id: facts } for the tasks the caller posted or was hired on. Like
-- my_task_hold it leaves the provider ids out, and only the two people on a hold ever see it.
--   status .. worker_share_minor, release_minor, refund_minor: the hold as recorded ('failed' reads as its last step)
--   payee:       while a hire waits for payment: ready | checking | missing (the worker's UPI or bank)
--   by_invite:   true while the accepted invite's payment is still being collected (nothing more to pay)
--   worker_left: the customer had paid and the worker then left (customer only)
--   round:       the customer's live invite round on an open task: awaiting_payment | authorized
-- The hold picked: the live one, else the newest that was paid, else the newest.
--
-- Adds one function. Undo: supabase/undo/334_task_screens_truth.down.sql.

create or replace function public.my_task_money(p_task_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
  select coalesce(jsonb_object_agg(t.id, jsonb_build_object(
      'status', case when h.status = 'failed' then h.failed_from else h.status end,
      'paid_at', h.paid_at,
      'charged_minor', h.charged_minor,
      'worker_share_minor', h.worker_share_minor,
      'release_minor', h.release_minor,
      'refund_minor', h.refund_minor,
      'payee', case when h.status = 'awaiting_payment' then
                 case when private.payee_ready(h.worker_id) then 'ready'
                      when exists (select 1 from public.payout_accounts a
                                    where a.user_id = h.worker_id and a.status = 'pending') then 'checking'
                      else 'missing' end
               end,
      'by_invite', h.status = 'awaiting_payment'
                   and exists (select 1 from public.task_funds f where f.task_id = t.id and f.hold_id = h.id),
      'worker_left', h.paid_at is not null and t.funded_at is null and t.poster_id = (select auth.uid())
                     and exists (select 1 from public.cancellations_log c
                                  where c.task_id = t.id and c.cancelled_by::text = 'worker'),
      'round', r.status)), '{}'::jsonb)
    from public.tasks t
    left join lateral (
      select x.* from public.task_holds x
       where x.task_id = t.id and (x.poster_id = (select auth.uid()) or x.worker_id = (select auth.uid()))
       order by (x.status in ('awaiting_payment', 'held')) desc, (x.paid_at is not null) desc, x.created_at desc
       limit 1) h on true
    left join lateral (
      select f.status from public.task_funds f
       where f.task_id = t.id and t.poster_id = (select auth.uid()) and t.status = 'OPEN'
         and f.status in ('awaiting_payment', 'authorized')
       limit 1) r on true
   where (select auth.uid()) is not null
     and t.id = any(p_task_ids[1:1000])
     and (h.id is not null or r.status is not null);
$$;
revoke all on function public.my_task_money(uuid[]) from public, anon;
grant execute on function public.my_task_money(uuid[]) to authenticated;
