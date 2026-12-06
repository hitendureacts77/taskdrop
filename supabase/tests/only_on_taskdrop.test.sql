-- "Only on TaskDrop" is a kind, not a flag (migration 321; owner, 3 Dec 2026: Unique, option 2).
--
--   * the badge (tasks.only_on_taskdrop) is worked out by the database: from idea_kind, or a City Hunt;
--   * nobody can write the badge, a poster cannot change the kind after posting, and a listing is never one;
--   * the flag keeps urgent or emergency only: a post that still says 'unique' gets 'none';
--   * the badge sits beside Urgent (both on one task).
--
-- One transaction, rolled back, so no rows are left behind.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/only_on_taskdrop.test.sql

begin;

-- Hunts run on the wallet flow only (migration 333); around_task_logic_333.test.sql checks the pay per task side.
update public.settings set value = to_jsonb('wallet'::text) where key = 'money_flow';

create or replace function pg_temp.as_user(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_task   uuid;
  v_plain  uuid;
  v_row    public.tasks;
  v_failed boolean;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_poster, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'onlytd+' || v_poster || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_poster, 'Asha Rao') on conflict (id) do nothing;

  -- The badge follows the kind, beside Urgent.
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, flag, idea_kind)
  values (v_poster, 'services', 'Which of these two sofas?', 50000, 60, 'urgent', 'opinions')
  returning id into v_task;
  select * into v_row from public.tasks where id = v_task;
  if v_row.only_on_taskdrop is not true or v_row.flag <> 'urgent' then
    raise exception 'FAIL: an opinions post is Only on TaskDrop and keeps Urgent, got % / %', v_row.only_on_taskdrop, v_row.flag;
  end if;

  -- A plain post has no badge; a post that still says 'unique' gets 'none' and no badge.
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, flag)
  values (v_poster, 'services', 'Fix a leaking tap', 50000, 60, 'unique')
  returning id into v_plain;
  select * into v_row from public.tasks where id = v_plain;
  if v_row.only_on_taskdrop is not false or v_row.flag <> 'none' then
    raise exception 'FAIL: Unique is no longer a flag or a badge on its own, got % / %', v_row.only_on_taskdrop, v_row.flag;
  end if;
  update public.tasks set flag = 'unique' where id = v_plain;
  if (select flag from public.tasks where id = v_plain) <> 'none' then
    raise exception 'FAIL: an update cannot set the old Unique flag either';
  end if;

  -- A City Hunt is one without a kind.
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, hunt_window, hunt_needs)
  values (v_poster, 'services', 'Find Lantus pens in stock', 50000, 120, '2h', array['photo'])
  returning * into v_row;
  if v_row.only_on_taskdrop is not true or v_row.idea_kind is not null then
    raise exception 'FAIL: a City Hunt is Only on TaskDrop by itself, got %', v_row.only_on_taskdrop;
  end if;

  -- The kind is fixed once posted, for any writer.
  update public.tasks set idea_kind = 'price_check' where id = v_plain;
  update public.tasks set idea_kind = null where id = v_task;
  if (select idea_kind from public.tasks where id = v_plain) is not null
     or (select idea_kind from public.tasks where id = v_task) <> 'opinions' then
    raise exception 'FAIL: the kind must not change after posting';
  end if;

  -- Nobody writes the badge.
  v_failed := false;
  begin
    update public.tasks set only_on_taskdrop = true where id = v_plain;
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: the badge must not be writable'; end if;

  -- Only the listed kinds, and never on a listing.
  v_failed := false;
  begin
    insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, idea_kind)
    values (v_poster, 'services', 'x', 50000, 60, 'anything');
  exception when check_violation then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: an unknown kind must be refused'; end if;
  v_failed := false;
  begin
    insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, idea_kind, kind)
    values (v_poster, 'services', 'Scooter repairs', 50000, 60, 'opinions', 'service');
  exception when check_violation then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: a service listing is never an Only on TaskDrop kind'; end if;

  -- The poster (as the app's api inserts) may name the kind, but may not write the badge or change the kind.
  perform pg_temp.as_user(v_poster);
  set local role authenticated;
  v_failed := false;
  begin
    update public.tasks set only_on_taskdrop = true where id = v_plain;
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: a person must not write the badge'; end if;
  v_failed := false;
  begin
    update public.tasks set idea_kind = 'idea' where id = v_plain;
  exception when insufficient_privilege then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: a person must not change the kind'; end if;
  reset role;
  perform set_config('request.jwt.claims', '', true);

  raise notice 'only_on_taskdrop: all checks passed';
end;
$$;

rollback;
