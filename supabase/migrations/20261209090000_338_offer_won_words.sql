-- 338 -- task 1.40 part B: "You won the offer!" (owner, 7 Dec 2026).
--
-- When a customer and a worker agree (the customer picks the worker's offer, auto-hire picks them, the worker
-- accepts a customer's invite, or a Hunt find is accepted) the worker's notice says so in one clear line:
--   title  "🎉 You won the offer!"            (a Hunt: "Your find was chosen!")
--   body   "<Customer> picked you for "<task>" at ₹<price>. <next step>"
-- The next step is the real state: add UPI or bank, waiting for the customer to pay, or paid so work can start.
--
-- How: one BEFORE INSERT trigger on public.notifications rewrites the words of the kinds that carry the win
-- ('picked', 'payee_needed', 'auto_locked' when it reaches the worker, 'hunt_accepted' while the find waits for
-- its payment). It never writes a second notice, so "exactly one notice per event" and the important-only rules
-- of 336 (private.notification_important / notice_closes / push groups) are untouched, and no function from 331-337
-- is redefined. It runs after 337's notifications_hunt_words (names sort that way) and before 336's
-- notifications_one_live. Wording must never stop a notice: any error leaves the notice as it was.
--
-- Forward-only. Undo: drop trigger notifications_offer_won_words on public.notifications.

create or replace function private.offer_won_words()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task   public.tasks;
  v_hunt   boolean;
  v_price  bigint;
  v_cust   text;
  v_step   text;
  v_fund   boolean;
begin
  select * into v_task from public.tasks where id = new.task_id;
  if not found or new.user_id = v_task.poster_id then return new; end if;
  v_hunt := v_task.hunt_window is not null;

  -- A Hunt find that was accepted and still waits for its payment is "chosen"; later notices (money on its way)
  -- keep their own words. Other kinds of a Hunt keep 337's words, except the one about UPI, which is the win itself.
  if new.kind = 'hunt_accepted' and not (v_task.status = 'LOCKED' and v_task.funded_at is null) then return new; end if;
  if v_hunt and new.kind not in ('hunt_accepted', 'payee_needed') then return new; end if;

  select coalesce(v_task.locked_minor, b.price_minor) into v_price
    from (select 1) x left join public.bids b on b.id = v_task.locked_bid_id;
  -- An accepted invite: the customer paid when they invited (the fund is 'authorized'; it turns 'capture_asked' later in
  -- plan_b_accept_invite), but the task is not funded until the capture lands. Not "waiting for the customer".
  select exists (select 1 from public.task_funds f where f.task_id = v_task.id and f.status in ('authorized', 'capture_asked')) into v_fund;
  v_cust := private.who(v_task.poster_id, 'The customer');
  v_step := case
    -- 'payee_needed' is only written when the worker has nowhere to be paid yet (282, 292).
    when new.kind = 'payee_needed' then 'Add your UPI or bank so they can pay you.'
    when v_task.funded_at is null and v_fund then 'Payment is being confirmed. You can start right after.'
    when v_task.funded_at is null then 'Waiting for the customer to pay.'
    else 'Paid. You can start now.'
  end;

  new.title := case when v_hunt then 'Your find was chosen!' else E'\U0001F389 You won the offer!' end;
  new.body := v_cust || case when v_hunt then ' chose your find for ' else ' picked you for ' end
    || private.label(v_task.title)
    || case when v_price is not null then ' at ' || private.rupees(v_price) else '' end
    || '. ' || v_step;
  return new;
exception when others then
  return new; -- wording must never stop a notice
end;
$$;
revoke all on function private.offer_won_words() from public, anon, authenticated;

drop trigger if exists notifications_offer_won_words on public.notifications;
create trigger notifications_offer_won_words
  before insert on public.notifications
  for each row
  when (new.task_id is not null and new.kind in ('picked', 'payee_needed', 'auto_locked', 'hunt_accepted'))
  execute function private.offer_won_words();

-- ----------------------------------------------------------------- my live invites --

-- The invites a customer has sent ME that are still waiting for my answer: the customer paid once (fund 'authorized'),
-- the first invited worker to accept gets the task. Only the caller's own rows: there is no way to name another worker.
-- Read by the api's listMyBids (part 'active') to mark those offers; My work and the Profile card show them.
create or replace function public.my_live_invites()
returns table (task_id uuid, offer_minor bigint, expires_at timestamptz)
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $fn$
  select i.task_id, i.offer_minor, f.expires_at
    from public.task_invites i
    join public.task_funds f on f.id = i.fund_id
   where i.worker_id = auth.uid()
     and i.status = 'invited'
     and f.status = 'authorized'
     and f.expires_at > now()
   order by f.expires_at;
$fn$;
revoke all on function public.my_live_invites() from public, anon;
grant execute on function public.my_live_invites() to authenticated;
