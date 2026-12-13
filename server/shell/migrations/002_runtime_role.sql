-- PLAN ONLY. Separate security-administrator review/approval; NEVER auto-run.
-- Apply only after target, backup, isolated restore and namespace ownership checks.
-- A collision fails rather than altering/reusing any existing role.
BEGIN;
CREATE ROLE shelrickteck_app_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA shelrickteck_app TO shelrickteck_app_runtime;
GRANT SELECT ON shelrickteck_app.schema_version TO shelrickteck_app_runtime;
GRANT SELECT, INSERT, UPDATE ON shelrickteck_app.members, shelrickteck_app.profiles,
 shelrickteck_app.preferences, shelrickteck_app.sessions, shelrickteck_app.rate_limits TO shelrickteck_app_runtime;
GRANT SELECT, INSERT ON shelrickteck_app.audit TO shelrickteck_app_runtime;
GRANT USAGE ON SEQUENCE shelrickteck_app.audit_id_seq TO shelrickteck_app_runtime;
-- A DBA must separately provision an approved restricted LOGIN identity in a secure
-- console and grant membership in this NOLOGIN role. Never use a schema owner,
-- Supabase service-role, postgres superuser or the migration identity at runtime.
-- No password, target identifier, automatic bootstrap, DELETE or audit UPDATE here.
COMMIT;
