-- CLF meetings (uploaded by the MBK) alongside SHG meetings.
-- Run once in SQL Editor; safe to re-run.

-- ─── CLFs and their VO lists ───
-- vo_list: [{serial, name_hi, name, village_hi}], drafted from the first attendance
-- pages and confirmed once by the MBK; loan pages then use it to name rows.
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

-- ─── Meetings: SHG or CLF ───
alter table submissions add column if not exists level text not null default 'shg';
alter table submissions drop constraint if exists submissions_level_check;
alter table submissions add constraint submissions_level_check check (level in ('shg', 'clf'));
alter table submissions add column if not exists clf_id uuid references clfs(id);
alter table submissions add column if not exists clf_name text;

-- ─── New record types ───
alter table records drop constraint if exists records_type_check;
alter table records add constraint records_type_check check (type in (
  'meeting_attendance_table', 'meeting_minutes',
  'clf_attendance', 'clf_minutes', 'clf_loan_repayment'));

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
