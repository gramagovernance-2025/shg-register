-- No password for CMs / MBKs.
-- Each phone is signed in automatically as an anonymous user and may only see,
-- add to and correct the meetings it created. Team accounts (a row in
-- profiles) keep seeing everything. Run once in SQL Editor; safe to re-run.
-- ALSO NEEDED: Authentication → Sign In / Providers → "Allow anonymous sign-ins" ON.

-- Does the current user own this meeting?
create or replace function owns_submission(sid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from submissions where id = sid and created_by = auth.uid());
$$;
-- Same, from a storage path "<meeting id>/<file>.jpg"
create or replace function owns_photo_path(path text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from submissions
                where id::text = split_part(path, '/', 1) and created_by = auth.uid());
$$;
grant execute on function owns_submission(uuid) to authenticated;
grant execute on function owns_photo_path(text) to authenticated;

-- Meetings
drop policy if exists "members read submissions" on submissions;
drop policy if exists "read submissions" on submissions;
create policy "read submissions" on submissions for select
  using (is_member() or created_by = auth.uid());
drop policy if exists "members insert submissions" on submissions;
drop policy if exists "insert submissions" on submissions;
create policy "insert submissions" on submissions for insert
  with check (is_member() or created_by = auth.uid());
drop policy if exists "members update submissions" on submissions;
drop policy if exists "update submissions" on submissions;
create policy "update submissions" on submissions for update
  using (is_member() or created_by = auth.uid()) with check (is_member() or created_by = auth.uid());

-- Photos
drop policy if exists "members read photos" on photos;
drop policy if exists "read photos" on photos;
create policy "read photos" on photos for select
  using (is_member() or owns_submission(submission_id));
drop policy if exists "members insert photos" on photos;
drop policy if exists "insert photos" on photos;
create policy "insert photos" on photos for insert
  with check (is_member() or owns_submission(submission_id));
drop policy if exists "members remove photos" on photos;
drop policy if exists "remove photos" on photos;
create policy "remove photos" on photos for update
  using (is_member() or owns_submission(submission_id)) with check (is_member() or owns_submission(submission_id));

-- Extracted records
drop policy if exists "members read records" on records;
drop policy if exists "read records" on records;
create policy "read records" on records for select
  using (is_member() or owns_submission(submission_id));
drop policy if exists "members correct records" on records;
drop policy if exists "correct records" on records;
create policy "correct records" on records for update
  using (is_member() or owns_submission(submission_id)) with check (is_member() or owns_submission(submission_id));

-- Photo files
drop policy if exists "members upload register photos" on storage.objects;
drop policy if exists "upload register photos" on storage.objects;
create policy "upload register photos" on storage.objects for insert
  with check (bucket_id = 'register-photos' and (is_member() or owns_photo_path(name)));
drop policy if exists "members view register photos" on storage.objects;
drop policy if exists "view register photos" on storage.objects;
create policy "view register photos" on storage.objects for select
  using (bucket_id = 'register-photos' and (is_member() or owns_photo_path(name)));
