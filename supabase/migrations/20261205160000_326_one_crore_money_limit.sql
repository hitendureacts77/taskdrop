-- 326: one crore is the most a task can be (owner, 5 Dec 2026, task 1.31 row E).
--
-- "Currently there is no limit for the money. Take one crore as the limit." The app and the api already had a top
-- limit of ₹1,00,000 (B90, PRICE_LIMITS.MAX_MINOR = 10,000,000 paise), and the tables only a loose ₹10 crore sanity
-- check (migration 148). The limit is now ₹1,00,00,000 = 1,000,000,000 paise everywhere: packages/rules and
-- supabase/functions/_shared/rules.ts (PRICE_LIMITS.MAX_MINOR, a test keeps the two equal), and here.
--
-- Column types: every money column is bigint (checked on staging 5 Dec 2026), so a crore in paise (10^9, about half
-- of the int4 ceiling) and any sum of such amounts cannot overflow. Nothing is widened.
--
-- Additive only:
--   1. new CHECK constraints at one crore on the amounts a task or an offer carries: tasks.benchmark_minor (the
--      price, top-up included), tasks.locked_minor (the accepted offer), bids.price_minor (an offer),
--      task_holds.offer_minor and task_invites.offer_minor (Plan B). Added NOT VALID so an old row can never stop the
--      migration; every new or changed row is checked. Each is validated straight away when no old row breaks it.
--      (Staging has one old CANCELLED test task at ₹99,99,99,999 from a break-it pass, so the tasks price check stays
--      NOT VALID there; it still holds for every new or changed row.) The ₹10 crore checks of 148 stay; these are
--      tighter. What the poster is charged (offer + 3% fee) is derived from the offer and is not capped on its own.
--   2. private.bid_limits (288): an offer written straight to the table may be up to one crore (was ₹1,00,000).
--   3. public.raise_task_topup (194): a top-up may lift the price up to one crore (was ₹1,00,000).
-- Service listing prices, task budgets, offers, invites, Post again, templates, AI-written posts and Emergency all
-- land in these columns, so the checks cover them whatever door they came through.

alter table public.tasks
  add constraint tasks_benchmark_minor_max_crore check (benchmark_minor <= 1000000000) not valid;
alter table public.tasks
  add constraint tasks_locked_minor_max_crore check (locked_minor is null or locked_minor <= 1000000000) not valid;
alter table public.bids
  add constraint bids_price_minor_max_crore check (price_minor <= 1000000000) not valid;
alter table public.task_holds
  add constraint task_holds_offer_minor_max_crore check (offer_minor <= 1000000000) not valid;
alter table public.task_invites
  add constraint task_invites_offer_minor_max_crore check (offer_minor <= 1000000000) not valid;

do $$
begin
  if not exists (select 1 from public.tasks where benchmark_minor > 1000000000) then
    alter table public.tasks validate constraint tasks_benchmark_minor_max_crore;
  end if;
  if not exists (select 1 from public.tasks where locked_minor > 1000000000) then
    alter table public.tasks validate constraint tasks_locked_minor_max_crore;
  end if;
  if not exists (select 1 from public.bids where price_minor > 1000000000) then
    alter table public.bids validate constraint bids_price_minor_max_crore;
  end if;
  if not exists (select 1 from public.task_holds where offer_minor > 1000000000) then
    alter table public.task_holds validate constraint task_holds_offer_minor_max_crore;
  end if;
  if not exists (select 1 from public.task_invites where offer_minor > 1000000000) then
    alter table public.task_invites validate constraint task_invites_offer_minor_max_crore;
  end if;
end $$;

-- ---- 2. an offer written straight to the table (288) ---------------------------------------------
create or replace function private.bid_limits()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  if (tg_op = 'INSERT' or new.price_minor is distinct from old.price_minor)
     and (new.price_minor < 2000 or new.price_minor > 1000000000) then
    raise exception 'An offer must be between ₹20 and ₹1,00,00,000' using errcode = 'P0001';
  end if;
  if new.message is not null
     and (tg_op = 'INSERT' or new.message is distinct from old.message)
     and char_length(new.message) > 2000 then
    raise exception 'Keep the note to 2,000 characters' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function private.bid_limits() from public, anon, authenticated;

-- ---- 3. Top up on an open post (194), same body with the new limit ---------------------------------
create or replace function public.raise_task_topup(p_task_id uuid, p_pct integer)
returns table (id uuid, topup_pct smallint, benchmark_minor bigint)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_me    uuid := auth.uid();
  v_task  public.tasks%rowtype;
  v_slot  public.tasks%rowtype;
  v_crew  uuid;
  v_base  numeric;
  v_new   bigint;
begin
  if v_me is null then
    raise exception 'Not signed in' using errcode = 'P0001';
  end if;
  if p_pct is null or p_pct not in (2, 3, 5, 10, 15, 20, 25) then
    raise exception 'Pick one of the top-up steps' using errcode = 'P0001';
  end if;

  select * into v_task from public.tasks t
   where t.id = p_task_id and t.poster_id = v_me
   for update;
  if not found or v_task.kind <> 'request' or v_task.status <> 'OPEN' then
    raise exception 'This task can no longer be topped up' using errcode = 'P0001';
  end if;
  if p_pct <= v_task.topup_pct then
    raise exception 'Pick a bigger top-up than the % percent it already has', v_task.topup_pct using errcode = 'P0001';
  end if;

  v_crew := v_task.crew_id;
  -- Every slot of a crew gets the same raise; a single task is a crew of one.
  for v_slot in
    select * from public.tasks t
     where t.poster_id = v_me and t.status = 'OPEN' and t.kind = 'request'
       and (t.id = p_task_id or (v_crew is not null and t.crew_id = v_crew))
     order by t.crew_slot nulls first
     for update
  loop
    v_base := v_slot.benchmark_minor::numeric / (1 + v_slot.topup_pct / 100.0);
    v_new  := (round(v_base * (1 + p_pct / 100.0) / 100.0) * 100)::bigint;
    if v_new > 1000000000 then
      raise exception 'The most a task can be is ₹1,00,00,000 with the top-up. Pick a smaller top-up.' using errcode = 'P0001';
    end if;
    update public.tasks t
       set topup_pct = p_pct, benchmark_minor = greatest(v_new, v_slot.benchmark_minor)
     where t.id = v_slot.id;
  end loop;

  return query
    select t.id, t.topup_pct, t.benchmark_minor from public.tasks t where t.id = p_task_id;
end;
$$;

comment on function public.raise_task_topup(uuid, integer) is
  'Poster raises the top-up on their own OPEN request (and its open crew slots) to a bigger top-up step; benchmark_minor moves with it, never above one crore (326).';

revoke all on function public.raise_task_topup(uuid, integer) from public, anon;
grant execute on function public.raise_task_topup(uuid, integer) to authenticated;
