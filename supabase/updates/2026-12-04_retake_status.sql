-- Update for an existing project (run once in SQL Editor):
-- allows the new "retake" photo status used by the quality check.
alter table photos drop constraint if exists photos_status_check;
alter table photos add constraint photos_status_check
  check (status in ('queued', 'processing', 'done', 'error', 'retake'));
