-- The own-skills "same meaning" threshold tuned on staging data (migration 263, plan 1.19 row T).
--
-- Staging, 29 Nov: different terms reached at most 0.887 cosine, the same name with a different tail at least 0.902.
-- At the new default 0.90 the first must count as new and the second as already covered.
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/catalog_meaning_threshold.test.sql

begin;

-- A unit vector of 384 numbers along axis 1, with `p_tilt` along axis 2 (cosine with axis 1 = 1 / sqrt(1 + tilt^2)).
create or replace function pg_temp.vec(p_tilt real) returns text
language sql as $$
  select '[' || string_agg(case when i = 1 then (1 / sqrt(1 + p_tilt * p_tilt))::text
                                when i = 2 then (p_tilt / sqrt(1 + p_tilt * p_tilt))::text
                                else '0' end, ',' order by i) || ']'
    from generate_series(1, 384) i;
$$;

do $$
declare
  v_a uuid := gen_random_uuid();
  v_term uuid;
  r jsonb;
begin
  if private.catalog_min_meaning() <> 0.90::real then
    raise exception 'FAIL: threshold is %, expected 0.90', private.catalog_min_meaning();
  end if;
  if (select column_default from information_schema.columns
       where table_schema = 'private' and table_name = 'catalog_settings' and column_name = 'min_meaning') not like '0.9%' then
    raise exception 'FAIL: min_meaning default is not 0.90';
  end if;

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'skills263+' || v_a || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_a, 'Worker 263')
  on conflict (id) do update set display_name = excluded.display_name;

  insert into public.catalog_terms (kind, label, norm_key, source, created_by, embedding)
  values ('skill', 'Zzqv meaning 263', private.catalog_norm('Zzqv meaning 263'), 'user', v_a,
          pg_temp.vec(0)::extensions.vector(384))
  returning id into v_term;

  -- cosine ~0.887 (tilt 0.52): like "Content writing" vs "Web development", a different skill.
  r := public.catalog_check_for(v_a, 'skill', 'Pqxw different words', pg_temp.vec(0.52));
  if r ->> 'result' <> 'new' then raise exception 'FAIL: a 0.887 match was called covered: %', r; end if;

  -- cosine ~0.905 (tilt 0.47): like "Hovercraft tuning 1006" vs "... qnegh", the same skill.
  r := public.catalog_check_for(v_a, 'skill', 'Pqxw different words', pg_temp.vec(0.47));
  if r ->> 'result' <> 'covered' or r ->> 'via' <> 'meaning' or (r -> 'term' ->> 'id')::uuid <> v_term then
    raise exception 'FAIL: a 0.905 match was not called covered: %', r;
  end if;

  raise notice 'catalog_meaning_threshold: all checks passed';
end;
$$;

rollback;
