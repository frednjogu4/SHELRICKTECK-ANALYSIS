/*
 * MEGA PRO Command Centre — phase 2: ONE risk policy (server/lib/riskpolicy.js).
 *
 * The PC bridge (bridge/autotrader.py + bridge/entry_policy.json + bridge/autotrade_policy.json) is the
 * only execution authority. The advisory engines (sniperintelligence/risk.js, server/v2) read their
 * ceilings from the same files and can never be configured looser. No network, no broker, no order path.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RISK_POLICY, clampToRiskPolicy, riskPolicyView } from '../../server/lib/riskpolicy.js';
import { riskConfig } from '../../server/lib/sniperintelligence/risk.js';
import { validateConfig, config as v2config } from '../../server/v2/config.js';
import { createApp, configFromEnv } from '../../server/app.js';
import { createStore } from '../../server/lib/store.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const json = p => JSON.parse(readFileSync(join(root, p), 'utf8'));

test('RISK_POLICY is the tightest value of the two bridge policy files, and is frozen', () => {
  const entry = json('bridge/entry_policy.json'), auto = json('bridge/autotrade_policy.json');
  assert.deepEqual(json('server/lib/autotrade_policy.json'), auto, 'the server copy equals the bridge policy');
  assert.equal(readFileSync(join(root, 'server/lib/entry_policy.json'), 'utf8'), readFileSync(join(root, 'bridge/entry_policy.json'), 'utf8'), 'byte-identical entry policy copy');
  assert.equal(RISK_POLICY.maxRiskPct, Math.min(entry.maxRiskPct, auto.maxRiskPct));
  assert.equal(RISK_POLICY.maxDailyLossPct, Math.min(entry.maxDailyLossPct, auto.maxDailyLossPct));
  assert.equal(RISK_POLICY.maxConsecutiveLosses, Math.min(3, auto.maxConsecutiveLosses));
  assert.ok(RISK_POLICY.minNetRR >= entry.minNetRR && RISK_POLICY.minNetRR >= 2);
  assert.deepEqual(
    [RISK_POLICY.maxRiskPct, RISK_POLICY.maxDailyLossPct, RISK_POLICY.maxPositions, RISK_POLICY.maxConsecutiveLosses, RISK_POLICY.minNetRR],
    [0.25, 1, 1, 3, 2]);
  assert.ok(Object.isFrozen(RISK_POLICY));
  assert.throws(() => { 'use strict'; RISK_POLICY.maxRiskPct = 5; });
});

test('clampToRiskPolicy tightens ceilings and raises floors; it never loosens a value', () => {
  const loose = clampToRiskPolicy({ maxRiskPct: 5, maxDailyLossPct: 80, maxPositions: 10, maxConsecutiveLosses: 9, minNetRR: 1, maxSpreadStopRatio: 0.9, maxFreeMarginFraction: 1, other: 'kept' });
  assert.deepEqual(
    [loose.maxRiskPct, loose.maxDailyLossPct, loose.maxPositions, loose.maxConsecutiveLosses, loose.minNetRR, loose.maxSpreadStopRatio, loose.maxFreeMarginFraction, loose.other],
    [0.25, 1, 1, 3, 2, 0.2, 0.8, 'kept']);
  const strict = clampToRiskPolicy({ maxRiskPct: 0.1, maxConsecutiveLosses: 2, minNetRR: 3 });
  assert.deepEqual([strict.maxRiskPct, strict.maxConsecutiveLosses, strict.minNetRR], [0.1, 2, 3], 'stricter values stay');
});

test('the advisory sniper-intelligence risk engine cannot be configured looser than the bridge', () => {
  const cfg = riskConfig({ maxRiskPct: 5, maxDailyLossPct: 50, maxPositions: 4, maxConsecutiveLosses: 9, minNetRR: 0.5 });
  assert.ok(cfg.maxRiskPct <= RISK_POLICY.maxRiskPct);
  assert.ok(cfg.maxDailyLossPct <= RISK_POLICY.maxDailyLossPct);
  assert.ok(cfg.maxPositions <= RISK_POLICY.maxPositions);
  assert.ok(cfg.maxConsecutiveLosses <= RISK_POLICY.maxConsecutiveLosses);
  assert.ok(cfg.minNetRR >= RISK_POLICY.minNetRR);
  assert.equal(riskConfig().maxConsecutiveLosses, 2, 'its stricter default (2) is kept');
});

test('the v2 simulation config is validated against the same policy', () => {
  assert.ok(v2config.risk.riskPerTradePercent <= RISK_POLICY.maxRiskPct);
  const base = structuredClone(v2config);
  const loosen = (k, v) => { const c = structuredClone(base); c.risk[k] = v; return c; };
  assert.throws(() => validateConfig(loosen('riskPerTradePercent', RISK_POLICY.maxRiskPct + 0.01)), /PROTECTED_RISK/);
  assert.throws(() => validateConfig(loosen('dailyLossPercent', RISK_POLICY.maxDailyLossPct + 0.5)), /PROTECTED_RISK/);
  assert.throws(() => validateConfig(loosen('maxPositions', 2)), /PROTECTED_RISK/);
  assert.throws(() => validateConfig(loosen('consecutiveLossLimit', 4)), /POLICY/);
  assert.doesNotThrow(() => validateConfig(loosen('riskPerTradePercent', 0.1)), 'stricter is allowed');
  const src = readFileSync(join(root, 'server/v2/config.js'), 'utf8');
  assert.match(src, /import \{RISK_POLICY\} from '\.\.\/lib\/riskpolicy\.js'/);
});

test('one read-only view lists every limit, including the fail-closed news rule, and GET /api/risk-policy serves it', async () => {
  const v = riskPolicyView();
  const ids = v.limits.map(l => l.id);
  for (const id of ['risk_per_trade', 'daily_loss', 'positions', 'consecutive_losses', 'net_rr', 'spread_stop', 'free_margin', 'slippage', 'news']) assert.ok(ids.includes(id), id);
  assert.match(v.limits.find(l => l.id === 'news').note, /fail-closed/);
  assert.doesNotMatch(JSON.stringify(v), /token|password|secret|ENABLE REAL/i, 'no secrets or arming phrases in the view');

  const dir = mkdtempSync(join(tmpdir(), 'risk-policy-'));
  const app = createApp({ store: createStore(join(dir, 'store.json')), config: { ...configFromEnv({}), localApiToken: 't'.repeat(40) }, feed: { symbols: {} } });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const r = await fetch('http://127.0.0.1:' + server.address().port + '/api/risk-policy', { headers: { 'x-aurum-local-api-token': 't'.repeat(40) } });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.limitsValues.maxRiskPct, RISK_POLICY.maxRiskPct);
    assert.equal(body.limits.length, v.limits.length);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  } finally {
    await new Promise(res => server.close(res));
    rmSync(dir, { recursive: true, force: true });
  }
  const appSrc = readFileSync(join(root, 'server/app.js'), 'utf8');
  const start = appSrc.indexOf("app.get('/api/risk-policy'");
  assert.ok(start > 0);
  assert.doesNotMatch(appSrc.slice(start, appSrc.indexOf('\n', start)), /order_send|placeOrder|bridgeOrder|fetch\(/);
});
