/*
 * Issue 1 regression suite — real-money automation must not bypass the release gate.
 *
 * Under the committed ANALYSIS_ONLY release policy (executionAvailable: false):
 *   - REAL execution is refused with RELEASE_EXECUTION_UNAVAILABLE even when the
 *     auto-trade policy is enabled and the exact confirmation phrase is supplied,
 *     and the broker account is never even consulted;
 *   - DEMO execution is refused under the same policy;
 *   - the operating guard is consulted for REAL exactly as for DEMO (fail-closed);
 *   - POST /api/automation/execute returns 403 at the route guard without
 *     reaching the bridge;
 *   - the two committed autotrade policy copies cannot silently drift apart,
 *     and both default to enabled: false.
 * Positive control: with an authorized release policy + enabled auto policy +
 * guard approval, a REAL request passes every policy gate and reaches the
 * bridge stage (BRIDGE_AUTH_REQUIRED with no local bridge token configured) —
 * proving the refusals above come from the release gate, not blanket breakage.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executeAutomatedTrade, REAL_AUTOMATION_PHRASE } from '../lib/automation.js';
import { createStore } from '../lib/store.js';
/* Production-policy tests use the REAL app + fetch directly: the shared
 * authenticated-api helper deliberately forces executionAvailable: true
 * for legacy mocked-broker suites (see that helper's header). */
import { createApp, configFromEnv } from '../app.js';
const fetch = globalThis.fetch;

const RELEASE_CLOSED = Object.freeze({ executionAvailable: false, code: 'RELEASE_EXECUTION_UNAVAILABLE' });
const RELEASE_OPEN = Object.freeze({ executionAvailable: true, code: 'RELEASE_EXECUTION_UNAVAILABLE' });
const AUTO_ENABLED = Object.freeze({
  enabled: true,
  environments: ['demo', 'real'],
  confirmPhrases: { demo: 'ENABLE DEMO AUTO TRADING', real: REAL_AUTOMATION_PHRASE, sniper_real: 'ENABLE SNIPER REAL AUTO' }
});

const verifiedAccount = (environment) => ({
  trusted: true,
  accountKey: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4',
  environment,
  currency: 'USD',
  timestamp: Date.now(),
  executionAvailable: true,
  feeConfigured: true,
  emergencyStopped: false
});

function harness(environment, extra = {}) {
  const state = { providerCalls: 0, guardSeen: [] };
  const options = {
    throwOnError: true,
    hosted: false,
    autoPolicy: AUTO_ENABLED,
    releasePolicy: RELEASE_CLOSED,
    accountProvider: async () => { state.providerCalls++; return verifiedAccount(environment); },
    killSwitch: () => false,
    operatingGuard: (mode) => { state.guardSeen.push(mode); return null; },
    ...extra
  };
  return { state, options };
}

const realSignal = { symbol: 'XAUUSD', direction: 'BUY', sl: 3900, tp1: 4100, environment: 'real', confirmationPhrase: REAL_AUTOMATION_PHRASE };
const demoSignal = { symbol: 'XAUUSD', direction: 'BUY', sl: 3900, tp1: 4100, environment: 'demo' };

test('REAL execution refused under ANALYSIS_ONLY even when enabled + phrase supplied; account never consulted', async () => {
  const { state, options } = harness('real');
  await assert.rejects(
    executeAutomatedTrade(realSignal, undefined, options),
    (e) => e.code === 'RELEASE_EXECUTION_UNAVAILABLE'
  );
  assert.equal(state.providerCalls, 0, 'release gate must fire before any account/bridge consultation');
});

test('DEMO execution refused under the same ANALYSIS_ONLY policy', async () => {
  const { state, options } = harness('demo');
  await assert.rejects(
    executeAutomatedTrade(demoSignal, undefined, options),
    (e) => e.code === 'RELEASE_EXECUTION_UNAVAILABLE'
  );
  assert.equal(state.providerCalls, 0);
});

test('operating guard is consulted for REAL with fail-closed semantics', async () => {
  const guardSeen = [];
  const { options } = harness('real', {
    releasePolicy: RELEASE_OPEN,
    operatingGuard: (mode) => { guardSeen.push(mode); return 'REAL_MODE_NOT_AUTHORIZED'; }
  });
  await assert.rejects(
    executeAutomatedTrade(realSignal, undefined, options),
    (e) => e.code === 'REAL_MODE_NOT_AUTHORIZED'
  );
  assert.deepEqual(guardSeen, ['REAL']);
});

test('operating guard is consulted for DEMO (pre-existing behaviour preserved)', async () => {
  const guardSeen = [];
  const { options } = harness('demo', {
    releasePolicy: RELEASE_OPEN,
    operatingGuard: (mode) => { guardSeen.push(mode); return 'DEMO_MODE_NOT_AUTHORIZED'; }
  });
  await assert.rejects(
    executeAutomatedTrade(demoSignal, undefined, options),
    (e) => e.code === 'DEMO_MODE_NOT_AUTHORIZED'
  );
  assert.deepEqual(guardSeen, ['DEMO']);
});

test('positive control: authorized REAL passes all policy gates and reaches the bridge stage', async () => {
  const { options } = harness('real', { releasePolicy: RELEASE_OPEN });
  await assert.rejects(
    executeAutomatedTrade(realSignal, undefined, options),
    (e) => e.code === 'BRIDGE_AUTH_REQUIRED' || e.code === 'BRIDGE_ERROR' || String(e.code || '').startsWith('BRIDGE')
  );
});

test('the two committed autotrade policy copies are identical and both default to disabled', () => {
  const server = JSON.parse(readFileSync(new URL('../lib/autotrade_policy.json', import.meta.url), 'utf8'));
  const bridge = JSON.parse(readFileSync(new URL('../../bridge/autotrade_policy.json', import.meta.url), 'utf8'));
  assert.deepEqual(bridge, server, 'bridge/autotrade_policy.json drifted from server/lib/autotrade_policy.json');
  assert.equal(server.enabled, false, 'committed default must be disabled (real inclusion is owner opt-in per deployment, never shipped on)');
  assert.equal(server.confirmPhrases.real, REAL_AUTOMATION_PHRASE, 'confirmation phrases must be preserved verbatim');
});

test('POST /api/automation/execute returns 403 RELEASE_EXECUTION_UNAVAILABLE at the route guard (bridge never reached)', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'aurum-release-gate-'));
  let server;
  try {
    const store = createStore(join(tmpDir, 'store.json'));
    const config = Object.assign(configFromEnv({ ANTHROPIC_API_KEY: '', DAILY_BUDGET_USD: '5' }), { apiKey: '', hosted: false, localApiToken: 'release-gate-test-token' });
    const app = createApp({ store, config, feed: { symbols: {}, fetchCandles: async () => { throw new Error('no feed needed'); } } });
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const res = await fetch(`${base}/api/automation/execute`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-aurum-local-api-token': 'release-gate-test-token' },
      body: JSON.stringify({ symbol: 'XAUUSD', direction: 'BUY', environment: 'real', confirmationPhrase: REAL_AUTOMATION_PHRASE, sl: 3900, tp1: 4100 })
    });
    assert.equal(res.status, 403, `expected route-guard 403, got ${res.status}`);
    const body = await res.json();
    assert.equal(body.error || body.code, 'RELEASE_EXECUTION_UNAVAILABLE');
  } finally {
    if (server) await new Promise((r) => server.close(r));
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
