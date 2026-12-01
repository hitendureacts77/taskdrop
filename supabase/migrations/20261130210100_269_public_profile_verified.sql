-- 269: other people see the Verified badge (full app review I8).
--
-- The badge on a profile showed only to its owner, and meant "signed in by phone or
-- email", which is true for everybody. It now means something a visitor can trust,
-- and it reaches visitors through the profile read they already make.
--
-- public_profile_stats (latest 175) gains one boolean, `verified`: the person has an
-- active payout account at the payment company (Plan B, 195), which the payment
-- company opens only after checking their bank or UPI details. Nothing else is
-- exposed: no provider, method, hint or status note, only true or false. A deleted
-- account is never verified.
--
-- Copied from 175 with only that key added. Same signature, owner, security definer,
-- search_path and grants. Forward-only.

create or replace function public.public_profile_stats(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select jsonb_build_object(
    'jobsDone', (select count(*) from public.assignments a
                   join public.tasks t on t.id = a.task_id
                  where a.worker_id = p_user and a.status = 'released'
                    and t.status in ('COMPLETED', 'AUTO_COMPLETED')),
    'tasksPosted', (select count(*) from public.tasks t where t.poster_id = p_user),
    'tasksCompletedAsPoster', (select count(*) from public.tasks t
                                where t.poster_id = p_user
                                  and t.status in ('COMPLETED', 'AUTO_COMPLETED')),
    'verified', exists (select 1 from public.payout_accounts pa
                         where pa.user_id = p_user and pa.status = 'active')
                and not exists (select 1 from public.profiles pr
                                 where pr.id = p_user and pr.deleted_at is not null)
  )
$$;

revoke all on function public.public_profile_stats(uuid) from public, anon;
grant execute on function public.public_profile_stats(uuid) to authenticated;
