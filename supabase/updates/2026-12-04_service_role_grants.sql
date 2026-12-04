-- Let the process-photo function (service role) read and write the app's tables.
-- Needed because the project was created with automatic grants turned off.
grant usage on schema public to service_role;
grant select, insert, update, delete on profiles, submissions, photos, records to service_role;
