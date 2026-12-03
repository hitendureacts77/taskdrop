-- 315: server read speed (full app review 2026-11-30: F8, F9, F10, F18). Only adds; undo in supabase/undo/.

-- F18: the rate counter is thrown away within the hour (cron api-rate-prune), so it does not need the write-ahead
-- log. Unlogged: no WAL per request; a database crash empties it, which only restarts the current minute's count.
-- The limits, who may call the counter and its row rules are unchanged.
alter table private.api_rate set unlogged;

-- F8 / F9: the public profile cards of the people on some tasks, asked beside the task read instead of after it
-- (tasks.poster_id points at auth.users, so the API cannot embed the profile in the task read).
-- SECURITY INVOKER: the caller's own row rules and column rights decide, exactly as for the two reads it replaces.
-- A task or hold the caller may not see contributes nobody. The column list is the api's PROFILE_PUBLIC
-- (supabase/functions/api/columns.ts); columns.test.ts fails if the two differ.
create or replace function public.task_people(p_task_ids uuid[], p_workers boolean default false)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
    from (
      select
        p.id, p.display_name, p.avatar_url, p.skills, p.loc_lat, p.loc_lng, p.loc_label,
        p.poster_rating_avg, p.poster_rating_count, p.worker_rating_avg, p.worker_rating_count,
        p.created_at, p.updated_at, p.onboarded_at, p.username, p.bio, p.languages, p.intent,
        p.last_seen_at, p.live_until, p.worker_bio, p.worker_onboarded_at, p.deleted_at
      from public.profiles p
      where p.id in (
        select t.poster_id from public.tasks t where t.id = any (p_task_ids[1:500])
        union all
        select a.worker_id from public.assignments a where p_workers and a.task_id = any (p_task_ids[1:500])
      )
    ) x
$$;

revoke all on function public.task_people(uuid[], boolean) from public, anon;
grant execute on function public.task_people(uuid[], boolean) to authenticated, service_role;

-- F10: a signed-in place search spent two round trips on its two budgets. This takes both in one, with the same
-- two functions deciding: the 10-minute budget first, and the daily Google count only when it passed and Google
-- is about to be asked (p_daily). 'within' is take_places_quota's answer; 'daily' is take_places_daily's
-- ('ok', 'user_cap', 'total_cap'), 'error' when that count failed, or null when it was not asked.
create or replace function public.take_places_search(
  p_user           uuid,
  p_limit          integer,
  p_window_minutes integer,
  p_daily          boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_within boolean;
  v_daily  text;
begin
  v_within := public.take_places_quota(p_user, p_limit, p_window_minutes);
  if v_within is true and p_daily then
    begin
      v_daily := public.take_places_daily(p_user);
    exception when others then
      -- As before: a failed daily count keeps the budget spend and lets the free search answer.
      raise warning 'take_places_daily failed: %', sqlerrm;
      v_daily := 'error';
    end;
  end if;
  return jsonb_build_object('within', v_within, 'daily', v_daily);
end;
$$;

revoke all on function public.take_places_search(uuid, integer, integer, boolean) from public, anon, authenticated;
grant execute on function public.take_places_search(uuid, integer, integer, boolean) to service_role;
