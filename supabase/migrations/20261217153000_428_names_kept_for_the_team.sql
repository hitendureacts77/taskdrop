-- 428: names that look like the TaskDrop team are kept for the team.
--
--   1. private.staff_like_name says whether a name or username reads as TaskDrop, its support or an admin: also when it
--      is spaced out, written with digits or look-alike letters, or in Hindi. Ordinary names are not touched (Padmini,
--      Prasad Mina, a Badminton coach; see the test).
--   2. Nobody can save such a display name or username, except staff (the admin role). An account that arrives with one
--      (from Google, or the first part of an email) starts as "New user".
--   3. Notices that start with a person's name use the first name (private.who), never one of these.
--   4. Accounts that have such a name today become "New user"; such a username is freed and the app asks for a new one.
--      Each person is told.
--
-- From 128: private.who. From 230: private.notify_helper_once. From 409: public.username_taken.
-- Forward-only, safe to run twice. supabase/tests/names_kept_for_the_team_428.test.sql.

create or replace function private.staff_like_name(p_name text)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v       text;
  v_try   text;
  v_w     text;
  v_words text[];
  v_all   text;
  v_plain boolean;
begin
  if p_name is null or btrim(p_name) = '' then return false; end if;
  -- One spelling for styled letters (full width, bold), and no accents or invisible characters.
  v := regexp_replace(normalize(p_name, NFKD), '[\u00AD\u0300-\u036F\u200B-\u200F\u2028-\u202E\u2060-\u2064\uFEFF]', '', 'g');

  if regexp_replace(v, '[^\u0900-\u097F]', '', 'g') ~ '(एडमिन|एडमीन|ऐडमिन|सपोर्ट|टास्कड्रॉप|टास्कड्राप|हेल्पलाइन|हेल्पडेस्क|कस्टमरकेयर)' then
    return true;
  end if;

  -- Cyrillic and Greek letters that look like Latin ones.
  v := translate(lower(v),
    'аеорсухіѕԁкмтјАЕОРСУХІЅКМТЈαορτικνυεΑΟΡΤΙΚΝΥΕΜı',
    'aeopcyxisdkmtjaeopcyxiskmtjaoptiknueaoptiknuemi');

  -- Twice: digits and signs read as letters (4dm1n), then left out (admin 24).
  foreach v_try in array array[translate(v, '013457@$!|', 'oieastasii'), regexp_replace(v, '[0-9]+', '', 'g')] loop
    v_try := btrim(regexp_replace(v_try, '[^a-z]+', ' ', 'g'));
    v_try := regexp_replace(v_try, '\m([a-z]) (?=[a-z]\M)', '\1', 'g'); -- s u p p o r t
    continue when v_try = '';
    v_words := string_to_array(v_try, ' ');
    v_all := array_to_string(v_words, '');

    -- Words that mean the team wherever they stand, also across spaces.
    if v_all ~ 'support'
       or regexp_replace(v_all, '(.)\1+', '\1', 'g')
            ~ '(taskdrop|moderator|adm[il]n[il]strat|he[il]pdesk|he[il]p[il]ine|customercare|customerservice)'
       or v_all ~ '^adm[il]n$' then
      return true;
    end if;

    v_plain := true; -- nothing but general words such as "Official Payments Team"
    foreach v_w in array v_words loop
      v_w := regexp_replace(v_w, '(.)\1+', '\1', 'g');
      if v_w ~ '^suport'
         -- "admin", but not inside a name: Padmini, Padmin, Badminton.
         or v_w ~ '^adm[il]n(?!d[aei]r)'
         or (v_w ~ 'adm[il]n$' and v_w !~ '[pb]adm[il]n$')
         or v_w ~ '(super|task|td|the|site|sys|web|main|head|real|oficial|team|help|care)adm[il]n' then
        return true;
      end if;
      if not (v_w = any (array['team', 'staf', 'oficial', 'help', 'system', 'security', 'safety', 'trust', 'fraud',
                               'biling', 'payment', 'payments', 'payout', 'payouts', 'walet', 'refund', 'refunds',
                               'legal', 'rot', 'mod', 'mods', 'service', 'services', 'care', 'desk', 'verification',
                               'verified', 'acount', 'acounts', 'notice', 'alert', 'alerts', 'department', 'center',
                               'centre', 'the', 'your', 'our', 'and'])) then
        v_plain := false;
      end if;
    end loop;
    if v_plain then return true; end if;
  end loop;
  return false;
end;
$$;
revoke all on function private.staff_like_name(text) from public, anon, authenticated;
comment on function private.staff_like_name(text) is
  '428: does this name or username read as TaskDrop, its support or an admin? The one place this is decided.';

create or replace function private.guard_team_names()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name boolean;
  v_user boolean;
begin
  if tg_op = 'INSERT' then
    -- A sign-up is never stopped by its name: the person picks one in setup.
    if private.staff_like_name(new.display_name) then new.display_name := 'New user'; end if;
    if private.staff_like_name(new.username) then new.username := null; end if;
    return new;
  end if;

  v_name := new.display_name is distinct from old.display_name and private.staff_like_name(new.display_name);
  v_user := new.username is distinct from old.username and private.staff_like_name(new.username);
  if not (v_name or v_user)
     or auth.uid() is null -- our own server or a migration, not a person
     or exists (select 1 from public.user_roles r where r.user_id = new.id and r.role = 'admin') then
    return new;
  end if;
  if v_name then
    raise exception 'That name looks like the TaskDrop team. Please use your own name.';
  end if;
  raise exception 'That username looks like the TaskDrop team. Pick another.';
end;
$$;
revoke all on function private.guard_team_names() from public, anon, authenticated;

drop trigger if exists profiles_team_names on public.profiles;
create trigger profiles_team_names
  before insert or update of display_name, username on public.profiles
  for each row execute function private.guard_team_names();

-- ---- who a notice starts with --------------------------------------------------------------------

create or replace function private.who(p_user uuid, p_fallback text)
returns text
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select coalesce(
    (select s.f
       from (select split_part(btrim(p.display_name), ' ', 1) as f
               from public.profiles p
              where p.id = p_user and p.deleted_at is null) s
      where length(s.f) between 2 and 20
        and s.f !~ '[0-9@._:/]'
        and lower(s.f) not in ('new', 'deleted', 'tasker', 'guest', 'user')
        and not private.staff_like_name(s.f)), -- 428
    p_fallback)
$$;
revoke all on function private.who(uuid, text) from public;

create or replace function private.notify_helper_once(p_task uuid, p_worker uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.tasks;
  v_who  text;
  v_rows int;
begin
  select * into v_task from public.tasks where id = p_task;
  if v_task.id is null or not private.can_notify_helper(v_task.poster_id, p_worker) then
    return false;
  end if;
  insert into public.task_helper_notices (task_id, worker_id, poster_id)
  values (p_task, p_worker, v_task.poster_id)
  on conflict do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return false;
  end if;
  v_who := private.who(v_task.poster_id, 'A customer'); -- 428: the first name, as in every other notice
  perform private.notify(p_worker, 'task_shared',
    v_who || ' shared a task with you',
    '"' || left(v_task.title, 60) || '". It is open to everyone. Send an offer if you can help.',
    p_task);
  return true;
end;
$$;
revoke all on function private.notify_helper_once(uuid, uuid) from public, anon, authenticated;

create or replace function public.username_taken(p_username text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select auth.uid() is not null
     and (exists (select 1 from public.profiles p
                   where p.username = lower(btrim(p_username)) and p.id <> auth.uid())
          -- 428: a name kept for the team is never shown as free
          or (private.staff_like_name(p_username)
              and not exists (select 1 from public.user_roles r where r.user_id = auth.uid() and r.role = 'admin')));
$$;
revoke all on function public.username_taken(text) from public, anon;
grant execute on function public.username_taken(text) to authenticated;
comment on function public.username_taken(text) is
  'Is this username taken by someone else, or kept for the team (428)? Yes or no only, never whose it is.';

-- ---- names that exist today ----------------------------------------------------------------------

-- A second run finds nothing: the new values are ordinary.
with found as (
  select p.id, private.staff_like_name(p.display_name) as bad_name, private.staff_like_name(p.username) as bad_user
    from public.profiles p
   where p.deleted_at is null
     and not exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'admin')
), changed as (
  update public.profiles p
     set display_name = case when f.bad_name then 'New user' else p.display_name end,
         username     = case when f.bad_user then null else p.username end
    from found f
   where p.id = f.id and (f.bad_name or f.bad_user)
  returning p.id, f.bad_name, f.bad_user
)
select private.notify(c.id, 'announcement',
         case when c.bad_name then 'Please set your name again' else 'Please pick a new username' end,
         'Names that look like the TaskDrop team are kept for the team. '
           || case when c.bad_name and c.bad_user then 'Set your own name and username in your profile.'
                   when c.bad_name then 'Set your own name in your profile.'
                   else 'The app asks you for a new one.' end)
  from changed c;
