-- Deleting an account forgets the person's crew chat lines and private earning goals (migration 307).
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/deletion_forgets_crew_and_goals.test.sql

begin;

do $$
declare
  v_gone  uuid := gen_random_uuid();
  v_stay  uuid := gen_random_uuid();
  v_crew  uuid := gen_random_uuid();
  v_n     integer;
  v_prof  public.profiles;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'dfcg+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_gone), (v_stay)) as u(id);
  insert into public.profiles (id, display_name) values (v_gone, 'DFCG Gone'), (v_stay, 'DFCG Stay')
  on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_gone), (v_stay) on conflict (user_id) do nothing;

  update public.profiles set earn_goal = 'gig', weekly_goal_minor = 500000 where id in (v_gone, v_stay);
  insert into public.crew_messages (crew_id, sender_id, body) values
    (v_crew, v_gone, 'I will bring the ladder'),
    (v_crew, v_stay, 'Great, see you at 9');

  perform private.delete_account(v_gone);

  select * into v_prof from public.profiles where id = v_gone;
  if v_prof.deleted_at is null then
    raise exception 'FAIL: the account was not marked deleted';
  end if;
  if v_prof.earn_goal is not null or v_prof.weekly_goal_minor is not null then
    raise exception 'FAIL: a deleted account keeps its private earning goals';
  end if;
  select count(*) into v_n from public.crew_messages where sender_id = v_gone;
  if v_n <> 0 then
    raise exception 'FAIL: a deleted account keeps % crew chat line(s)', v_n;
  end if;

  -- Nobody else is touched.
  select * into v_prof from public.profiles where id = v_stay;
  if v_prof.earn_goal is distinct from 'gig' or v_prof.weekly_goal_minor is distinct from 500000 then
    raise exception 'FAIL: another person''s goals changed';
  end if;
  select count(*) into v_n from public.crew_messages where sender_id = v_stay;
  if v_n <> 1 then
    raise exception 'FAIL: another person''s crew message was removed';
  end if;

  -- An ordinary profile edit leaves the goals alone.
  update public.profiles set display_name = 'DFCG Stay 2' where id = v_stay;
  if (select earn_goal from public.profiles where id = v_stay) is distinct from 'gig' then
    raise exception 'FAIL: a normal profile edit cleared the earning goal';
  end if;

  raise notice 'PASS: deletion_forgets_crew_and_goals';
end;
$$;

rollback;
