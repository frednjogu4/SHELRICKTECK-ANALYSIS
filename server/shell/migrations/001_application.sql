-- PLAN ONLY. Never executed automatically or through the HTTP application.
-- Review target, restricted roles, verified backup AND isolated restore BEFORE approval to apply.
-- Separate namespace: no changes to existing public/auth/financial/monitoring tables.
BEGIN;
CREATE SCHEMA shelrickteck_app;
CREATE TABLE shelrickteck_app.schema_version(version integer PRIMARY KEY CHECK(version=1));
INSERT INTO shelrickteck_app.schema_version VALUES(1);
CREATE TABLE shelrickteck_app.members(
 user_id uuid PRIMARY KEY, role text NOT NULL CHECK(role IN ('admin','member','viewer')),
 active boolean NOT NULL DEFAULT true, auth_version integer NOT NULL DEFAULT 1 CHECK(auth_version>0)
);
CREATE TABLE shelrickteck_app.profiles(
 user_id uuid PRIMARY KEY REFERENCES shelrickteck_app.members(user_id),
 display_name text NOT NULL DEFAULT 'Member' CHECK(length(display_name) BETWEEN 1 AND 80)
);
CREATE TABLE shelrickteck_app.preferences(
 user_id uuid PRIMARY KEY REFERENCES shelrickteck_app.members(user_id), revision integer NOT NULL DEFAULT 1,
 theme text NOT NULL DEFAULT 'dark' CHECK(theme IN ('dark','light','system')),
 language text NOT NULL DEFAULT 'en' CHECK(language IN ('en','sw'))
);
CREATE TABLE shelrickteck_app.sessions(
 id_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES shelrickteck_app.members(user_id),
 encrypted_tokens text NOT NULL, expires_at bigint NOT NULL, absolute_expiry bigint NOT NULL,
 member_version integer NOT NULL, revoked boolean NOT NULL DEFAULT false, created_at bigint NOT NULL
);
CREATE TABLE shelrickteck_app.audit(
 id bigserial PRIMARY KEY, actor_id uuid NOT NULL, target_id uuid NOT NULL,
 observed_at bigint NOT NULL, event text NOT NULL,
 CONSTRAINT ordinary_events CHECK(event IN ('LOGIN','LOGOUT','SESSION_REVOKED','PROFILE_UPDATED','PREFERENCES_UPDATED','MEMBERSHIP_UPDATED'))
);
CREATE TABLE shelrickteck_app.rate_limits(
 key_hash text NOT NULL, bucket bigint NOT NULL, hits integer NOT NULL CHECK(hits>0), PRIMARY KEY(key_hash,bucket)
);
ALTER TABLE shelrickteck_app.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE shelrickteck_app.profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY own_profile ON shelrickteck_app.profiles
 USING(user_id::text=current_setting('shelrickteck_app.user_id',true) OR current_setting('shelrickteck_app.is_admin',true)='true')
 WITH CHECK(user_id::text=current_setting('shelrickteck_app.user_id',true) OR current_setting('shelrickteck_app.is_admin',true)='true');
ALTER TABLE shelrickteck_app.preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE shelrickteck_app.preferences FORCE ROW LEVEL SECURITY;
CREATE POLICY own_preferences ON shelrickteck_app.preferences
 USING(user_id::text=current_setting('shelrickteck_app.user_id',true))
 WITH CHECK(user_id::text=current_setting('shelrickteck_app.user_id',true));
REVOKE ALL ON SCHEMA shelrickteck_app FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA shelrickteck_app FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA shelrickteck_app FROM PUBLIC;
-- Runtime grants to an approved dedicated, non-superuser role must be reviewed separately.
-- No runtime DDL, DELETE/TRUNCATE or audit UPDATE is needed. Sessions are revoked in place.
COMMIT;
