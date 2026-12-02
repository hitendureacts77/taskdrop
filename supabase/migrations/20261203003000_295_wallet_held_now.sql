-- 295: the Wallet shows what is held now (owner video notes, 1 Dec, rows H and I).
--
-- Hire: the card leads with only what Razorpay holds for the poster now, and the tasks it is for; the lifetime
-- "Paid for tasks" total leaves the card. Earn: the card shows what Razorpay holds for the worker and what is on
-- its way to the worker's bank. `my_money_ledger` already sums the held money, but it cannot list the held tasks,
-- and it counts an approved release ('release_asked') as still held, so the worker's two numbers would overlap.
--
-- This only ADDS keys to the reply of `my_money_ledger` (same name, same argument, same existing keys and values,
-- so older apps keep working):
--   held_count              poster holds now held (status 'held')
--   held_tasks              those holds, newest paid first (task, title, amount paid, paid at), at most 50
--   held_for_me_now_minor   worker share of holds still held (status 'held'): nothing asked of Razorpay yet
--   held_for_me_count       how many
--   on_way_minor            worker money Razorpay was asked to send or has just sent, see below
--   on_way_count            how many holds that is
--
-- "On its way to your bank". TaskDrop does not record when the money reaches the worker's bank: Razorpay Route
-- releases the transfer to the worker's linked account and pays it out on that account's settlement cycle (usually
-- within 2 working days), and no settlement-to-bank event is stored. So "on its way" is, from real states:
--   * approved, release asked of Razorpay and not yet confirmed ('release_asked'; the worker part of a
--     'split_asked' whose release has not been sent yet), plus
--   * released by Razorpay in the last 3 days ('released' / 'split' with settled_at in that window), the
--     settlement window in which the money is normally still travelling to the bank.
-- A refused release ('failed') is not counted: the team sorts it, and it is not on its way until retried.
--
-- Read only. No money moves, no new table, no grant change.

create or replace function public.my_money_ledger(p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_me uuid := auth.uid();
  -- How long a released transfer is shown as still travelling to the bank (see the header).
  v_bank_window constant interval := interval '3 days';
begin
  if v_me is null then raise exception 'Sign in first'; end if;
  return jsonb_build_object(
    'totals', (select jsonb_build_object(
        'paid_minor', coalesce(sum(l.amount_minor) filter (where l.kind = 'paid'), 0),
        'refunded_minor', coalesce(sum(l.amount_minor) filter (where l.kind = 'refunded'), 0),
        'released_minor', coalesce(sum(l.amount_minor) filter (where l.kind in ('released', 'fine_paid')), 0))
      from public.money_ledger l where l.user_id = v_me),
    'on_hold_for_me_minor', (select coalesce(sum(h.worker_share_minor), 0) from public.task_holds h
       where h.worker_id = v_me and h.status in ('held', 'release_asked')),
    'my_money_held_minor', (select coalesce(sum(h.charged_minor), 0) from public.task_holds h
       where h.poster_id = v_me and h.status = 'held'),
    'rows', coalesce((select jsonb_agg(r order by r.created_at desc) from (
        select l.kind, l.amount_minor, l.created_at, l.task_id, left(t.title, 80) as task_title
          from public.money_ledger l left join public.tasks t on t.id = l.task_id
         where l.user_id = v_me
         order by l.created_at desc
         limit greatest(1, least(coalesce(p_limit, 100), 300))) r), '[]'::jsonb),
    -- 295 additions ------------------------------------------------------------------------------------------
    'held_count', (select count(*) from public.task_holds h where h.poster_id = v_me and h.status = 'held'),
    'held_tasks', coalesce((select jsonb_agg(r order by r.paid_at desc nulls last) from (
        select h.task_id, left(t.title, 80) as task_title, h.charged_minor as amount_minor, h.paid_at
          from public.task_holds h left join public.tasks t on t.id = h.task_id
         where h.poster_id = v_me and h.status = 'held'
         order by h.paid_at desc nulls last
         limit 50) r), '[]'::jsonb),
    'held_for_me_now_minor', (select coalesce(sum(h.worker_share_minor), 0) from public.task_holds h
       where h.worker_id = v_me and h.status = 'held'),
    'held_for_me_count', (select count(*) from public.task_holds h where h.worker_id = v_me and h.status = 'held'),
    'on_way_minor', (select coalesce(sum(coalesce(h.release_minor, h.worker_share_minor)), 0) from public.task_holds h
       where h.worker_id = v_me
         and (h.status = 'release_asked'
              or (h.status = 'split_asked' and h.release_ref is null and coalesce(h.release_minor, 0) > 0)
              or (h.status in ('released', 'split') and coalesce(h.release_minor, 0) > 0
                  and h.settled_at >= now() - v_bank_window))),
    'on_way_count', (select count(*) from public.task_holds h
       where h.worker_id = v_me
         and (h.status = 'release_asked'
              or (h.status = 'split_asked' and h.release_ref is null and coalesce(h.release_minor, 0) > 0)
              or (h.status in ('released', 'split') and coalesce(h.release_minor, 0) > 0
                  and h.settled_at >= now() - v_bank_window))));
end;
$$;
revoke all on function public.my_money_ledger(integer) from public, anon;
grant execute on function public.my_money_ledger(integer) to authenticated;
