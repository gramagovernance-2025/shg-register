-- SHG Register App — database setup.
-- Run this whole file once in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again (it skips things that already exist).
--
-- Security model (same as SACCI): the website's publishable key is public;
-- Row Level Security rules below decide what a logged-in user may do.
--   cm    = community mobiliser: submit meetings, view, correct records
--   admin = our team: all of the above + delete
-- Only the process-photo Edge Function (service role) writes extracted records.

-- ─── TABLES ────────────────────────────────────────────────
create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text,
  role text not null check (role in ('cm', 'admin')),
  created_at timestamptz not null default now()
);

create table if not exists submissions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users(id),
  cm_name text,
  vo_name text,
  shg_name text,
  meeting_date date,
  meeting_number text,
  notes text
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
  type text not null check (type in ('meeting_attendance_table', 'meeting_minutes')),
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

-- ─── ROW LEVEL SECURITY ────────────────────────────────────
alter table profiles enable row level security;
alter table submissions enable row level security;
alter table photos enable row level security;
alter table records enable row level security;

drop policy if exists "read own profile" on profiles;
create policy "read own profile" on profiles for select using (id = auth.uid());

drop policy if exists "members read submissions" on submissions;
create policy "members read submissions" on submissions for select using (is_member());
drop policy if exists "members insert submissions" on submissions;
create policy "members insert submissions" on submissions for insert with check (is_member());
drop policy if exists "members update submissions" on submissions;
create policy "members update submissions" on submissions for update using (is_member()) with check (is_member());
drop policy if exists "admins delete submissions" on submissions;
create policy "admins delete submissions" on submissions for delete using (is_admin());

drop policy if exists "members read photos" on photos;
create policy "members read photos" on photos for select using (is_member());
drop policy if exists "members insert photos" on photos;
create policy "members insert photos" on photos for insert with check (is_member());
drop policy if exists "members remove photos" on photos;
create policy "members remove photos" on photos for update using (is_member()) with check (is_member());
drop policy if exists "admins delete photos" on photos;
create policy "admins delete photos" on photos for delete using (is_admin());

drop policy if exists "members read records" on records;
create policy "members read records" on records for select using (is_member());
drop policy if exists "members correct records" on records;
create policy "members correct records" on records for update using (is_member()) with check (is_member());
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
create policy "members upload register photos" on storage.objects for insert
  with check (bucket_id = 'register-photos' and is_member());
drop policy if exists "members view register photos" on storage.objects;
create policy "members view register photos" on storage.objects for select
  using (bucket_id = 'register-photos' and is_member());
drop policy if exists "admins delete register photos" on storage.objects;
create policy "admins delete register photos" on storage.objects for delete
  using (bucket_id = 'register-photos' and is_admin());

-- ─── ADDING USERS ──────────────────────────────────────────
-- 1. Authentication → Users → Add user → Create new user
--    (email + password, tick "Auto Confirm User").
--    For the pilot: one shared CM account (e.g. cm@<your-domain>) and one
--    account per team member.
-- 2. Then give each user a role (copy their User UID from the Users list):
--    insert into profiles (id, name, role) values
--      ('<uid of shared CM account>', 'CM (shared)', 'cm'),
--      ('<uid of team member>', 'Your name', 'admin');
