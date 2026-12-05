-- 321 — "Only on TaskDrop" is a kind of task, not a flag (owner, 3 Dec 2026: Unique, option 2).
--
-- A post had one flag: none, urgent, unique or (migration 267) emergency, picked by the poster. "Unique" fought
-- with "Urgent" for that one slot, and any poster could switch it on for any task. Option 2: no switch for the
-- poster. The tasks made from the "Only on TaskDrop" kinds on Home (Find it for me, Plan a big day, Many hands,
-- Get opinions, Price check, and the poster ideas) carry an "Only on TaskDrop" badge that the server works out:
--
--   idea_kind         which of those kinds the post started from; set once, when it is posted (never updated).
--   only_on_taskdrop  the badge: a generated column, so nobody can write it. A City Hunt (hunt_window) is one too,
--                     without needing idea_kind.
--
-- The flag keeps only urgent or emergency (emergency is its own flag, so it wins). A post that still sends
-- 'unique' (an older app) gets 'none'. Old rows keep whatever they had; the app no longer draws 'unique'.
-- Forward-only: adds two columns, one check, one trigger and a newer guest card.

alter table public.tasks
  add column if not exists idea_kind text;

alter table public.tasks drop constraint if exists tasks_idea_kind_valid;
alter table public.tasks
  add constraint tasks_idea_kind_valid check (
    idea_kind is null
    or (kind = 'request' and idea_kind in ('big_day', 'many_hands', 'opinions', 'price_check', 'idea'))
  );

alter table public.tasks
  add column if not exists only_on_taskdrop boolean
  generated always as (idea_kind is not null or hunt_window is not null) stored;

comment on column public.tasks.idea_kind is
  'The Only on TaskDrop kind a request was posted from (migration 321). Set when posted, never changed.';
comment on column public.tasks.only_on_taskdrop is
  'The Only on TaskDrop badge (migration 321): worked out by the server from idea_kind or a City Hunt; never written.';

-- The poster may say which kind they started from when posting (the api inserts as the poster). No update grant:
-- the kind is fixed once posted, and the badge itself is generated.
grant insert (idea_kind) on public.tasks to authenticated;

-- The flag keeps urgent or emergency only. The trigger also keeps idea_kind as it was on every update, for any
-- writer (a service-role path included).
create or replace function private.task_kind_not_flag()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.flag = 'unique' then
    new.flag := 'none';
  end if;
  if tg_op = 'UPDATE' then
    new.idea_kind := old.idea_kind;
  end if;
  return new;
end
$$;
revoke all on function private.task_kind_not_flag() from public, anon, authenticated;

drop trigger if exists tasks_kind_not_flag on public.tasks;
create trigger tasks_kind_not_flag
  before insert or update of flag, idea_kind on public.tasks
  for each row execute function private.task_kind_not_flag();

-- Guests see the badge too: the guest card (migration 285) plus the one new field.
create or replace function private.guest_task_json(t public.tasks)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', t.id,
    'poster_id', t.poster_id,
    'kind', t.kind,
    'pillar', t.pillar,
    'category', t.category,
    'skills', t.skills,
    'difficulty', t.difficulty,
    'title', t.title,
    'description', t.description,
    'benchmark_minor', t.benchmark_minor,
    'time_limit_minutes', t.time_limit_minutes,
    'flag', t.flag,
    'status', t.status,
    'assignment_mode', t.assignment_mode,
    'due_at', t.due_at,
    'media_kind', t.media_kind,
    'media_path', t.media_path,
    'media_seconds', t.media_seconds,
    'loc_lat', round(t.loc_lat::numeric, 2)::float8,
    'loc_lng', round(t.loc_lng::numeric, 2)::float8,
    'loc_label', private.guest_area_label(t.loc_label),
    'milestones', t.milestones,
    'topup_pct', t.topup_pct,
    'flash_until', t.flash_until,
    'live_answer', t.live_answer,
    'crew_id', t.crew_id,
    'crew_size', t.crew_size,
    'crew_slot', t.crew_slot,
    'repeat_every', t.repeat_every,
    'want_photos', t.want_photos,
    'photos_public', t.photos_public,
    'created_at', t.created_at,
    'updated_at', t.updated_at,
    'hunt_until', t.hunt_until,
    'hunt_window', t.hunt_window,
    'hunt_needs', t.hunt_needs,
    'price_unit', t.price_unit,
    'price_qty', t.price_qty,
    'only_on_taskdrop', t.only_on_taskdrop
  )
$$;
revoke all on function private.guest_task_json(public.tasks) from public, anon, authenticated;
