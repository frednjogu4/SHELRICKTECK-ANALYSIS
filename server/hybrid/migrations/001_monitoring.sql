-- Additive, standalone PostgreSQL namespace. NEVER run historical Supabase migrations here.
-- Deliberately fails if this namespace already exists. Migration runner checks version first.
CREATE SCHEMA shelrickteck_cloud;
CREATE TABLE shelrickteck_cloud.schema_version(version integer PRIMARY KEY CHECK(version=1));
INSERT INTO shelrickteck_cloud.schema_version VALUES(1);
CREATE TABLE shelrickteck_cloud.members (
 user_id uuid PRIMARY KEY, role text NOT NULL CHECK(role IN ('owner','viewer')), active boolean NOT NULL DEFAULT true
);
CREATE TABLE shelrickteck_cloud.pairings (
 code_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES shelrickteck_cloud.members(user_id),
 expires_at bigint NOT NULL, used boolean NOT NULL DEFAULT false
);
CREATE TABLE shelrickteck_cloud.agents (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES shelrickteck_cloud.members(user_id),
 secret_hash text NOT NULL, credential_expiry bigint NOT NULL, active boolean NOT NULL DEFAULT true,
 session_id uuid, session_expiry bigint, sequence bigint NOT NULL DEFAULT 0, created_at bigint NOT NULL
);
CREATE TABLE shelrickteck_cloud.snapshots (
 id uuid PRIMARY KEY, agent_id uuid NOT NULL REFERENCES shelrickteck_cloud.agents(id), user_id uuid NOT NULL,
 observed_at bigint NOT NULL, received_at bigint NOT NULL, payload jsonb NOT NULL
);
CREATE INDEX snapshots_owner_time ON shelrickteck_cloud.snapshots(user_id,received_at DESC);
CREATE TABLE shelrickteck_cloud.settings (
 user_id uuid PRIMARY KEY REFERENCES shelrickteck_cloud.members(user_id), revision bigint NOT NULL DEFAULT 1,
 payload jsonb NOT NULL DEFAULT '{"paperEnabled":false}'::jsonb
);
CREATE TABLE shelrickteck_cloud.audit (
 id bigserial PRIMARY KEY, user_id uuid NOT NULL, at bigint NOT NULL, event text NOT NULL
);
CREATE TABLE shelrickteck_cloud.worker_leases (
 name text PRIMARY KEY, owner uuid NOT NULL, epoch bigint NOT NULL, expires_at bigint NOT NULL
);
CREATE TABLE shelrickteck_cloud.scan_jobs (
 symbol text NOT NULL, timeframe text NOT NULL, observed_at bigint NOT NULL, code text NOT NULL,
 source text, candle_close_at bigint, PRIMARY KEY(symbol,timeframe)
);
CREATE TABLE shelrickteck_cloud.signals (
 id uuid PRIMARY KEY, dedupe_key text NOT NULL UNIQUE, symbol text NOT NULL, timeframe text NOT NULL,
 generated_at bigint NOT NULL, expires_at bigint NOT NULL, payload jsonb NOT NULL
);
CREATE TABLE shelrickteck_cloud.signal_events (
 id bigserial PRIMARY KEY, signal_id uuid NOT NULL REFERENCES shelrickteck_cloud.signals(id),
 at bigint NOT NULL, event text NOT NULL, payload jsonb NOT NULL
);
CREATE TABLE shelrickteck_cloud.worker_health (
 id integer PRIMARY KEY CHECK(id=1), observed_at bigint NOT NULL, state text NOT NULL
);
-- Tenant projections require a server-verified subject set transaction-locally.
ALTER TABLE shelrickteck_cloud.snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE shelrickteck_cloud.snapshots FORCE ROW LEVEL SECURITY;
CREATE POLICY snapshots_owner ON shelrickteck_cloud.snapshots USING(user_id::text=current_setting('shelrickteck.user_id',true)) WITH CHECK(user_id::text=current_setting('shelrickteck.user_id',true));
ALTER TABLE shelrickteck_cloud.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE shelrickteck_cloud.settings FORCE ROW LEVEL SECURITY;
CREATE POLICY settings_owner ON shelrickteck_cloud.settings USING(user_id::text=current_setting('shelrickteck.user_id',true)) WITH CHECK(user_id::text=current_setting('shelrickteck.user_id',true));
ALTER TABLE shelrickteck_cloud.audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE shelrickteck_cloud.audit FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_owner ON shelrickteck_cloud.audit USING(user_id::text=current_setting('shelrickteck.user_id',true)) WITH CHECK(user_id::text=current_setting('shelrickteck.user_id',true));
-- Pairing hashes/device credential hashes are server-only auth metadata, NEVER public REST tables.
REVOKE ALL ON SCHEMA shelrickteck_cloud FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA shelrickteck_cloud FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA shelrickteck_cloud FROM PUBLIC;
