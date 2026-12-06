-- 330: a private bucket for the app's own media (plan task 1.33).
-- The onboarding demo videos (720x1600 H.264, 8-12 MB each) stream from here through the app-media function, which
-- hands out a signed link (at most an hour) to the few file names it allows; the app keeps a copy on the phone
-- (expo-video caching) and ships only the poster pictures. Private like every other bucket (rule "every document
-- private"): no policies, so only the service role reads or writes it. Files are put here by the team.
-- Forward-only and safe to run again.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('app-media', 'app-media', false, 20971520, array['video/mp4', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
