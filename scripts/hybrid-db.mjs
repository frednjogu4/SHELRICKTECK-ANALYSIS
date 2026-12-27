import {readFileSync} from 'node:fs';
import {createCloudPool} from '../server/hybrid/database.js';
import {UUID} from '../server/hybrid/contract.js';

const mode = process.argv[2];
let pool;
let c;

try {
  // Construct the pool inside the guarded block so missing configuration is
  // reported through the same redacted, fail-closed CLI response.
  pool = createCloudPool();
  c = await pool.connect();

  if (mode === '--check') {
    const r = await c.query('SELECT version FROM shelrickteck_cloud.schema_version');
    if (r.rows.length !== 1 || r.rows[0].version !== 1) throw Error();
    console.log('CLOUD_SCHEMA_VERSION_1_OK');
  } else if (mode === '--migrate') {
    if (process.env.HYBRID_MIGRATION_APPROVAL !== 'REVIEWED_NEW_EMPTY_CLOUD_SCHEMA') throw Error();
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(209351194)');
    const exists = await c.query("SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='shelrickteck_cloud') AS present");
    if (exists.rows[0].present) {
      const version = await c.query('SELECT version FROM shelrickteck_cloud.schema_version');
      if (version.rows.length !== 1 || version.rows[0].version !== 1) throw Error();
      console.log('CLOUD_SCHEMA_ALREADY_VERSION_1_UNCHANGED');
    } else {
      await c.query(readFileSync(new URL('../server/hybrid/migrations/001_monitoring.sql', import.meta.url), 'utf8'));
      console.log('NEW_ISOLATED_CLOUD_SCHEMA_CREATED_NO_HISTORICAL_DATA_IMPORTED');
    }
    await c.query('COMMIT');
  } else if (mode === '--enroll-owner') {
    if (process.env.HYBRID_MEMBER_APPROVAL !== 'REVIEWED_AUTHENTICATED_OWNER' || !UUID.test(process.env.HYBRID_OWNER_USER_ID || '')) throw Error();
    // Explicit UUID from the chosen auth project, entered in private admin environment.
    // Never derive an owner identity from an unverified JWT.
    await c.query("INSERT INTO shelrickteck_cloud.members(user_id,role) VALUES($1,'owner') ON CONFLICT(user_id) DO NOTHING", [process.env.HYBRID_OWNER_USER_ID]);
    console.log('OWNER_MEMBERSHIP_INSERT_ONLY_EXISTING_MEMBERS_UNCHANGED');
  } else {
    throw Error();
  }
} catch {
  if (c) await c.query('ROLLBACK').catch(() => {});
  console.error('CLOUD_DB_ACTION_REJECTED_OR_FAILED_NO_FALLBACK; consult reviewed runbook; configuration and connection details redacted.');
  process.exitCode = 1;
} finally {
  c?.release();
  if (pool) await pool.end().catch(() => {});
}
