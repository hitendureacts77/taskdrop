-- Undo 421: crew_overview as 407 left it. No data was changed by 421. Run by a person, in one transaction.
begin;

create or replace function public.crew_overview(p_crew uuid)
returns table (
  task_id uuid, slot smallint, size smallint, status public.task_status, title text,
  price_minor bigint, worker_id uuid, worker_name text, worker_avatar text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me     uuid := auth.uid();
  v_member boolean;
begin
  if v_me is null then
    raise exception 'Not signed in' using errcode = 'P0001';
  end if;
  v_member := private.is_crew_member(p_crew, v_me) or private.is_admin();
  if not v_member and not exists (select 1 from public.tasks t where t.crew_id = p_crew and t.status = 'OPEN'
                                        and not private.post_paused_for(t.id, t.poster_id, v_me)) then -- 407
    raise exception 'This crew is not available' using errcode = 'P0001';
  end if;
  return query
    select t.id, t.crew_slot, t.crew_size, t.status, t.title,
           coalesce(t.locked_minor, t.benchmark_minor)::bigint,
           case when v_member then a.worker_id end,
           case when v_member then p.display_name end,
           case when v_member then p.avatar_url end
      from public.tasks t
      left join public.assignments a on a.task_id = t.id and a.status in ('assigned', 'started', 'released')
      left join public.profiles p on p.id = a.worker_id
     where t.crew_id = p_crew
     order by t.crew_slot;
end;
$$;

commit;
