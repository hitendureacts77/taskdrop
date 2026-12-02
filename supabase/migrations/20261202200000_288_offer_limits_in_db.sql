-- 288: an offer's price and note limits hold for a direct database write too (worker flow sweep, 2 Dec 2026).
--
-- Signed-in people may insert and edit their own row in public.bids straight through the database's REST door
-- (column grants, migrations 073 and 216). The ₹20 minimum, the ₹1,00,000 maximum and the 2,000-character note
-- were checked only in the api function (writes.ts placeBid / updateBid), so a direct write could send a ₹1 (or
-- 1 paisa) offer, or a 1 MB note; on an auto-hire task such an offer is at or under the price and hires at once.
-- The sweep did exactly this on staging. The same numbers now hold in the table (packages/rules PRICE_LIMITS,
-- supabase/functions/_shared/rules.ts; a test keeps those two equal).
--
-- Only a write made as the signed-in caller (role "authenticated") is checked. The SQL functions that write
-- offers themselves run as their owner and keep their own rules: the City Hunt accept (158) offers the reward
-- the poster set. Only new offers, and a price or note that changes, are checked; old rows are left as they are.
-- Hiding phone numbers and links in the note stays in the api function (lib/mask); see the sweep notes.
-- Adds a function and a trigger only.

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
     and (new.price_minor < 2000 or new.price_minor > 10000000) then
    raise exception 'An offer must be between ₹20 and ₹1,00,000' using errcode = 'P0001';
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

drop trigger if exists bids_limits on public.bids;
create trigger bids_limits
  before insert or update of price_minor, message on public.bids
  for each row execute function private.bid_limits();
