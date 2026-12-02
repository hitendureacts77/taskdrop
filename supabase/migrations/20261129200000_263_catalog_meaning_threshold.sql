-- 263: the "same meaning" threshold for own skills and categories, tuned on staging data (plan 1.19 row T).
--
-- Migration 228 set private.catalog_settings.min_meaning = 0.88 as a first guess. Measured on staging (29 Nov,
-- gte-small vectors of the 47 live terms that have one, label + catalog phrases):
--   * 586 pairs of DIFFERENT terms: highest 0.887 ("Content writing" / "Web development", "AC repair" / "Repairs"),
--     2 pairs at or above 0.88, none at or above 0.89;
--   * 15 pairs of the SAME name with a different tail ("Hovercraft tuning 1006" / "... qnegh"): lowest 0.902.
-- So 0.88 called "Content writing" already covered by "Web development". 0.90 sits above every different pair and
-- below every same-name pair. A meaning match can always be overruled with "My skill is something different".
--
-- Only the stored value moves, and only when it is still the old default (a value staff set by hand stays).

alter table private.catalog_settings alter column min_meaning set default 0.90;

update private.catalog_settings set min_meaning = 0.90 where id and min_meaning = 0.88::real;

create or replace function private.catalog_min_meaning()
returns real
language sql
stable
set search_path = ''
as $fn$
  select coalesce((select s.min_meaning from private.catalog_settings s where s.id), 0.90::real);
$fn$;
revoke all on function private.catalog_min_meaning() from public, anon, authenticated;

comment on table private.catalog_settings is
  'One row. min_meaning = the "same meaning" threshold for own skills/categories (migration 228, tuned to 0.90 in 263). Not readable by any app role.';
