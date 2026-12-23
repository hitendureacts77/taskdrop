-- Undo of migration 442. Deletes the stored consent answers and nominees: export public.consent_records first if anyone has answered.
drop trigger if exists profiles_forget_nominee on public.profiles;
drop function if exists private.forget_nominee_on_delete();
drop function if exists public.plan_b_remove_payee(uuid);
drop function if exists public.my_data_summary();
drop function if exists public.set_my_nominee(text, text, text);
drop function if exists public.record_consent(text[], text, text, text, text, text);
drop function if exists public.my_consents();
drop table if exists public.data_nominees;
drop table if exists public.consent_records;
