-- 442: a stored record of each privacy choice, a copy of my own data, a nominee, and removing payout details.
--   1. consent_records: one row per yes, no or withdrawal, never changed or removed while the account row exists. A deleted
--      account keeps its rows (they hold no name or contact), so TaskDrop can still show what was agreed.
--   2. data_nominees: who may act for a person who dies or cannot act (DPDP Act, section 14). Goes with the account.
--   3. my_data_summary: everything the signed-in person gave, read by them only. Payout details come as the masked hint.
--   4. plan_b_remove_payee: removes a UPI ID or bank account, unless money or a paid task still needs it. Service only: the
--      money function checks for a fresh sign-in first, because adding new details afterwards would need none.
-- Undo: supabase/undo/442_privacy_choices.down.sql

create table if not exists public.consent_records (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  notice      text not null,
  version     text not null,
  choice      text not null,
  channel     text not null,
  app_version text,
  language    text not null default 'en',
  created_at  timestamptz not null default now(),
  constraint consent_records_notice_check check (notice in ('signup', 'terms', 'crash_reports', 'payout_details')),
  constraint consent_records_choice_check check (choice in ('agreed', 'refused', 'withdrawn')),
  constraint consent_records_channel_check check (channel in ('web', 'android', 'ios')),
  constraint consent_records_version_check check (version ~ '^[0-9A-Za-z._-]{1,20}$'),
  constraint consent_records_app_version_check check (app_version is null or char_length(app_version) <= 40),
  constraint consent_records_language_check check (language ~ '^[a-z]{2,3}$')
);
create index if not exists consent_records_user_idx on public.consent_records (user_id, notice, id desc);

alter table public.consent_records enable row level security;
revoke all on public.consent_records from public, anon, authenticated;
grant select on public.consent_records to authenticated;
drop policy if exists consent_records_own_read on public.consent_records;
create policy consent_records_own_read on public.consent_records
  for select to authenticated using (user_id = (select auth.uid()));

create table if not exists public.data_nominees (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  name       text not null,
  contact    text not null,
  relation   text,
  updated_at timestamptz not null default now(),
  constraint data_nominees_name_check check (char_length(name) between 2 and 80),
  constraint data_nominees_contact_check check (char_length(contact) between 5 and 120),
  constraint data_nominees_relation_check check (relation is null or char_length(relation) <= 40)
);
alter table public.data_nominees enable row level security;
revoke all on public.data_nominees from public, anon, authenticated;
grant select on public.data_nominees to authenticated;
drop policy if exists data_nominees_own_read on public.data_nominees;
create policy data_nominees_own_read on public.data_nominees
  for select to authenticated using (user_id = (select auth.uid()));

-- The latest answer to each notice: { "signup": { "version", "choice", "at" }, ... }.
create or replace function public.my_consents()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(c.notice, jsonb_build_object('version', c.version, 'choice', c.choice, 'at', c.created_at)), '{}'::jsonb)
    from (select distinct on (r.notice) r.notice, r.version, r.choice, r.created_at
            from public.consent_records r
           where r.user_id = auth.uid()
           order by r.notice, r.id desc) c;
$$;

-- Saves one answer for one or more notices shown together. The same answer again writes nothing.
create or replace function public.record_consent(
  p_notices text[], p_version text, p_choice text, p_channel text, p_app_version text default null, p_language text default 'en')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if coalesce(cardinality(p_notices), 0) not between 1 and 4 then raise exception 'Which notice is this for?'; end if;
  perform private.assert_account_open(v_me);
  -- One at a time per person, so two taps cannot both see "nothing saved yet".
  perform pg_advisory_xact_lock(hashtextextended('consent:' || v_me::text, 0));
  -- Nobody changes their mind this often: a script must not fill the table.
  if (select count(*) from public.consent_records r where r.user_id = v_me and r.created_at > now() - interval '1 day') >= 60 then
    raise exception 'Too many changes today. Please try again tomorrow.';
  end if;
  insert into public.consent_records (user_id, notice, version, choice, channel, app_version, language)
  select v_me, n.notice, p_version, p_choice, p_channel, nullif(btrim(p_app_version), ''), coalesce(p_language, 'en')
    from (select distinct unnest(p_notices) as notice) n
   where not exists (
     select 1
       from (select r.version, r.choice from public.consent_records r
              where r.user_id = v_me and r.notice = n.notice order by r.id desc limit 1) last
      where last.version = p_version and last.choice = p_choice);
  return public.my_consents();
end;
$$;

-- Saves the nominee; an empty name removes them.
create or replace function public.set_my_nominee(p_name text, p_contact text, p_relation text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform private.assert_account_open(v_me);
  if nullif(btrim(p_name), '') is null then
    delete from public.data_nominees where user_id = v_me;
    return;
  end if;
  insert into public.data_nominees as d (user_id, name, contact, relation, updated_at)
  values (v_me, btrim(p_name), btrim(p_contact), nullif(btrim(p_relation), ''), now())
  on conflict (user_id) do update
     set name = excluded.name, contact = excluded.contact, relation = excluded.relation, updated_at = now();
end;
$$;

-- What TaskDrop holds about the caller, for "Download my data". Only their own side: never the other person's words or details.
create or replace function public.my_data_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  return jsonb_build_object(
    'made_at', now(),
    'account', (select jsonb_build_object('id', u.id, 'phone', u.phone,
                         'email', case when u.email like '%.invalid' or u.email like '%@phone.%' then null else u.email end,
                         'created_at', u.created_at) from auth.users u where u.id = v_me),
    'birth_date', (select a.birth_date from public.age_checks a where a.user_id = v_me),
    'profile', (select jsonb_build_object('name', p.display_name, 'username', p.username, 'bio', p.bio, 'worker_bio', p.worker_bio,
                         'skills', p.skills, 'languages', p.languages, 'came_to', p.intent, 'area', p.loc_label, 'has_photo', p.avatar_url is not null,
                         'last_active', p.last_seen_at) from public.profiles p where p.id = v_me),
    'saved_location', (select jsonb_build_object('lat', l.loc_lat, 'lng', l.loc_lng, 'at', l.updated_at) from public.profile_private l where l.user_id = v_me),
    'tasks_posted', (select coalesce(jsonb_agg(x.j order by x.at desc), '[]'::jsonb) from (
        select t.created_at at, jsonb_build_object('title', t.title, 'description', t.description, 'status', t.status, 'area', t.loc_label,
               'address', tp.address, 'budget_paise', t.benchmark_minor, 'created_at', t.created_at) j
          from public.tasks t left join public.task_private tp on tp.task_id = t.id
         where t.poster_id = v_me order by t.created_at desc limit 2000) x),
    'offers_sent', (select coalesce(jsonb_agg(x.j order by x.at desc), '[]'::jsonb) from (
        select b.created_at at, jsonb_build_object('task_id', b.task_id, 'price_paise', b.price_minor, 'message', b.message, 'created_at', b.created_at) j
          from public.bids b where b.worker_id = v_me order by b.created_at desc limit 2000) x),
    'messages_sent', (select coalesce(jsonb_agg(x.j order by x.at desc), '[]'::jsonb) from (
        select m.created_at at, jsonb_build_object('task_id', m.task_id, 'text', m.body, 'created_at', m.created_at) j
          from public.messages m where m.sender_id = v_me order by m.created_at desc limit 5000) x),
    'proof_of_work', (select coalesce(jsonb_agg(x.j order by x.at desc), '[]'::jsonb) from (
        select p.created_at at, jsonb_build_object('task_id', p.task_id, 'summary', p.summary, 'created_at', p.created_at) j
          from public.task_proofs p where p.worker_id = v_me order by p.created_at desc limit 2000) x),
    'reviews_written', (select coalesce(jsonb_agg(jsonb_build_object('rating', r.rating, 'comment', r.comment, 'created_at', r.created_at) order by r.created_at desc), '[]'::jsonb)
                          from public.reviews r where r.author_id = v_me),
    'reviews_about_me', (select coalesce(jsonb_agg(jsonb_build_object('rating', r.rating, 'comment', r.comment, 'created_at', r.created_at) order by r.created_at desc), '[]'::jsonb)
                           from public.reviews r where r.subject_id = v_me and not private.review_is_hidden(r.id)),
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('task_id', h.task_id, 'charged_paise', h.charged_minor, 'refund_paise', h.refund_minor,
                         'status', h.status, 'reference', h.provider_payment_id, 'paid_at', h.paid_at) order by h.created_at desc), '[]'::jsonb)
                   from public.task_holds h where h.poster_id = v_me and h.paid_at is not null),
    'payouts', (select coalesce(jsonb_agg(jsonb_build_object('task_id', w.task_id, 'amount_paise', w.amount_minor, 'status', w.status,
                         'reference', w.utr, 'sent_at', w.sent_at) order by w.created_at desc), '[]'::jsonb)
                  from public.worker_payouts w where w.worker_id = v_me),
    'payout_details', (select jsonb_build_object('method', a.method, 'ends_in', a.method_hint, 'status', a.status) from public.payout_accounts a where a.user_id = v_me),
    'devices', (select coalesce(jsonb_agg(jsonb_build_object('platform', d.platform, 'app_version', d.app_version, 'os_version', d.os_version,
                         'install_id', d.install_id, 'last_seen_at', d.last_seen_at) order by d.last_seen_at desc), '[]'::jsonb)
                  from public.app_devices d where d.user_id = v_me),
    'help_requests', (select coalesce(jsonb_agg(jsonb_build_object('number', s.number, 'subject', s.subject, 'status', s.status, 'created_at', s.created_at) order by s.created_at desc), '[]'::jsonb)
                        from public.support_tickets s where s.user_id = v_me),
    'reports_made', (select coalesce(jsonb_agg(jsonb_build_object('about', r.target_type, 'reason', r.reason, 'status', r.status, 'created_at', r.created_at) order by r.created_at desc), '[]'::jsonb)
                       from public.reports r where r.reporter_id = v_me),
    'saved_tasks', (select count(*) from public.saved_tasks s where s.user_id = v_me),
    'people_blocked', (select count(*) from public.blocks b where b.blocker_id = v_me),
    'live_map_sharing', (select jsonb_build_object('on', m.share_live, 'agreed_at', m.consented_at, 'withdrawn_at', m.withdrawn_at) from public.map_sharing m where m.user_id = v_me),
    'choices', (select coalesce(jsonb_agg(jsonb_build_object('notice', c.notice, 'version', c.version, 'choice', c.choice, 'channel', c.channel, 'at', c.created_at) order by c.id desc), '[]'::jsonb)
                  from public.consent_records c where c.user_id = v_me),
    'nominee', (select jsonb_build_object('name', n.name, 'contact', n.contact, 'relation', n.relation) from public.data_nominees n where n.user_id = v_me)
  );
end;
$$;

revoke all on function public.my_consents() from public, anon;
revoke all on function public.record_consent(text[], text, text, text, text, text) from public, anon;
revoke all on function public.set_my_nominee(text, text, text) from public, anon;
revoke all on function public.my_data_summary() from public, anon;
grant execute on function public.my_consents() to authenticated;
grant execute on function public.record_consent(text[], text, text, text, text, text) to authenticated;
grant execute on function public.set_my_nominee(text, text, text) to authenticated;
grant execute on function public.my_data_summary() to authenticated;

-- A deleted account's nominee is another person's name and contact: it goes at once.
create or replace function private.forget_nominee_on_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.data_nominees where user_id = new.id;
  return null;
end;
$$;
revoke all on function private.forget_nominee_on_delete() from public, anon, authenticated;
drop trigger if exists profiles_forget_nominee on public.profiles;
create trigger profiles_forget_nominee
  after update of deleted_at on public.profiles
  for each row when (old.deleted_at is null and new.deleted_at is not null)
  execute function private.forget_nominee_on_delete();

-- Removes the caller's payout details. Returns null when done, else why not, in words for the person.
create or replace function public.plan_b_remove_payee(p_user uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_service();
  perform private.assert_account_open(p_user);
  -- The same row plan_b_save_destination and plan_b_claim_payout lock or read.
  perform 1 from private.payout_destinations where user_id = p_user for update;
  -- Holds first, payouts last: a release that lands in between turns a hold into a payout, and is then still seen.
  if exists (select 1 from public.task_holds h where h.worker_id = p_user and h.status not in ('released', 'refunded', 'split', 'expired'))
     or exists (select 1 from public.task_funds f where f.winner_id = p_user and f.status = 'capture_asked') then
    return 'You have a task with a payment in progress. You can remove your details once it is finished.';
  end if;
  if exists (select 1 from public.worker_payouts w where w.worker_id = p_user and w.status in ('due', 'sending', 'failed')) then
    return 'We still have money to send to these details. You can remove them once it has reached you.';
  end if;
  delete from private.payout_destinations where user_id = p_user;
  delete from public.payout_accounts where user_id = p_user;
  if found then
    perform private.notify(p_user, 'payee_status', 'Your UPI or bank details were removed',
      'Add them again before your next paid task. If you did not do this, contact TaskDrop support now.');
  end if;
  return null;
end;
$$;
revoke all on function public.plan_b_remove_payee(uuid) from public, anon, authenticated;
grant execute on function public.plan_b_remove_payee(uuid) to service_role;
