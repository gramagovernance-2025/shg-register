-- 1. CMs can correct a meeting's details (CM, VO, samooh name, date, number, notes).
grant update (cm_name, vo_name, shg_name, meeting_date, meeting_number, notes) on submissions to authenticated;
drop policy if exists "members update submissions" on submissions;
create policy "members update submissions" on submissions for update using (is_member()) with check (is_member());

-- 2. CMs can remove a photo (e.g. a duplicate). It is hidden, not deleted:
--    the photo and its tables stay in the database and can be brought back with
--    update photos set removed_at = null, removed_by = null where id = '<photo id>';
alter table photos add column if not exists removed_at timestamptz;
alter table photos add column if not exists removed_by uuid references auth.users(id);
grant update (removed_at, removed_by) on photos to authenticated;
drop policy if exists "members remove photos" on photos;
create policy "members remove photos" on photos for update using (is_member()) with check (is_member());
