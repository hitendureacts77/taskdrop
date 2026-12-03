-- 318: search can use its indexes (full app review G8) and staff search gets its trigram indexes (E11).
--
-- G8: tasks_search_fts_idx and tasks_title_trgm_idx were hardly or never used. search_posts read the visible posts
-- into a CTE that Postgres kept as a list of its own (it is referenced four times), so the word and spelling searches
-- scanned that list instead of the indexes, and the spelling test was on lower(title) while the index is on title.
-- Two changes to the function, nothing else: the CTE is NOT MATERIALIZED, and the spelling test reads title (pg_trgm
-- ignores case, so the answers are the same). Same arguments, same columns, same grants.
--
-- E11: staff search runs %term% over names, usernames and help-request subjects. A trigram index lets Postgres answer
-- those without reading every row (terms of three letters or more). tasks.title already has one (223). The heartbeat
-- updates profiles every minute but never these columns, so it does not touch the new indexes.

create or replace function public.search_posts(
  p_kind          text,
  p_words         text[],
  p_expanded      text[]  default null,
  p_raw           text    default null,
  p_embedding     text    default null,
  p_viewer        uuid    default null,
  p_pillar        text    default null,
  p_min_minor     bigint  default null,
  p_max_minor     bigint  default null,
  p_min_lat       double precision default null,
  p_max_lat       double precision default null,
  p_min_lng       double precision default null,
  p_max_lng       double precision default null,
  p_semantic_min  real    default null,
  p_limit         integer default 60
)
returns table (id uuid, score real, lexical real, semantic real, typo real)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_words    text;
  v_expanded text;
  q_words    tsquery;
  q_exp      tsquery;
  q_all      tsquery;
  v_emb      extensions.vector(384);
  v_raw      text := nullif(btrim(lower(coalesce(p_raw, ''))), '');
  v_limit    integer := least(greatest(coalesce(p_limit, 60), 1), 200);
  v_min      real;
begin
  -- How close in meaning counts as a match: the caller's value, else settings.search_semantic_min, else 0.80.
  select coalesce(p_semantic_min, (select (s.value #>> '{}')::real from settings s where s.key = 'search_semantic_min'), 0.80)
    into v_min;
  v_min := least(greatest(v_min, 0.5), 0.99);

  -- Who is calling. A signed-in person always searches as themself (their own posts left out, whatever viewer was
  -- passed); nobody signed out may call this. Only the service role (the api answering a guest, whose rows then
  -- come through guest_open_posts) may search with no viewer.
  if coalesce(auth.role(), '') <> 'service_role' then
    if auth.uid() is null then
      raise exception 'Sign in to search' using errcode = '42501';
    end if;
    p_viewer := auth.uid();
  end if;
  select string_agg(w, ' | ') into v_words
    from (select distinct regexp_replace(lower(x), '[^a-z0-9]', '', 'g') as w
            from unnest(coalesce(p_words, '{}'::text[])) as u(phrase),
                 regexp_split_to_table(u.phrase, '\s+') as x) s
   where length(w) between 2 and 40;
  select string_agg(w, ' | ') into v_expanded
    from (select distinct regexp_replace(lower(x), '[^a-z0-9]', '', 'g') as w
            from unnest(coalesce(p_expanded, '{}'::text[])) as u(phrase),
                 regexp_split_to_table(u.phrase, '\s+') as x) s
   where length(w) between 2 and 40;

  if v_words is not null then q_words := to_tsquery('english', v_words); end if;
  if v_expanded is not null then q_exp := to_tsquery('english', v_expanded); end if;
  q_all := case
    when q_words is not null and q_exp is not null then q_words || q_exp
    else coalesce(q_words, q_exp)
  end;
  if p_embedding is not null then v_emb := p_embedding::extensions.vector(384); end if;
  -- Let the meaning index keep scanning past rows the filters drop (pgvector 0.8).
  perform set_config('hnsw.iterative_scan', 'relaxed_order', true);

  return query
  with vis as not materialized (
    select t.id, t.title, t.category, t.description, t.created_at
      from tasks t
     where t.status = 'OPEN'
       and t.kind::text = p_kind
       and (t.hunt_until is null or t.hunt_until > now())
       and (p_viewer is null or t.poster_id <> p_viewer)
       -- The same two rules the tasks row rules apply (this runs as its owner, so it must say them itself):
       -- posts staff have hidden, and posts by someone who blocked the searcher or whom they blocked.
       and not private.task_is_hidden(t.id)
       and (p_viewer is null or not private.blocked_between(p_viewer, t.poster_id))
       and (p_pillar is null or t.pillar::text = p_pillar)
       and (p_min_minor is null or t.benchmark_minor >= p_min_minor)
       and (p_max_minor is null or t.benchmark_minor <= p_max_minor)
       and (p_min_lat is null or (t.loc_lat between p_min_lat and p_max_lat
            and (p_min_lng is null or t.loc_lng between p_min_lng and p_max_lng)))
  ),
  lex_c as (
    select v.id from vis v
     where q_all is not null and task_search_doc(v.title, v.category, v.description) @@ q_all
     limit 400
  ),
  tri_c as (
    select v.id from vis v
     where v_raw is not null and v_raw <% v.title
     limit 100
  ),
  sem_c as (
    select e.task_id as id
      from task_embeddings e
      join vis v on v.id = e.task_id
     where v_emb is not null
     order by e.embedding <=> v_emb
     limit 150
  ),
  cand as (
    select c.id from lex_c c union select c.id from tri_c c union select c.id from sem_c c
  ),
  scored as (
    select v.id,
           -- Normalised to 0-1 (rank / (rank + 1)); the searcher's own words count about twice the words they stand for.
           (0.65 * case when q_words is not null then ts_rank_cd(task_search_doc(v.title, v.category, v.description), q_words, 32) else 0 end
            + 0.35 * case when q_exp is not null then ts_rank_cd(task_search_doc(v.title, v.category, v.description), q_exp, 32) else 0 end)::real as lex,
           (case when v_emb is not null and e.source_hash = task_search_hash(v.title, v.category, v.description)
                 then 1 - (e.embedding <=> v_emb) else null end)::real as sem,
           (case when v_raw is not null then word_similarity(v_raw, lower(v.title)) else 0 end)::real as tri,
           exp(-extract(epoch from (now() - v.created_at)) / 86400.0 / 14.0)::real as fresh
      from cand c
      join vis v on v.id = c.id
      left join task_embeddings e on e.task_id = v.id
  ),
  kept as (
    select s.*, max(s.lex) over () as lex_max
      from scored s
     where s.lex > 0 or s.tri >= 0.5 or coalesce(s.sem, 0) >= v_min
  )
  select k.id,
         (0.50 * greatest(0, least(1, (coalesce(k.sem, 0) - v_min) / greatest(1 - v_min, 0.01)))
          + 0.30 * case when k.lex_max > 0 then k.lex / k.lex_max else 0 end
          + 0.10 * k.tri
          + 0.10 * k.fresh)::real as score,
         k.lex, k.sem, k.tri
    from kept k
   order by 2 desc
   limit v_limit;
end;
$$;

revoke all on function public.search_posts(text, text[], text[], text, text, uuid, text, bigint, bigint, double precision, double precision, double precision, double precision, real, integer) from public, anon;
grant execute on function public.search_posts(text, text[], text[], text, text, uuid, text, bigint, bigint, double precision, double precision, double precision, double precision, real, integer) to authenticated, service_role;

create index if not exists profiles_display_name_trgm_idx on public.profiles
  using gin (display_name extensions.gin_trgm_ops);
create index if not exists profiles_username_trgm_idx on public.profiles
  using gin (username extensions.gin_trgm_ops);
create index if not exists support_tickets_subject_trgm_idx on public.support_tickets
  using gin (subject extensions.gin_trgm_ops);
