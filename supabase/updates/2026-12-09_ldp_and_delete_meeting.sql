-- LDP register (printed लेन-देन प्रपत्र) + CMs can delete a meeting.
-- Run once in Supabase → SQL Editor; safe to re-run.

-- 1. New record type: the cash / bank book from the bottom of the LDP sheet.
alter table records drop constraint if exists records_type_check;
alter table records add constraint records_type_check check (type in (
  'meeting_attendance_table', 'meeting_minutes', 'shg_cash_book',
  'clf_attendance', 'clf_minutes', 'clf_loan_repayment'));

-- 2. A CM can delete (hide) a whole meeting. Nothing is erased: the meeting,
--    photos and tables stay in the database and can be brought back with
--    update submissions set removed_at = null, removed_by = null where id = '<meeting id>';
alter table submissions add column if not exists removed_at timestamptz;
alter table submissions add column if not exists removed_by uuid references auth.users(id);
grant update (removed_at, removed_by) on submissions to authenticated;
