-- 406: posting a task is never lost because the alert matching was slow (staging log, 16 Dec, 03:54 UTC).
--
-- tasks_task_alerts (322) matches a new task to people's alerts inside the same save. Its "when others then null" was
-- meant to let the post through whatever goes wrong, but in Postgres OTHERS does not include a statement timeout
-- (query_canceled, 57014). So when the database was busy and the matching reached the time limit, the whole save was
-- cancelled and the person's task was not posted. Now a timeout is treated like every other error there: the task is
-- saved and no alert goes out for it.
--
-- Add-only (create or replace, same name and trigger; the grants stay) and safe to run twice. No data change.

CREATE OR REPLACE FUNCTION private.task_alerts_on_post()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
begin
  if new.kind = 'request' and new.status::text = 'OPEN' then
    begin
      perform private.task_alerts_emit(private.task_alerts_run(new.id));
    exception when query_canceled or others then  -- 406: OTHERS alone does not include a timeout
      null;
    end;
  end if;
  return new;
end;
$function$;
