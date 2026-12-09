-- SHG Register App — database setup (SHG and CLF meetings).
-- Run this whole file once in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again (it skips things that already exist).
--
-- Security model (same as SACCI): the website's publishable key is public;
-- Row Level Security rules below decide what a logged-in user may do.
--   phone = CM / MBK, no password: signed in anonymously; sees and corrects only
--           the meetings it created (needs "Allow anonymous sign-ins" ON)
--   cm    = team account with a profile: sees and corrects all meetings
--   admin = our team: all of the above + delete
-- Only the process-photo Edge Function (service role) writes extracted records.

-- ─── TABLES ────────────────────────────────────────────────
create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text,
  role text not null check (role in ('cm', 'admin')),
  created_at timestamptz not null default now()
);

-- CLFs and their VO lists. vo_list: [{serial, name_hi, name, village_hi}], drafted from
-- the first attendance pages and confirmed once by the MBK; loan pages use it to name rows.
create table if not exists clfs (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users(id),
  vo_list jsonb not null default '[]'::jsonb,
  vo_list_confirmed boolean not null default false,
  confirmed_at timestamptz,
  confirmed_by uuid references auth.users(id)
);

create table if not exists submissions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users(id),
  level text not null default 'shg' check (level in ('shg', 'clf')),
  clf_id uuid references clfs(id),   -- CLF meetings
  clf_name text,
  cm_name text,                      -- CM (SHG) or MBK (CLF)
  vo_name text,
  shg_name text,
  meeting_date date,
  meeting_number text,
  notes text,
  removed_at timestamptz,            -- set when the CM deletes the meeting (hidden, not erased)
  removed_by uuid references auth.users(id)
);

create table if not exists photos (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references submissions(id) on delete cascade,
  page_no int,
  storage_path text not null,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'done', 'error', 'retake')),
  error text,
  pages jsonb,                 -- what the model saw on the photo
  model text,
  input_tokens int,
  output_tokens int,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  processed_at timestamptz,
  removed_at timestamptz,      -- set when a CM removes the photo (hidden, not deleted)
  removed_by uuid references auth.users(id)
);

create table if not exists records (
  id uuid primary key default gen_random_uuid(),
  photo_id uuid not null references photos(id) on delete cascade,
  submission_id uuid not null references submissions(id) on delete cascade,
  type text not null check (type in ('meeting_attendance_table', 'meeting_minutes', 'shg_cash_book',
                                     'clf_attendance', 'clf_minutes', 'clf_loan_repayment')),
  original jsonb not null,     -- exactly what the model returned (never changed)
  data jsonb not null,         -- current values, including CM corrections
  flags jsonb not null default '[]'::jsonb,
  confirmed boolean not null default false,
  edited boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  updated_by uuid references auth.users(id)
);

create index if not exists photos_submission_idx on photos(submission_id);
create index if not exists records_submission_idx on records(submission_id);
create index if not exists records_photo_idx on records(photo_id);

-- ─── HELPERS ───────────────────────────────────────────────
create or replace function is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from profiles where id = auth.uid());
$$;

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from profiles where id = auth.uid() and role = 'admin');
$$;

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

-- ─── ROW LEVEL SECURITY ────────────────────────────────────
alter table profiles enable row level security;
alter table submissions enable row level security;
alter table photos enable row level security;
alter table records enable row level security;

drop policy if exists "read own profile" on profiles;
create policy "read own profile" on profiles for select using (id = auth.uid());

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

drop policy if exists "admins delete submissions" on submissions;
create policy "admins delete submissions" on submissions for delete using (is_admin());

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

drop policy if exists "admins delete photos" on photos;
create policy "admins delete photos" on photos for delete using (is_admin());

drop policy if exists "members read records" on records;
drop policy if exists "read records" on records;
create policy "read records" on records for select
  using (is_member() or owns_submission(submission_id));
drop policy if exists "members correct records" on records;
drop policy if exists "correct records" on records;
create policy "correct records" on records for update
  using (is_member() or owns_submission(submission_id)) with check (is_member() or owns_submission(submission_id));

drop policy if exists "admins delete records" on records;
create policy "admins delete records" on records for delete using (is_admin());

-- ─── API ACCESS (the project does not grant this automatically) ──
grant usage on schema public to authenticated;
grant select on profiles to authenticated;
grant select, insert, delete on submissions to authenticated;
grant select, insert, delete on photos to authenticated;
grant select, delete on records to authenticated;
-- CMs may correct meeting details and remove (hide) photos.
grant update (cm_name, vo_name, shg_name, meeting_date, meeting_number, notes) on submissions to authenticated;
grant update (removed_at, removed_by) on photos to authenticated;
grant update (removed_at, removed_by) on submissions to authenticated;
-- CMs may only change the correction columns, never the model's original reading.
grant update (data, flags, confirmed, edited, updated_at, updated_by) on records to authenticated;
grant execute on function is_member() to authenticated;
grant execute on function is_admin() to authenticated;
-- The process-photo function uses the service role; it needs table access too.
grant usage on schema public to service_role;
grant select, insert, update, delete on profiles, submissions, photos, records to service_role;

-- ─── PHOTO STORAGE (private bucket) ────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('register-photos', 'register-photos', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "members upload register photos" on storage.objects;
drop policy if exists "upload register photos" on storage.objects;
create policy "upload register photos" on storage.objects for insert
  with check (bucket_id = 'register-photos' and (is_member() or owns_photo_path(name)));
drop policy if exists "members view register photos" on storage.objects;
drop policy if exists "view register photos" on storage.objects;
create policy "view register photos" on storage.objects for select
  using (bucket_id = 'register-photos' and (is_member() or owns_photo_path(name)));
drop policy if exists "admins delete register photos" on storage.objects;
create policy "admins delete register photos" on storage.objects for delete
  using (bucket_id = 'register-photos' and is_admin());

-- ─── Who may do what with CLFs ───
-- Everyone using the app may see CLF names and VO lists (names of village
-- organisations, not of people) and add a new CLF. Anyone may edit a list until
-- it is confirmed; after that only the team.
alter table clfs enable row level security;
drop policy if exists "read clfs" on clfs;
create policy "read clfs" on clfs for select using (auth.uid() is not null);
drop policy if exists "add clfs" on clfs;
create policy "add clfs" on clfs for insert with check (is_member() or created_by = auth.uid());
drop policy if exists "edit vo list" on clfs;
create policy "edit vo list" on clfs for update using (is_member() or not vo_list_confirmed) with check (true);
drop policy if exists "admins delete clfs" on clfs;
create policy "admins delete clfs" on clfs for delete using (is_admin());

grant select, insert, delete on clfs to authenticated;
grant update (vo_list, vo_list_confirmed, confirmed_at, confirmed_by) on clfs to authenticated;
grant select, insert, update, delete on clfs to service_role;

-- ─── Add VOs read from an attendance page to a CLF's draft list ───
-- Used by the process-photo function only. Pages are read in parallel, so the
-- merge happens in one UPDATE (rows already in the list are kept).
create or replace function merge_vo_list(p_clf uuid, p_items jsonb) returns void
language sql security definer set search_path = public as $$
  update clfs c set vo_list = (
    select coalesce(jsonb_agg(item order by serial), '[]'::jsonb) from (
      select distinct on (serial) serial, item from (
        select (e->>'serial')::int as serial, e as item, 0 as pri from jsonb_array_elements(c.vo_list) e
        union all
        select (e->>'serial')::int, e, 1 from jsonb_array_elements(p_items) e
      ) u where serial is not null order by serial, pri
    ) t
  ) where c.id = p_clf and not c.vo_list_confirmed;
$$;
revoke execute on function merge_vo_list(uuid, jsonb) from public, anon, authenticated;
grant execute on function merge_vo_list(uuid, jsonb) to service_role;

-- ─── ADDING USERS ──────────────────────────────────────────
-- CMs and MBKs need no account. For each TEAM member:
-- 1. Authentication → Users → Add user → Create new user
--    (email + password, tick "Auto Confirm User").
-- 2. Give them a role (copy their User UID from the Users list):
--    insert into profiles (id, name, role) values ('<uid>', 'Their name', 'admin');
