-- After "Ask for changes", Mark done needs NEW proof (migration 310, owner decision 3 Dec 2026):
--   request_revision stamps tasks.revision_requested_at;
--   mark_work_done on REVISION_REQUESTED refuses with DETAIL NEW_PROOF_NEEDED when no proof since the request
--   brings a new file or new words (no proof at all, or the same proof sent again);
--   a new file, or new words, is enough; the earlier proof rows stay as history;
--   nobody writes revision_requested_at directly.
-- Everything happens in one transaction, so time is moved by hand: the earlier proof rows and the request
-- are dated back before each check, as two separate calls would be in real life.
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/new_proof_after_changes.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_operator() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'postgres', true);
end;
$$;

-- Dates the task's proofs two hours back and the changes request one hour back.
create or replace function pg_temp.age_round(p_task uuid) returns void
language plpgsql as $$
begin
  perform pg_temp.as_operator();
  update public.task_proofs set created_at = now() - interval '2 hours' where task_id = p_task;
  update public.tasks set revision_requested_at = now() - interval '1 hour' where id = p_task;
end;
$$;

-- What mark_work_done says, as the worker: 'ok', or the DETAIL of the refusal (else its message).
create or replace function pg_temp.try_done(p_worker uuid, p_task uuid) returns text
language plpgsql as $$
declare
  v_detail text;
  v_msg    text;
begin
  perform pg_temp.become(p_worker);
  begin
    perform public.mark_work_done(p_task);
  exception when others then
    get stacked diagnostics v_detail = pg_exception_detail, v_msg = message_text;
    perform pg_temp.as_operator();
    return coalesce(nullif(v_detail, ''), v_msg);
  end;
  perform pg_temp.as_operator();
  return 'ok';
end;
$$;

create or replace function pg_temp.add_proof(p_worker uuid, p_task uuid, p_summary text, p_files jsonb) returns void
language plpgsql as $$
begin
  perform pg_temp.become(p_worker);
  insert into public.task_proofs (task_id, worker_id, summary, files) values (p_task, p_worker, p_summary, p_files);
  perform pg_temp.as_operator();
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_worker uuid := gen_random_uuid();
  v_price  constant bigint := 100000;
  v_task   uuid;
  v_bid    uuid;
  v_hold   public.task_holds;
  v_photo  jsonb;
  v_got    text;
  v_denied boolean := false;
begin
  perform pg_temp.as_operator();
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'newproof+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_worker)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_poster, 'Proof Poster'), (v_worker, 'Proof Worker')
  on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_poster), (v_worker) on conflict (user_id) do nothing;
  insert into public.settings (key, value) values ('new_account_days', '0'::jsonb), ('new_account_tasks', '0'::jsonb)
  on conflict (key) do update set value = excluded.value;
  update public.settings set value = to_jsonb('plan_b'::text) where key = 'money_flow';
  update public.settings set value = to_jsonb('simulated'::text) where key = 'money_provider';
  update public.settings set value = 'false'::jsonb where key = 'money_paused';
  perform public.plan_b_save_payee(v_worker, 'simulated', 'acc_newproof_worker', 'active', 'upi', 'UPI ••••@okhdfc');

  -- Post, offer, hire, pay, start.
  perform pg_temp.become(v_poster);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'new proof after changes', v_price, 240) returning id into v_task;
  perform pg_temp.become(v_worker);
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, v_worker, v_price, 240) returning id into v_bid;
  perform pg_temp.become(v_poster);
  perform public.lock_bid(v_bid, 'one_time', v_price);
  perform pg_temp.as_operator();
  select * into v_hold from public.task_holds where task_id = v_task order by created_at desc limit 1;
  perform public.plan_b_set_order(v_hold.id, 'order_' || v_hold.id, 'https://checkout.test/' || v_hold.id);
  assert public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, 'tr_' || v_hold.id, v_hold.charged_minor) = 'held',
    'the payment should hold';
  perform pg_temp.become(v_worker);
  perform public.start_task(v_task);
  perform pg_temp.as_operator();

  -- ---- first delivery: proof with one photo -------------------------------------------------------
  v_photo := jsonb_build_array(jsonb_build_object('path', v_worker || '/corner.jpg', 'kind', 'image'));
  perform pg_temp.add_proof(v_worker, v_task, 'Painted the wall and the corner', v_photo);
  assert pg_temp.try_done(v_worker, v_task) = 'ok', 'the first Mark done works as before';

  -- ---- the poster asks for changes: the request is stamped ------------------------------------------
  perform pg_temp.become(v_poster);
  perform public.request_revision(v_task, 'The corner still shows the old colour.');
  perform pg_temp.as_operator();
  assert (select status from public.tasks where id = v_task) = 'REVISION_REQUESTED', 'the job is sent back';
  assert (select revision_requested_at from public.tasks where id = v_task) is not null,
    'request_revision stamps revision_requested_at';
  perform pg_temp.age_round(v_task);

  -- No proof since the request: refused with the code.
  v_got := pg_temp.try_done(v_worker, v_task);
  assert v_got = 'NEW_PROOF_NEEDED', format('Mark done with only the old proof should be refused, got %s', v_got);

  -- The same proof sent again: still refused.
  perform pg_temp.add_proof(v_worker, v_task, '  Painted the wall and the corner ', v_photo);
  v_got := pg_temp.try_done(v_worker, v_task);
  assert v_got = 'NEW_PROOF_NEEDED', format('the same words and photo again should be refused, got %s', v_got);
  assert (select status from public.tasks where id = v_task) = 'REVISION_REQUESTED', 'a refusal leaves the job sent back';

  -- Same words with a new photo: accepted.
  perform pg_temp.add_proof(v_worker, v_task, 'Painted the wall and the corner',
    v_photo || jsonb_build_array(jsonb_build_object('path', v_worker || '/corner-fixed.jpg', 'kind', 'image')));
  v_got := pg_temp.try_done(v_worker, v_task);
  assert v_got = 'ok', format('a new photo after the request should be enough, got %s', v_got);
  assert (select status from public.tasks where id = v_task) = 'WORK_DONE', 'the job is delivered again';

  -- ---- second round: new words, no files, is enough too ----------------------------------------------
  perform pg_temp.become(v_poster);
  perform public.request_revision(v_task, null);
  perform pg_temp.age_round(v_task);
  assert pg_temp.try_done(v_worker, v_task) = 'NEW_PROOF_NEEDED', 'round two also needs new proof';
  perform pg_temp.add_proof(v_worker, v_task, 'Second coat on the corner, it matches now', '[]'::jsonb);
  v_got := pg_temp.try_done(v_worker, v_task);
  assert v_got = 'ok', format('a new note after the request should be enough, got %s', v_got);

  -- ---- history: every proof row is kept ----------------------------------------------------------------
  assert (select count(*) from public.task_proofs where task_id = v_task) = 4, 'the earlier proofs stay as history';

  -- ---- nobody writes the stamp directly ---------------------------------------------------------------
  perform pg_temp.become(v_poster);
  begin
    update public.tasks set revision_requested_at = null where id = v_task;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  perform pg_temp.as_operator();
  assert v_denied, 'the poster must not be able to write revision_requested_at';

  raise notice 'new_proof_after_changes: all checks passed';
end;
$$;

rollback;
