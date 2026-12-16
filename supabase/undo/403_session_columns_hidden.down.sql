-- Undo for 403_session_columns_hidden: signed-in people may read the two columns again (312b).

grant select (sessions_revoked_at, sessions_keep_session) on public.profiles to authenticated;
