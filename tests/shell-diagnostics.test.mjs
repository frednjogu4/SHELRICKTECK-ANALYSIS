import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { shellDiagnosticCode, shellDiagnostic, shellFailureLog } from '../server/shell/diagnostics.js';
import { SYNTHETIC_PUBLISHABLE_KEY, SYNTHETIC_SIGNING_KEY, SYNTHETIC_ENCRYPTION_KEY } from './fixtures/synthetic-test-credentials.mjs';
for (const [input, expected] of Object.entries({ '28P01':'APP_DATABASE_AUTH_REJECTED',
  '42P01':'APP_DATABASE_SCHEMA_MISSING', '42703':'APP_DATABASE_SCHEMA_MISSING',
  '42501':'APP_DATABASE_ACCESS_DENIED', '3D000':'APP_DATABASE_CONFIGURATION_REJECTED',
  '53300':'APP_DATABASE_CAPACITY_EXCEEDED', ECONNREFUSED:'APP_DATABASE_UNREACHABLE',
  ETIMEDOUT:'APP_DATABASE_UNREACHABLE', CERT_HAS_EXPIRED:'APP_DATABASE_TLS_REJECTED',
  ERR_TLS_CERT_ALTNAME_INVALID:'APP_DATABASE_TLS_REJECTED', EADDRINUSE:'APP_PORT_IN_USE', ENOENT:'APP_REQUIRED_FILE_MISSING' })) {
  test(`diagnostics classify ${input} without exposing native details`, () => {
    const error = Object.assign(new Error('PRIVATE_PASSWORD postgresql://secret@private.example/owner'), {
      code: input, detail:'PRIVATE_TOKEN', query:'PRIVATE_SQL', connectionString:'PRIVATE_URL' });
    const log = shellFailureLog('APP_DATABASE_CHECK_FAILED', error, { NODE_ENV:'production' });
    assert.equal(JSON.parse(log).code, expected);assert.doesNotMatch(log, /PRIVATE_|postgresql|private\.example/);
  });
}
test('only static known codes and environment NAMES reach logs; arbitrary objects/messages are ignored', () => {
  const env = { NODE_ENV:'production', APP_ENVIRONMENT:'production', APP_DATABASE_URL:'PRIVATE_DATABASE_VALUE',
    APP_SESSION_SIGNING_KEY:'PRIVATE_SIGNING_VALUE', UNRELATED_SECRET:'PRIVATE_OTHER' };
  const result = shellDiagnostic(Error('PRIVATE_VENDOR_RESPONSE'), env);
  assert.equal(result.code, 'APP_STARTUP_UNAVAILABLE');assert.ok(result.missingEnvironment.includes('APP_PRODUCTION_APPROVED'));
  assert.ok(!result.missingEnvironment.includes('APP_DATABASE_URL'));assert.doesNotMatch(JSON.stringify(result), /PRIVATE_/);
  assert.equal(shellDiagnosticCode(Error('RESTRICTED_DATABASE_ROLE_REQUIRED')), 'RESTRICTED_DATABASE_ROLE_REQUIRED');
  assert.equal(JSON.parse(shellFailureLog('PRIVATE_EVENT', Error('PRIVATE_ERROR'), env)).event, 'APP_FAILURE_REJECTED');
  assert.equal(shellDiagnosticCode({ code:{ toString(){ throw Error('PRIVATE_COERCION'); } } }), 'APP_STARTUP_UNAVAILABLE');
  assert.equal(shellDiagnosticCode({ code:'__proto__' }), 'APP_STARTUP_UNAVAILABLE');
});
test('missing-config DB checker exits one with actionable names and no connection/secret output', () => {
  const result = spawnSync(process.execPath, ['scripts/check-shell-db.mjs'], { encoding:'utf8',
    env:{ PATH:process.env.PATH, NODE_ENV:'production', UNRELATED_SECRET:'PRIVATE_SENTINEL' } });
  assert.equal(result.status, 1);const output = JSON.parse(result.stderr.trim());
  assert.equal(output.event, 'APP_DATABASE_CHECK_FAILED');assert.equal(output.code, 'APP_ENVIRONMENT_REQUIRED');
  assert.ok(output.missingEnvironment.includes('APP_DATABASE_URL'));assert.ok(output.missingEnvironment.includes('PORT'));
  assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE_|postgresql| at |node:internal/);
});

test('startup cleanup retains safe database reason, releases pool and never returns raw provider details', async () => {
  const { createServer } = await import('node:http');
  const { startShell } = await import('../server/shell/server.js');
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const assetsDir = mkdtempSync(join(tmpdir(), 'shell-diagnostic-assets-'));
  for (const name of ['index.html', 'app.js', 'style.css']) writeFileSync(join(assetsDir, name), '');
  try {
  for (const nativeCode of ['28P01', '42P01', '42501', 'ECONNREFUSED']) {
    const probe = createServer();await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
    const port = probe.address().port;await new Promise(resolve => probe.close(resolve));
    let ended = 0;
    const env = { NODE_ENV:'production', PORT:String(port), APP_ENVIRONMENT:'staging',
      APP_PUBLIC_ORIGIN:'https://shell-fixture.example', APP_AUTH_URL:'https://fixture.supabase.co',
      APP_AUTH_PUBLISHABLE_KEY:SYNTHETIC_PUBLISHABLE_KEY,
      APP_DATABASE_URL:'postgresql://fixture@fixture.invalid/shell',
      APP_SESSION_SIGNING_KEY:SYNTHETIC_SIGNING_KEY, APP_SESSION_ENCRYPTION_KEY:SYNTHETIC_ENCRYPTION_KEY };
    const error = Object.assign(Error('PRIVATE_PROVIDER_URL_AND_PASSWORD'), { code:nativeCode });
    await assert.rejects(startShell(env, { assetsDir, identityFactory:() => ({}), poolFactory:() => ({
      on(){}, async query(){ throw error; }, async end(){ ended++; }
    }) }), failure => failure.message === shellDiagnosticCode(error) && !failure.message.includes('PRIVATE_'));
    assert.equal(ended, 1);
    const rebound = createServer();await new Promise((resolve,reject) => {
      rebound.once('error',reject);rebound.listen(port, '0.0.0.0', resolve);
    });await new Promise(resolve => rebound.close(resolve));
  }
  } finally { rmSync(assetsDir, { recursive:true, force:true }); }
});
