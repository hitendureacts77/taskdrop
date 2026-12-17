-- 434: four small limits.
--
--   1. Offers, invites and answers. Past a generous number a day the notice is still in the bell's list, but written
--      already read, so it does not push (the same rule as 420):
--        * quote (an offer sent, changed, or withdrawn and sent again): 5 a day per sender and task. Every sender has
--          their own count, so a real first offer is never quiet however many people offer;
--        * task_invite: 5 a day per task and person; question, to the person who asked: 6 a day per task.
--   2. AI helper: each extra model tried for one use counts in the day's total (take_ai_extra_call). A person's own
--      daily uses are not touched.
--   3. Uploads: the room for a registered file that has not arrived is kept for the 3 hours it may still arrive (416),
--      not 15 minutes. A file that has arrived counts at its real size, as before.
--   4. Skills: a name an older app build saved in a profile waits for staff (awaiting_review) and is no longer refused
--      to everyone; adding it in the app, with the api's checks, makes it live. A name staff hid stays refused.
--
-- Forward-only, safe to run twice. Data: only the new column, set on names hidden by a profile save that staff have
-- never touched. Undo: supabase/undo/434_small_limits.down.sql. Test: supabase/tests/small_limits_434.test.sql.

-- ---------------------------------------------------------------- 1. notices ---

-- One more counter name. Added to the list as it is, so a name another migration added stays.
do $$
declare
  v_def text := (select pg_get_constraintdef(oid) from pg_constraint
                  where conrelid = 'private.day_counts'::regclass and conname = 'day_counts_name_check');
begin
  if v_def is null or position('ARRAY[' in v_def) = 0 then
    raise exception '434: day_counts_name_check is not the list this migration expects: %', v_def;
  end if;
  if position('''offer_notice''' in v_def) = 0 then
    alter table private.day_counts drop constraint day_counts_name_check;
    execute 'alter table private.day_counts add constraint day_counts_name_check '
      || replace(v_def, 'ARRAY[', 'ARRAY[''offer_notice''::text, ');
  end if;
end;
$$;

-- From 420, with invites and answers.
create or replace function private.notice_too_often(p_user uuid, p_task uuid, p_kind text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_task is null or p_user is null then false
    when p_kind = 'message' then
      (select count(*) >= 150 or count(*) filter (where n.created_at > now() - interval '1 hour') >= 30
         from public.notifications n
        where n.task_id = p_task and n.user_id = p_user and n.kind = p_kind
          and n.created_at > now() - interval '24 hours')
    when p_kind in ('date_changed', 'more_time', 'picked', 'hire_dropped', 'task_invite') then -- 434: task_invite
      (select count(*) >= 5
         from public.notifications n
        where n.task_id = p_task and n.user_id = p_user and n.kind = p_kind
          and n.created_at > now() - interval '24 hours')
    -- 434: the answers to one person's questions (three a task, 140). Questions to the poster come from many people
    -- and already have that limit, so they are never quiet.
    when p_kind = 'question' then
      not exists (select 1 from public.tasks t where t.id = p_task and t.poster_id = p_user)
      and (select count(*) >= 6
             from public.notifications n
            where n.task_id = p_task and n.user_id = p_user and n.kind = p_kind
              and n.created_at > now() - interval '24 hours')
    else false
  end;
$$;
revoke all on function private.notice_too_often(uuid, uuid, text) from public, anon, authenticated;

-- From 420, with offers counted per sender.
create or replace function private.notification_quiet_repeats()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.read_at is not null then return new; end if;
  if new.kind = 'quote' then
    -- 434: offers on one task come from many people, so each sender has their own count: a first offer is always new.
    -- A notice the system wrote (no signed-in sender) is not counted.
    if new.task_id is not null and auth.uid() is not null
       and private.day_count_take('offer_notice', private.sms_today(), new.task_id::text || ':' || auth.uid()::text, 5) is null then
      new.read_at := now();
    end if;
  elsif private.notice_too_often(new.user_id, new.task_id, new.kind) then
    new.read_at := now();
  end if;
  return new;
exception when others then
  return new;  -- a limit must never lose the notice
end;
$$;
revoke all on function private.notification_quiet_repeats() from public, anon, authenticated;

-- ---------------------------------------------------------- 2. the AI helper ---

-- Asked before every provider call after the first of one use. False: today's total is used up, so no call is made.
-- The owner's alert comes from the next take_ai_use, as for any other call.
create or replace function public.take_ai_extra_call()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_service_caller();
  return private.day_count_take('ai_total', private.sms_today(), '', private.ai_total_cap()) is not null;
end;
$$;
revoke all on function public.take_ai_extra_call() from public, anon, authenticated;
grant execute on function public.take_ai_extra_call() to service_role;
comment on function public.take_ai_extra_call() is
  '434: counts one more provider call of an AI use already taken (the next model on the list) in the day''s total only.';

-- ---------------------------------------------------------------- 3. uploads ---

-- From 152, with the room of a file that may still arrive kept for as long as it may.
create or replace function public.media_begin(
  p_id       uuid,
  p_provider text,
  p_purpose  text,
  p_kind     text,
  p_mime     text,
  p_path     text
) returns uuid
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $$
declare
  v_me    uuid := (select auth.uid());
  v_n     bigint;
  v_bytes numeric;
begin
  if v_me is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if p_provider = 'imagekit' then
    if p_kind <> 'image' or p_path !~ ('^/[a-z0-9_-]+/u/' || v_me::text || '/[A-Za-z0-9._-]+$') then
      raise exception 'Invalid upload' using errcode = '22023';
    end if;
  elsif p_provider = 'supabase' then
    if p_path not like v_me::text || '/%' or p_path like '%..%' then
      raise exception 'Invalid upload' using errcode = '22023';
    end if;
  else
    raise exception 'Invalid upload' using errcode = '22023';
  end if;

  -- A person with a hundred unfinished uploads is not taking photos.
  if p_provider = 'imagekit'
     and (select count(*) from public.media where owner = v_me and status = 'pending') >= 100 then
    raise exception 'Too many uploads in progress. Please try again in a little while.' using errcode = 'P0001';
  end if;

  -- Daily caps. A retried call for a path already registered is the same upload, not a new one.
  -- 434: only while it may still be uploaded (416); after that it is a new one, counted today.
  if not exists (select 1 from public.media where provider = p_provider and path = p_path
                    and greatest(created_at, updated_at) > now() - interval '3 hours') then
    perform pg_advisory_xact_lock(hashtextextended('media-day:' || v_me::text, 0));

    select count(*),
           coalesce(sum(coalesce(
             m.bytes,
             (select nullif(o.metadata ->> 'size', '')::numeric
                from storage.objects o where o.bucket_id = 'task-media' and o.name = m.path limit 1),
             -- 434: a file for our own store may arrive for 3 hours (upload_is_registered, 416), so its room is kept
             -- that long. A picture's address works for 5 minutes (imagekit.ts), so that stays at 15.
             case when case when m.provider = 'supabase'
                            then greatest(m.created_at, m.updated_at) > now() - interval '3 hours'
                            else m.created_at > now() - interval '15 minutes' end
                  then (case m.kind when 'image' then 15 else 50 end) * 1048576
                  else 0 end)), 0)
      into v_n, v_bytes
      from public.media m
     where m.owner = v_me and m.created_at > now() - interval '1 day';

    if v_n >= private.setting_num('media_uploads_day', 300) then
      raise exception 'You have reached today''s upload limit. Please try again tomorrow.' using errcode = 'P0001';
    end if;
    if v_bytes + (case p_kind when 'image' then 15 else 50 end) * 1048576 > private.setting_num('media_bytes_day', 524288000) then
      raise exception 'You have uploaded a lot of files today. Please try again tomorrow.' using errcode = 'P0001';
    end if;
  end if;

  insert into public.media as m (id, owner, provider, path, purpose, kind, mime, status, attached_at)
  values (
    p_id, v_me, p_provider, p_path, p_purpose, p_kind, nullif(left(p_mime, 100), ''),
    case when p_provider = 'supabase' then 'attached' else 'pending' end,
    case when p_provider = 'supabase' then now() end
  )
  on conflict (provider, path) do update   -- a retried call with the same path
    set updated_at = now(),
        created_at = case when greatest(m.created_at, m.updated_at) > now() - interval '3 hours' then m.created_at else now() end -- 434
  returning m.id into p_id;
  return p_id;
end;
$$;
revoke all on function public.media_begin(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.media_begin(uuid, text, text, text, text, text) to authenticated;

-- ----------------------------------------------------------------- 4. skills ---

alter table public.catalog_terms add column if not exists awaiting_review boolean not null default false;
comment on column public.catalog_terms.awaiting_review is
  '434: hidden only because a profile save brought the name in; staff have not decided. Not refused to people who type it.';

-- Names hidden by a profile save and never touched since. Every staff action (hide, rename) moves updated_at.
update public.catalog_terms set awaiting_review = true
 where status = 'hidden' and source = 'user' and updated_at = created_at and not awaiting_review;

-- From 226.
create or replace function private.catalog_check_core(p_kind text, p_text text, p_embedding text, p_min_meaning real)
returns jsonb
language plpgsql
stable
set search_path = 'public', 'extensions', 'pg_temp'
as $fn$
declare
  v_label text := btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g'));
  v_norm text := private.catalog_norm(v_label);
  v_problem text := private.catalog_problem(v_label);
  v_term public.catalog_terms;
  v_id uuid;
  v_sim real;
  v_emb extensions.vector(384);
begin
  if p_kind not in ('skill', 'category') then raise exception 'Unknown kind'; end if;
  if v_problem is not null then
    return jsonb_build_object('result', 'refused', 'reason', v_problem);
  end if;

  -- 1. The same name (any capitals, plural or "&"), or a name an admin merged away.
  -- 434: a name that only waits for staff is passed over, as if nobody had typed it yet.
  select * into v_term from public.catalog_terms t
   where t.kind = p_kind and t.norm_key = v_norm and not (t.status = 'hidden' and t.awaiting_review);
  if found then
    if v_term.status = 'merged' and v_term.merged_into is not null then
      v_id := v_term.merged_into;
      if (select status from public.catalog_terms where id = v_id) <> 'live' then
        return jsonb_build_object('result', 'refused', 'reason', 'hidden');
      end if;
      return jsonb_build_object('result', 'covered', 'via', 'phrase', 'canForce', false,
        'term', private.catalog_term_json(v_id, private.catalog_uses_of(p_kind, v_id)));
    end if;
    if v_term.status <> 'live' then
      return jsonb_build_object('result', 'refused', 'reason', 'hidden');
    end if;
    return jsonb_build_object('result', 'exact',
      'term', private.catalog_term_json(v_term.id, private.catalog_uses_of(p_kind, v_term.id)));
  end if;

  -- 2. A phrase that means an existing term ("teaching maths" -> Tutoring).
  select ph.term_id into v_id
    from public.catalog_phrases ph join public.catalog_terms t on t.id = ph.term_id
   where ph.kind = p_kind and ph.norm_key = v_norm and t.status = 'live';
  if v_id is not null then
    return jsonb_build_object('result', 'covered', 'via', 'phrase', 'canForce', false,
      'term', private.catalog_term_json(v_id, private.catalog_uses_of(p_kind, v_id)));
  end if;

  -- 3. A small spelling slip ("Mehndi" / "Mehendi"). The length rule stops "Aquarium cleaning" matching "Cleaning".
  select x.term_id, x.sim into v_id, v_sim
    from (
      select t.id as term_id, similarity(t.norm_key, v_norm) as sim, t.norm_key as k
        from public.catalog_terms t where t.kind = p_kind and t.status = 'live'
      union all
      select ph.term_id, similarity(ph.norm_key, v_norm), ph.norm_key
        from public.catalog_phrases ph join public.catalog_terms t on t.id = ph.term_id
       where ph.kind = p_kind and t.status = 'live'
    ) x
   where x.sim >= 0.5 and abs(length(x.k) - length(v_norm)) <= greatest(2, length(v_norm) / 4)
   order by x.sim desc
   limit 1;
  if v_id is not null then
    return jsonb_build_object('result', 'covered', 'via', 'spelling', 'canForce', true,
      'term', private.catalog_term_json(v_id, private.catalog_uses_of(p_kind, v_id)));
  end if;

  -- 4. The same meaning, when the api could embed the text (gte-small, cosine similarity).
  if p_embedding is not null then
    v_emb := p_embedding::extensions.vector(384);
    select t.id, (1 - (t.embedding <=> v_emb))::real into v_id, v_sim
      from public.catalog_terms t
     where t.kind = p_kind and t.status = 'live' and t.embedding is not null
     order by t.embedding <=> v_emb
     limit 1;
    if v_id is not null and v_sim >= coalesce(p_min_meaning, 0.88) then
      return jsonb_build_object('result', 'covered', 'via', 'meaning', 'canForce', true, 'score', round(v_sim::numeric, 3),
        'term', private.catalog_term_json(v_id, private.catalog_uses_of(p_kind, v_id)));
    end if;
  end if;

  return jsonb_build_object('result', 'new', 'label', v_label);
end;
$fn$;
revoke all on function private.catalog_check_core(text, text, text, real) from public, anon, authenticated;

-- From 228.
create or replace function public.catalog_add_for(p_user uuid, p_kind text, p_text text, p_embedding text default null,
                                                  p_force boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = 'public', 'extensions', 'pg_temp'
as $fn$
declare
  v_min real := private.catalog_min_meaning();
  v_check jsonb;
  v_label text := btrim(regexp_replace(left(coalesce(p_text, ''), 60), '\s+', ' ', 'g'));
  v_id uuid;
begin
  perform private.assert_service_caller();
  if p_user is null or not exists (select 1 from public.profiles p where p.id = p_user and p.deleted_at is null) then
    raise exception 'Sign in first';
  end if;
  v_check := private.catalog_check_core(p_kind, v_label, p_embedding, v_min);
  if v_check ->> 'result' in ('refused', 'exact') then return v_check; end if;
  if v_check ->> 'result' = 'covered' and not (coalesce(p_force, false) and (v_check ->> 'canForce')::boolean) then
    return v_check;
  end if;

  -- One add at a time per person, so two quick taps cannot both slip under the cap.
  perform pg_advisory_xact_lock(hashtextextended('catalog_add:' || p_user::text, 0));
  if (select count(*) from public.catalog_terms where created_by = p_user and created_at > now() - interval '24 hours') >= 10 then
    raise exception 'catalog_daily_limit';
  end if;

  -- First letter capital, the rest as typed ("aquarium cleaning" -> "Aquarium cleaning").
  v_label := upper(left(v_label, 1)) || substr(v_label, 2);
  insert into public.catalog_terms as t (kind, label, norm_key, source, created_by, embedding)
  values (p_kind, v_label, private.catalog_norm(v_label), 'user', p_user,
          case when p_embedding is null then null else p_embedding::extensions.vector(384) end)
  on conflict (kind, norm_key) do update
    -- 434: a name that only waited for staff (an older app build saved it) goes live now that it came through the api's
    -- checks. It counts as this person's, today. A name staff hid is never touched.
    set status = 'live', awaiting_review = false, label = excluded.label, embedding = excluded.embedding,
        created_by = excluded.created_by, created_at = now(), updated_at = now()
    where t.status = 'hidden' and t.awaiting_review
  returning t.id into v_id;
  if v_id is null then
    -- Someone added the same name a moment ago: use theirs.
    return private.catalog_check_core(p_kind, v_label, null, v_min);
  end if;
  return jsonb_build_object('result', 'added', 'term', private.catalog_term_json(v_id, 0));
end;
$fn$;
revoke all on function public.catalog_add_for(uuid, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.catalog_add_for(uuid, text, text, text, boolean) to service_role;

-- From 228.
create or replace function private.catalog_register_skills()
returns trigger
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  s text;
  v_label text;
  v_norm text;
  v_made int;
begin
  select count(*) into v_made
    from public.catalog_terms where created_by = new.id and created_at > now() - interval '24 hours';
  foreach s in array coalesce(new.skills, '{}') loop
    exit when v_made >= 10;
    v_label := btrim(regexp_replace(left(coalesce(s, ''), 40), '\s+', ' ', 'g'));
    v_norm := private.catalog_norm(v_label);
    continue when v_norm = '' or char_length(v_label) < 2;
    continue when private.catalog_resolve('skill', v_norm) is not null;
    insert into public.catalog_terms (kind, label, norm_key, source, status, awaiting_review, created_by)
    values ('skill', v_label, v_norm, 'user', 'hidden', true, new.id) -- 434: awaiting_review
    on conflict (kind, norm_key) do nothing;
    if found then v_made := v_made + 1; end if;
  end loop;
  return null;
end;
$fn$;
revoke all on function private.catalog_register_skills() from public;

-- From 226.
create or replace function public.admin_catalog_set_hidden(p_id uuid, p_hidden boolean)
returns void
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_term public.catalog_terms;
begin
  perform private.require_people_staff();
  select * into v_term from public.catalog_terms where id = p_id and status <> 'merged' for update;
  if not found then raise exception 'That skill no longer exists'; end if;
  if v_term.source = 'builtin' and p_hidden then raise exception 'A built-in one can''t be hidden. Rename it instead.'; end if;
  update public.catalog_terms set status = case when p_hidden then 'hidden' else 'live' end,
         awaiting_review = false, -- 434: staff have decided
         updated_at = now() where id = p_id;
  perform public.admin_log_event(case when p_hidden then 'catalog.hide' else 'catalog.unhide' end, p_id::text, v_term.label);
end;
$fn$;
revoke all on function public.admin_catalog_set_hidden(uuid, boolean) from public, anon;
grant execute on function public.admin_catalog_set_hidden(uuid, boolean) to authenticated;
