/*
 * Issue 3 regression: the nontrading shell must bind loopback locally and
 * 0.0.0.0 only on a cloud platform (Render/Railway), via the shared
 * listenAddress() policy. Synthetic fixture env only — no real credentials,
 * no network beyond loopback listeners on ephemeral ports.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shellConfig } from '../shell/config.js';
import { startShell } from '../shell/server.js';
import { SYNTHETIC_PUBLISHABLE_KEY, SYNTHETIC_SIGNING_KEY, SYNTHETIC_ENCRYPTION_KEY } from '../../tests/fixtures/synthetic-test-credentials.mjs';

const baseEnv = (port, over = {}) => ({
  NODE_ENV: 'production', PORT: String(port), APP_ENVIRONMENT: 'staging',
  APP_PUBLIC_ORIGIN: 'https://shell-fixture.example',
  APP_AUTH_URL: 'https://fixture.supabase.co',
  APP_AUTH_PUBLISHABLE_KEY: SYNTHETIC_PUBLISHABLE_KEY,
  APP_DATABASE_URL: 'postgresql://fixture@fixture.invalid/shell',
  APP_SESSION_SIGNING_KEY: SYNTHETIC_SIGNING_KEY,
  APP_SESSION_ENCRYPTION_KEY: SYNTHETIC_ENCRYPTION_KEY,
  ...over,
});
const freePort = async () => {
  const probe = createServer();
  await new Promise(r => probe.listen(0, '127.0.0.1', r));
  const port = probe.address().port;
  await new Promise(r => probe.close(r));
  return port;
};
const readyPool = () => ({
  on() {},
  async query(sql = '') {
    if (sql.includes('WHERE false')) return { rows: [] };
    if (sql.includes('information_schema.tables')) return { rows: [{ version: 1, tables: 7 }] };
    if (sql.includes('pg_roles')) return { rows: [{ rolsuper: false, rolbypassrls: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, can_create: false, audit_mutable: false, can_delete: false, rls_tables: 2 }] };
    if (sql.includes('has_sequence_privilege')) return { rows: [{ allowed: true }] };
    return { rows: [] };
  },
  async end() {},
});
async function startWith(env) {
  const assetsDir = mkdtempSync(join(tmpdir(), 'shell-bind-assets-'));
  for (const name of ['index.html', 'app.js', 'style.css']) writeFileSync(join(assetsDir, name), '');
  const started = await startShell(env, { assetsDir, identityFactory: () => ({}), poolFactory: () => readyPool() });
  return { ...started, cleanup: () => rmSync(assetsDir, { recursive: true, force: true }) };
}

test('shell config binds loopback when no cloud platform is detected', async () => {
  const port = await freePort();
  const config = shellConfig(baseEnv(port));
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.port, port);
});

test('shell config binds 0.0.0.0 only on cloud platforms', async () => {
  const port = await freePort();
  assert.equal(shellConfig(baseEnv(port, { RENDER: 'true' })).host, '0.0.0.0');
  assert.equal(shellConfig(baseEnv(port, { RENDER_SERVICE_ID: 'srv-fixture' })).host, '0.0.0.0');
  assert.equal(shellConfig(baseEnv(port, { RAILWAY_ENVIRONMENT: 'production' })).host, '0.0.0.0');
  assert.equal(shellConfig(baseEnv(port, { SHELRICKTECK_RUNTIME: 'render-readonly' })).host, '0.0.0.0');
});

test('startShell actually listens on loopback locally and on 0.0.0.0 on Render', async (t) => {
  const local = await startWith(baseEnv(await freePort()));
  try { assert.equal(local.server.address().address, '127.0.0.1'); } finally { await local.close(); local.cleanup(); }
  const cloud = await startWith(baseEnv(await freePort(), { RENDER: 'true' }));
  try { assert.equal(cloud.server.address().address, '0.0.0.0'); } finally { await cloud.close(); cloud.cleanup(); }
});
