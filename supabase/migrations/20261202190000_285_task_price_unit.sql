-- 285: a request can be priced per hour, per day or per month (owner, 2 Dec 2026).
--
-- "In budget you can mention price per task, or per hour, or per day, or per month." The poster picks a unit
-- and says how many; the task's price (benchmark_minor) stays the TOTAL, rate x count, so offers, the money
-- held, auto-hire and every money rule keep working on the one figure they already use. The rate is never
-- stored: it is benchmark_minor / price_qty, shown to workers as "Rs 200/hr x 3 hrs".
--
-- Additive only (rule 2): two new columns with defaults that leave every existing task a whole-task price.
-- The api (createTask) checks the unit, the count and that the total is the rate times the count
-- (packages/rules priceUnitProblem); the table checks the unit and the count range, and a new request
-- inserted straight through PostgREST must be a whole rupee rate (crew slots split the total and are exempt).

alter table public.tasks add column if not exists price_unit text not null default 'task';
alter table public.tasks add column if not exists price_qty integer;

comment on column public.tasks.price_unit is
  'How the price is counted: task (the whole task, the default), hour, day or month. benchmark_minor is always the total.';
comment on column public.tasks.price_qty is
  'How many hours, days or months the total covers (null for a whole-task price). The rate is benchmark_minor / price_qty.';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tasks_price_unit_valid' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_price_unit_valid check (
      (price_unit = 'task' and price_qty is null)
      or (price_unit = 'hour' and coalesce(price_qty, 0) between 1 and 200)
      or (price_unit = 'day' and coalesce(price_qty, 0) between 1 and 90)
      or (price_unit = 'month' and coalesce(price_qty, 0) between 1 and 12)
    );
  end if;
end $$;

-- A new single (non-crew) task priced per unit has a whole-rupee rate. Only on insert: a later top-up raise
-- (raise_task_topup) may leave the total not an exact multiple, and the rate shown is then rounded.
create or replace function private.check_task_price_unit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.price_unit <> 'task' then
    if new.kind is distinct from 'request' then
      raise exception 'Only a request can be priced per hour, day or month' using errcode = '23514';
    end if;
    -- A missing or zero count is left to tasks_price_unit_valid (no division by zero here).
    if coalesce(new.crew_size, 1) <= 1 and coalesce(new.price_qty, 0) > 0
       and new.benchmark_minor % (new.price_qty * 100) <> 0 then
      raise exception 'The price must be a whole-rupee rate times the count' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.check_task_price_unit() from public, anon, authenticated;

drop trigger if exists tasks_price_unit_check on public.tasks;
create trigger tasks_price_unit_check
  before insert on public.tasks
  for each row execute function private.check_task_price_unit();

-- The poster chooses these when posting, like topup_pct (migration 134) and the Hunt fields (158).
grant insert (price_unit, price_qty) on public.tasks to authenticated;

-- ---- guests see how the price is counted, like the price itself --------------------------------
-- Migration 158's guest card (154's list plus the Hunt fields) plus price_unit and price_qty.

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
    'price_qty', t.price_qty
  )
$$;
revoke all on function private.guest_task_json(public.tasks) from public, anon, authenticated;
