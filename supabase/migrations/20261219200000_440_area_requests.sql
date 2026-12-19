-- 440: "Request TaskDrop in your area", a form on the public website (plan task 4.3).
--   A visitor with no account says where they want TaskDrop and whether they want to hire, earn or both. No name, phone,
--   email or network address is kept, so there is nobody to look up and nothing to erase. Staff read the list in the
--   admin (Feedback board, Area requests); only the area-request function writes, through save_area_request.
-- Undo: supabase/undo/440_area_requests.down.sql

create table if not exists public.area_requests (
  id         uuid primary key default gen_random_uuid(),
  area       text not null,
  interest   text not null,
  created_at timestamptz not null default now(),
  constraint area_requests_interest_check check (interest in ('hire', 'earn', 'both')),
  -- An area name or a 6-digit PIN code: no phone number, email or markup fits. The function also refuses links.
  constraint area_requests_area_check check (
    char_length(area) between 2 and 80
    and area !~ '[<>@[:cntrl:]]'
    and char_length(regexp_replace(area, '[^0-9]', '', 'g')) <= 6
  )
);
create index if not exists area_requests_created_at_idx on public.area_requests (created_at desc, id);

alter table public.area_requests enable row level security;
revoke all on public.area_requests from public, anon, authenticated;
grant select on public.area_requests to authenticated;

drop policy if exists area_requests_admin_read on public.area_requests;
create policy area_requests_admin_read on public.area_requests
  for select to authenticated using ((select private.is_admin()));

-- Saves one request. False when the day is full: the function's own limits are per minute and hour, this one keeps a patient
-- script from filling the table.
create or replace function public.save_area_request(p_area text, p_interest text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_per_day constant integer := 1000;
begin
  if (select count(*) from public.area_requests r where r.created_at > now() - interval '1 day') >= c_per_day then
    return false;
  end if;
  insert into public.area_requests (area, interest)
  values (btrim(regexp_replace(p_area, '\s+', ' ', 'g')), p_interest);
  return true;
end;
$$;
revoke all on function public.save_area_request(text, text) from public, anon, authenticated;
grant execute on function public.save_area_request(text, text) to service_role;
